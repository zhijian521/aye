import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type { ReminderApi, ReminderRule, ReminderSnapshot } from '../../contracts/reminders'
import { moduleStorage, type Workspace } from '../../shared/workspace'
import { t } from '../../localization'
import { reminderLimit, validRules, type Delivery } from './schedule'

export interface ReminderData {
    rules: ReminderRule[]
    base?: ReminderRule[]
    sent?: (Delivery & { id: string })[]
}
type Session = { owner: string; session: number }
const webKey = 'aye.workbench.reminders.v1'
const initial = (): ReminderData => ({ rules: [] })
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export class ReminderLimitError extends Error {}

function checkRules(rules: ReminderRule[]) {
    if (Array.isArray(rules) && rules.length > reminderLimit)
        throw new ReminderLimitError(t('reminders.full', { count: reminderLimit }))
    if (!validRules(rules)) throw new Error(t('reminders.invalid'))
}

function validate(data: ReminderData) {
    checkRules(data?.rules)
    if (
        (data.base && !validRules(data.base)) ||
        (data.sent &&
            (!Array.isArray(data.sent) ||
                data.sent.some(
                    (d) =>
                        !Number.isSafeInteger(d.at) ||
                        typeof d.id !== 'string' ||
                        (d.snooze !== undefined && !Number.isSafeInteger(d.snooze)),
                )))
    ) {
        throw new Error(t('reminders.invalid'))
    }
    return data
}

// MySQL 的 JSON 键顺序与本机可能不同，按契约字段比较，忽略序列化顺序。
export function sameRule(a?: ReminderRule, b?: ReminderRule) {
    if (!a || !b) return a === b
    return (Object.keys(a) as (keyof ReminderRule)[]).every((k) => equal(a[k], b[k]))
}

function sameSet(a: ReminderRule[], b: ReminderRule[]) {
    if (a.length !== b.length) return false
    const byId = new Map(b.map((r) => [r.id, r]))
    return a.every((rule) => sameRule(rule, byId.get(rule.id)))
}

export function mergeRules(
    base: ReminderRule[],
    local: ReminderRule[],
    cloud: ReminderRule[],
    resolve?: 'local' | 'cloud',
) {
    const index = (list: ReminderRule[]) => new Map(list.map((r) => [r.id, r]))
    const prev = index(base),
        left = index(local),
        right = index(cloud)
    const rules: ReminderRule[] = []
    for (const id of new Set([...left.keys(), ...right.keys()])) {
        const a = left.get(id),
            b = right.get(id),
            before = prev.get(id)
        let selected = a
        if (sameRule(a, before)) selected = b
        else if (!sameRule(b, before) && !sameRule(a, b)) {
            if (!resolve) return
            selected = resolve === 'local' ? a : b
        }
        if (selected) rules.push(selected)
    }
    return rules
}

