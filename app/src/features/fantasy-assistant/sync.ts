import { inject, onScopeDispose, ref, watch, type InjectionKey, type Ref } from 'vue'
import { cacheOrder } from './characters/roster'
import { t } from '../../localization'
import { AccountHttpError } from '../../contracts/account-service'
import type { Space } from '../../shared/workspace'

import { createReview, type Action, type Session } from './sync-review'
export const fantasyChangeKey: InjectionKey<Ref<string[]>> = Symbol('fantasy-changes')

// 不替换整个页面。对话框关闭后再刷新所依赖的列表，保留筛选、焦点和输入。
export function useFantasyUpdates(kinds: string[], refresh: () => unknown) {
    const changes = inject(fantasyChangeKey, undefined)
    if (!changes) return
    let timer: number | undefined
    function apply() {
        if (document.querySelector('dialog[open]') || document.hidden) {
            timer = window.setTimeout(apply, 500)
            return
        }
        void refresh()
    }
    watch(changes, (updated) => {
        if (!kinds.length || updated.some((key) => kinds.includes(key))) {
            window.clearTimeout(timer)
            apply()
        }
    })
    onScopeDispose(() => window.clearTimeout(timer))
}
export function createFantasySync(
    current: Readonly<Ref<Session | undefined>>,
    visible: Readonly<Ref<boolean>>,
    local: (space: Space, reply: unknown) => Promise<Action>,
    exchange: (session: number, body: Record<string, unknown>) => Promise<unknown>,
    listen: (session: number, since: number) => Promise<{ changed: boolean }>,
    timeline: (session: number) => Promise<unknown>,
) {
    const conflict = ref(false)
    const error = ref('')
    const syncing = ref(false)
    const lastSynced = ref(0)
    const changes = ref<string[]>([])
    let timer: number | undefined
    let failures = 0
    let running: Promise<void> | undefined
    let queued = false
    let cursor: number | undefined
    let listening: Session | undefined
    let reconnect: number | undefined
    // 推送只唤醒常规增量拉取。网络或代理不支持事件流时，定时核对仍可独立运行。
    async function subscribe(auth: Session) {
        if (auth !== current.value || listening || cursor === undefined || failures || reconnect !== undefined) return
        const since = cursor
        listening = auth
        try {
            const signal = await listen(auth.session, since)
            if (current.value !== auth) return
            if (typeof signal.changed !== 'boolean') throw 'invalid-event'
            if (signal.changed && cursor === since) {
                schedule(50)
                return
            }
            reconnect = window.setTimeout(() => {
                reconnect = undefined
                void subscribe(auth)
            }, 250)
        } catch {
            if (current.value !== auth) return
            reconnect = window.setTimeout(() => {
                reconnect = undefined
                void subscribe(auth)
            }, 30000)
            schedule(2500)
        } finally {
            if (listening === auth) listening = undefined
        }
    }
    function schedule(delay: number) {
        window.clearTimeout(timer)
        if (current.value) timer = window.setTimeout(sync, delay)
    }
    function publish(auth: Session, action: Action) {
        if (auth !== current.value) return
        if (action.order) cacheOrder(action.order, auth.space.id)
        if (action.updated?.length) changes.value = action.updated
    }
    async function run(auth: Session) {
        const valid = () => auth === current.value
        let reply: unknown = { status: 'start' }
        try {
            for (let count = 0; count < 128 && valid(); count++) {
                const action = await local(auth.space, reply)
                if (!valid()) return
                publish(auth, action)
                if (action.status === 'done') {
                    conflict.value = false
                    lastSynced.value = Date.now()
                    error.value = ''
                    failures = 0
                    cursor = action.since
                    void subscribe(auth)
                    return
                }
                if (action.status === 'reset') throw 'data-changed'
                if (!action.send && !action.pull) throw 'invalid-backup'
                try {
                    reply = await exchange(auth.session, action.send ? { send: action.send } : { pull: action.pull })
                } catch (cause) {
                    if (
                        valid() &&
                        action.send &&
                        cause instanceof AccountHttpError &&
                        [400, 409, 413].includes(cause.status)
                    ) {
                        await local(auth.space, { status: 'rejected', operation: action.send.operation })
                    }
                    throw cause
                }
            }
            if (valid()) queued = true
        } catch (cause) {
            if (!valid()) return
            conflict.value =
                cause === 'data-changed' ||
                cause === 'invalid-backup' ||
                (cause instanceof AccountHttpError && cause.status === 409)
            failures++
            error.value =
                cause === 'data-changed'
                    ? t('fantasy.sync.conflict')
                    : cause === 'backup-too-large'
                      ? t('fantasy.sync.large')
                      : cause instanceof Error
                        ? cause.message
                        : t('fantasy.sync.failed')
        }
    }
    function sync() {
        const auth = current.value
        if (!auth) return Promise.resolve()
        if (running) {
            queued = true
            return running
        }
        window.clearTimeout(timer)
        syncing.value = true
        running = run(auth).finally(() => {
            if (auth !== current.value) return
            syncing.value = false
            running = undefined
            const delay = queued
                ? 250
                : failures
                  ? Math.min(120000, 3000 * 2 ** Math.min(failures, 6))
                  : !listening && visible.value && !document.hidden
                    ? 2500
                    : 30000
            queued = false
            schedule(delay)
        })
        return running
    }
    function wake() {
        if (current.value && !document.hidden) schedule(150)
    }
    function edited() {
        if (current.value) schedule(400)
    }
    watch(
        current,
        (auth, _, cleanup) => {
            window.clearTimeout(timer)
            queued = false
            running = undefined
            syncing.value = false
            cursor = undefined
            listening = undefined
            reconnect = undefined
            lastSynced.value = 0
            conflict.value = false
            error.value = ''
            failures = 0
            if (!auth) return
            schedule(0)
            window.addEventListener('online', wake)
            window.addEventListener('focus', wake)
            document.addEventListener('visibilitychange', wake)
            cleanup(() => {
                window.clearTimeout(timer)
                window.clearTimeout(reconnect)
                window.removeEventListener('online', wake)
                window.removeEventListener('focus', wake)
                document.removeEventListener('visibilitychange', wake)
            })
        },
        { immediate: true, flush: 'sync' },
    )
    watch(visible, (active) => {
        if (active) wake()
    })
    // 手动接管与恢复必须等到本次修改提交后的核对完成。
    async function flush() {
        const auth = current.value
        if (running) await running
        if (auth && current.value === auth) await sync()
    }
    const review = createReview({ current, local, exchange, timeline, publish, sync: flush, conflict, error })
    return { sync, edited, error, syncing, lastSynced, changes, review }
}
