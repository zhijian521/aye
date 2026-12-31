import type { Workspace } from '../../../shared/workspace'
import { t } from '../../../localization'
import { onScopeDispose, ref, shallowReadonly, readonly, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { applyHabitDelta, diffHabitDelta, habitBatches, loadHabitDelta } from './habit-delta'
import type { Habit, HabitDeltaApi } from '../../../contracts/habits'
import { mergeHabits, sameHabits } from './habit-merge'
import {
    changeHabit,
    confirmHabitSync,
    createHabitStorage,
    importGuestHabits,
    prepareHabitSyncWrite,
} from './local-habits'
import type { HabitChange } from './local-habits'

interface Session {
    owner: string
    session: number
}
type State = 'local' | 'checking' | 'ready' | 'offline'
const empty: Habit[] = []

export function createHabitSync(
    authorization: Readonly<Ref<Session | undefined>>,
    localOwner: Readonly<Ref<string | undefined>>,
    connect: (generation: number) => HabitDeltaApi,
    workspace?: Workspace,
) {
    const store = createHabitStorage(workspace)
    const readHabitCopy = (owner?: string) => store(owner, 'readonly', (copy) => copy)
    const session = shallowRef<Session>()
    const habits = shallowRef<Habit[]>(empty)
    const recorded = shallowRef<{ id: string }>()
    const state = ref<State>('local')
    const error = ref('')
    const loading = ref(true)
    const lastSynced = ref(0)
    const dirty = ref(false)
    const guestCount = ref(0)
    let version = -1
    let ready: Promise<void> = Promise.resolve()
    let pending: { current: Session; task: Promise<void>; again: boolean } | undefined
    let disposed = false
    onScopeDispose(() => {
        disposed = true
        session.value = undefined
        pending = undefined
    })

    // 暂停同步不撤销本机读写。换空间（包括重新选择同一账号）或卸载才让原操作失效。
    function localScope(owner: string | undefined) {
        const space = workspace?.current.value
        return () => !disposed && localOwner.value === owner && workspace?.current.value === space
    }

    function publish(copy: { habits: Habit[]; version: number }) {
        if (copy.version < version) return
        version = copy.version
        if (!sameHabits(habits.value, copy.habits)) habits.value = copy.habits
    }

    async function sync(current: Session) {
        const api = connect(current.session)
        const isCurrent = () => session.value === current
        attempts: for (let attempt = 0; attempt < 3 && isCurrent(); attempt++) {
            // 重新读取的快照已包含此前排队的编辑，只为读取之后的新编辑补跑。
            if (pending?.current === current) pending.again = false
            const snapshot = await readHabitCopy(current.owner)
            if (!isCurrent()) return
            publish(snapshot)
            const base =
                snapshot.cloudPositions && snapshot.baseline && snapshot.cloudRevision !== undefined
                    ? {
                          positions: snapshot.cloudPositions,
                          habits: snapshot.baseline,
                          revision: snapshot.cloudRevision,
                      }
                    : undefined
            const delta = await loadHabitDelta(api, base, isCurrent)
            if (!isCurrent()) return
            if (!delta) continue
            let confirmed = delta.board
            const merged = mergeHabits(
                snapshot.baseline ?? empty,
                snapshot.habits,
                confirmed.habits,
                [...(snapshot.deletedIds ?? []), ...delta.removedGoals],
                [...(snapshot.removedCheckIns ?? []), ...delta.removedCheckIns],
            )
            const changes = diffHabitDelta(confirmed, merged)
            for (const batch of habitBatches(changes)) {
                const prepared = await prepareHabitSyncWrite(
                    store,
                    current.owner,
                    snapshot,
                    confirmed.revision,
                    isCurrent,
                )
                if (!prepared || !isCurrent()) continue attempts
                const result = await api.write(confirmed.revision, batch)
                if (!isCurrent()) return
                if (result?.status === 'conflict') continue attempts
                if (result?.status !== 'saved' || result.revision !== confirmed.revision + 1)
                    throw new Error(t('habits.invalidDelta'))
                confirmed = applyHabitDelta(confirmed, batch, result.revision)
            }
            const contentChanged = !sameHabits(snapshot.habits, confirmed.habits)
            const changed = snapshot.cloudRevision !== confirmed.revision || contentChanged || !snapshot.cloudPositions
            const confirmDeletions =
                !!(snapshot.deletedIds?.length || snapshot.removedCheckIns?.length) &&
                confirmed.revision > (snapshot.pendingWriteRevision ?? -1)
            if (!changed && !confirmDeletions && state.value === 'ready') {
                if (!pending?.again) dirty.value = false
                return
            }
            if (changed || confirmDeletions) {
                const written = await confirmHabitSync(store, current.owner, snapshot, confirmed, isCurrent)
                if (!written) continue
                if (!isCurrent()) return
                publish(written.copy)
                if (written.newerLocalWrite) continue
            }
            if (session.value !== current) return
            state.value = 'ready'
            error.value = ''
            if (contentChanged || changes.length || confirmDeletions) lastSynced.value = Date.now()
            if (!pending?.again) dirty.value = false
            return
        }
        if (session.value === current) throw new Error(t('habits.concurrentUpdate'))
    }

    async function refresh(afterEdit = false) {
        const current = session.value
        const owner = localOwner.value
        const local = localScope(owner)
        const isCurrent = () => session.value === current && local()
        await ready
        if (!isCurrent() || loading.value) return
        if (!current) {
            try {
                const copy = await readHabitCopy(owner)
                if (!isCurrent()) return
                publish(copy)
                error.value = ''
            } catch (cause) {
                if (isCurrent()) error.value = cause instanceof Error ? cause.message : t('habits.loadFailed')
            }
            return
        }
        if (pending?.current === current) {
            pending.again ||= afterEdit
            return pending.task
        }
        const run = {
            current,
            again: false,
            task: sync(current).catch((cause) => {
                if (session.value !== current) return
                error.value = cause instanceof Error ? cause.message : t('habits.syncFailed')
                state.value = 'offline'
            }),
        }
        pending = run
        await run.task
        if (pending !== run) return
        pending = undefined
        if (run.again && session.value === current) void refresh()
    }

    async function snapshot() {
        const current = session.value
        const owner = localOwner.value
        const local = localScope(owner)
        await ready
        if (!local() || session.value !== current || loading.value) throw new Error(t('habits.currentUnavailable'))
        const copy = await readHabitCopy(owner)
        if (!local() || session.value !== current) throw new Error(t('habits.accountChanged'))
        publish(copy)
        return copy.habits
    }

    async function change(command: HabitChange, allowed?: () => boolean) {
        const owner = localOwner.value
        const local = localScope(owner)
        const canWrite = () => local() && (!allowed || allowed())
        await ready
        if (!canWrite() || loading.value || (!session.value && error.value))
            throw new Error(t('habits.currentUnavailable'))
        const updated = await changeHabit(store, command, owner, canWrite)
        if (!local()) throw new Error(t('habits.accountChanged'))
        const changed = updated.version > version
        publish(updated)
        if (changed && !updated.conflict && command.type === 'record') recorded.value = { id: command.id }
        if (!updated.conflict && session.value) {
            dirty.value = true
            void refresh(true)
        }
        return updated
    }

    async function importLocal() {
        if (workspace) return
        const current = session.value
        if (!current) return
        const copy = await importGuestHabits(current.owner, () => session.value === current)
        if (session.value !== current) return
        guestCount.value = 0
        if (!copy) return
        publish(copy)
        dirty.value = true
        void refresh(true)
    }

    watch(
        [authorization, localOwner, () => workspace?.current.value],
        ([auth, owner, space], previous, cleanup) => {
            // 登录对象在暂停后会被复用，每次恢复都要建立独立的在线会话。
            const current = auth && auth.owner === owner ? { ...auth } : undefined
            session.value = current
            pending = undefined
            let active = true
            cleanup(() => {
                active = false
            })
            if (owner !== previous[1] || space !== previous[2]) {
                version = -1
                habits.value = empty
                recorded.value = undefined
                loading.value = true
            }
            error.value = ''
            lastSynced.value = 0
            dirty.value = false
            guestCount.value = 0
            state.value = current ? 'checking' : 'local'
            if (workspace && !space) return
            ready = (async () => {
                try {
                    const [copy, guest] = await Promise.all([
                        readHabitCopy(owner),
                        current && !workspace ? readHabitCopy() : undefined,
                    ])
                    if (!active) return
                    if (guest) guestCount.value = guest.habits.length
                    if (current) dirty.value = !sameHabits(copy.habits, copy.baseline ?? empty)
                    publish(copy)
                } catch (cause) {
                    if (active) {
                        error.value = cause instanceof Error ? cause.message : t('habits.loadFailed')
                        state.value = current ? 'offline' : 'local'
                    }
                } finally {
                    if (active) loading.value = false
                }
            })()
            void ready.then(() => {
                if (current && active && !error.value) void refresh()
            })
        },
        { immediate: true, flush: 'sync' },
    )

    return {
        session: shallowReadonly(session),
        recorded,
        habits: shallowReadonly(habits),
        state: readonly(state),
        error: readonly(error),
        loading: readonly(loading),
        lastSynced: readonly(lastSynced),
        dirty: readonly(dirty),
        guestCount: readonly(guestCount),
        importLocal,
        snapshot,
        change,
        refresh,
    }
}

export type HabitSync = ReturnType<typeof createHabitSync>