export function createReminderStorage(
    workspace: Workspace | undefined,
    session: Readonly<Ref<Session | undefined>>,
    connect: (generation: number) => ReminderApi,
) {
    const storage = workspace && moduleStorage(workspace, 'reminders', initial)
    const data = shallowRef(initial())
    const ready = ref(false)
    const error = ref('')
    const syncError = ref('')
    const conflict = ref(false)
    const syncing = ref(false)
    const lastSynced = ref(0)
    let generation = 0
    let runId = 0
    let retry = false
    let timer: ReturnType<typeof setTimeout> | undefined
    function schedule(delay: number) {
        clearTimeout(timer)
        if (session.value && ready.value && !conflict.value) timer = setTimeout(() => void sync(), delay)
    }
    async function transaction(change?: (copy: ReminderData) => ReminderData) {
        const current = generation
        const update = (copy: ReminderData, save: (next: ReminderData) => void) => {
            if (current !== generation) throw new Error(t('todos.sessionChanged'))
            const next = change ? validate(change(validate(copy))) : validate(copy)
            if (change && !equal(next, copy)) save(next)
            return next
        }
        const result = storage
            ? await storage(update)
            : update(JSON.parse(localStorage.getItem(webKey) ?? '{"rules":[]}'), (next) =>
                  localStorage.setItem(webKey, JSON.stringify(next)),
              )
        if (current !== generation) throw new Error(t('todos.sessionChanged'))
        if (!equal(data.value, result)) data.value = result
        return result
    }
    async function load() {
        const current = generation
        try {
            await transaction()
            if (current !== generation) return
            error.value = ''
            ready.value = true
            schedule(100)
        } catch {
            if (current === generation) error.value = t('reminders.readFailed')
        }
    }
    async function write(change: (copy: ReminderData) => ReminderData, publish = true) {
        if (!ready.value) throw new Error(t('reminders.readFailed'))
        const current = generation
        try {
            await transaction(change)
            if (current === generation) {
                error.value = ''
                if (publish) schedule(350)
            }
        } catch (cause) {
            // 容量校验由当前表单提示，避免背景列表再插入一条写入错误。
            if (current === generation && !(cause instanceof ReminderLimitError))
                error.value =
                    cause instanceof Error && cause.message === t('syncSettings.listChanged')
                        ? cause.message
                        : t('reminders.writeFailed')
            throw cause
        }
    }
    async function sync(resolve?: 'local' | 'cloud') {
        const auth = session.value
        if (!auth || !ready.value || (conflict.value && !resolve)) return
        if (syncing.value) {
            retry = true
            return
        }
        const id = ++runId
        const current = () => id === runId && session.value === auth
        syncing.value = true
        try {
            const api = connect(auth.session)
            let remote: ReminderSnapshot = await api.load()
            if (!current()) return
            const start = data.value
            if (!validRules(remote.rules) || !Number.isSafeInteger(remote.revision)) throw new Error()
            const merged = mergeRules(start.base ?? [], start.rules, remote.rules, resolve)
            if (!merged) {
                syncError.value = ''
                conflict.value = true
                return
            }
            checkRules(merged)
            if (!sameSet(merged, remote.rules)) {
                const saved = await api.save({ rules: merged, revision: remote.revision })
                if (!current()) return
                if (saved.conflict) {
                    retry = true
                    return
                }
                if (!validRules(saved.rules) || saved.conflict !== false || !sameSet(saved.rules, merged))
                    throw new Error()
                remote = saved
            }
            await transaction((copy) => {
                if (!current()) return copy
                const rules = mergeRules(start.rules, copy.rules, remote.rules, 'local')!
                if (!sameSet(rules, remote.rules)) retry = true
                return {
                    ...copy,
                    rules,
                    base: remote.rules,
                    sent: copy.sent?.filter((d) =>
                        sameRule(
                            copy.rules.find((r) => r.id === d.id),
                            rules.find((r) => r.id === d.id),
                        ),
                    ),
                }
            })
            if (current()) {
                conflict.value = false
                syncError.value = ''
                lastSynced.value = Date.now()
            }
        } catch (cause) {
            if (current()) {
                if (cause instanceof ReminderLimitError) {
                    conflict.value = false
                    syncError.value = t('reminders.syncFull', { count: reminderLimit })
                } else syncError.value = t('reminders.syncFailed')
            }
        } finally {
            if (current()) {
                syncing.value = false
                schedule(retry ? 1000 : 60_000)
                retry = false
            }
        }
    }
    watch(
        () => workspace?.current.value,
        (space) => {
            generation++
            runId++
            syncing.value = retry = false
            clearTimeout(timer)
            ready.value = false
            data.value = initial()
            error.value = ''
            conflict.value = false
            if (!workspace || space) void load()
        },
        { immediate: true, flush: 'sync' },
    )
    watch(
        session,
        () => {
            runId++
            syncing.value = retry = conflict.value = false
            syncError.value = ''
            lastSynced.value = 0
            schedule(150)
        },
        { immediate: true, flush: 'sync' },
    )
    const reconnect = () => schedule(50)
    function reload(event: StorageEvent) {
        if (!workspace && event.key === webKey) void load()
    }
    window.addEventListener('online', reconnect)
    window.addEventListener('storage', reload)
    onScopeDispose(() => {
        generation++
        runId++
        clearTimeout(timer)
        window.removeEventListener('online', reconnect)
        window.removeEventListener('storage', reload)
    })
    return { data, ready, error, write, load, sync, syncError, syncing, conflict, lastSynced }
}

export type ReminderStorage = ReturnType<typeof createReminderStorage>
