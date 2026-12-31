import type { Workspace } from '../../../shared/workspace'
import { configureHabitStorage } from './local-habits'
import { t } from '../../../localization'
import { ref, shallowReadonly, readonly, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { applyHabitDelta, diffHabitDelta, habitBatches, loadHabitDelta } from './habit-delta'
import type { Habit, HabitDeltaApi } from '../../../contracts/habits'
import { mergeHabits, sameHabits } from './habit-merge'
import { changeHabit, confirmHabitSync, importGuestHabits, prepareHabitSyncWrite, readHabitCopy } from './local-habits'
import type { HabitChange } from './local-habits'

interface Session {
    owner: string
    session: number
}
type State = 'local' | 'checking' | 'ready' | 'offline'
const empty: Habit[] = []

export function createHabitSync(
    session: Readonly<Ref<Session | undefined>>,
    localOwner: Readonly<Ref<string | undefined>>,
    connect: (generation: number) => HabitDeltaApi,
    workspace?: Workspace,
) {
    configureHabitStorage(workspace)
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

    function publish(copy: { habits: Habit[]; version: number }) {
        if (copy.version < version) return
        version = copy.version
        if (!sameHabits(habits.value, copy.habits)) habits.value = copy.habits
    }

    async function sync(current: Session) {
        const api = connect(current.session)
        const isCurrent = () => session.value === current
        attempts: for (let attempt = 0; attempt < 3 && isCurrent(); attempt++) {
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
                const prepared = await prepareHabitSyncWrite(current.owner, snapshot, confirmed.revision, isCurrent)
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
                const written = await confirmHabitSync(
                    current.owner,
                    snapshot,
                    confirmed,
                    () => session.value === current,
                )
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
        const isCurrent = () => session.value === current && localOwner.value === owner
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
        await ready
        if (session.value !== current || localOwner.value !== owner || loading.value)
            throw new Error(t('habits.currentUnavailable'))
        const copy = await readHabitCopy(owner)
        if (session.value !== current || localOwner.value !== owner) throw new Error(t('habits.accountChanged'))
        publish(copy)
        return copy.habits
    }

    async function change(command: HabitChange, allowed?: () => boolean) {
        const current = session.value
        const owner = localOwner.value
        const isCurrent = () => session.value === current && localOwner.value === owner
        await ready
        if (!isCurrent() || (allowed && !allowed()) || loading.value || (!current && error.value))
            throw new Error(t('habits.currentUnavailable'))
        const updated = await changeHabit(command, owner, allowed)
        if (!isCurrent()) throw new Error(t('habits.accountChanged'))
        const changed = updated.version > version
        publish(updated)
        if (changed && !updated.conflict && command.type === 'record') recorded.value = { id: command.id }
        if (!updated.conflict && current) {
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
        [session, localOwner, () => workspace?.current.value],
        ([current, owner, space], previous) => {
            const isCurrent = () => session.value === current && localOwner.value === owner
            version = -1
            if (owner !== previous[1] || space !== previous[2]) {
                habits.value = empty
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
                    if (!isCurrent()) return
                    if (guest) guestCount.value = guest.habits.length
                    if (current) dirty.value = !sameHabits(copy.habits, copy.baseline ?? empty)
                    publish(copy)
                } catch (cause) {
                    if (isCurrent()) {
                        error.value = cause instanceof Error ? cause.message : t('habits.loadFailed')
                        state.value = current ? 'offline' : 'local'
                    }
                } finally {
                    if (isCurrent()) loading.value = false
                }
            })()
            void ready.then(() => {
                if (current && isCurrent() && !error.value) void refresh()
            })
        },
        { immediate: true },
    )

    return {
        session,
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
