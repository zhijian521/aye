import type { Workspace } from '../../../shared/workspace'
import { configureHabitStorage } from './local-habits'
import { t } from '../../../localization'
import { ref, shallowReadonly, readonly, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { applyHabitDelta, diffHabitDelta, habitBatchSize, loadHabitDelta } from './habit-delta'
import type { HabitDeltaBoard } from './habit-delta'
import type { Habit, HabitBoard, HabitsCloudApi } from '../../../contracts/habits'
import { mergeHabits, sameHabits } from './habit-merge'
import { changeHabit, confirmHabitSync, importGuestHabits, prepareHabitSyncWrite, readHabitCopy } from './local-habits'
import type { HabitChange } from './local-habits'

interface Session { owner: string; session: number }
type State = 'local' | 'checking' | 'ready' | 'offline'
const empty: Habit[] = []

function validateBoard(board: HabitBoard) {
  if (!Number.isSafeInteger(board?.revision) || board.revision < 0 || !Array.isArray(board.habits)
    || board.habits.some(habit => !habit || typeof habit.id !== 'string' || !Array.isArray(habit.records))) {
    throw new Error(t('habits.invalidSync'))
  }
  return board
}

export function createHabitSync(session: Readonly<Ref<Session | undefined>>, localOwner: Readonly<Ref<string | undefined>>, connect: (generation: number) => HabitsCloudApi, workspace?: Workspace) {
  configureHabitStorage(workspace)
  const habits = shallowRef<Habit[]>(empty)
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
      const base = snapshot.cloudPositions && snapshot.baseline && snapshot.cloudRevision !== undefined
        ? { positions: snapshot.cloudPositions, habits: snapshot.baseline, revision: snapshot.cloudRevision } : undefined
      const loaded = await loadHabitDelta(api.delta, base, isCurrent)
      if (!isCurrent()) return
      if (loaded === undefined) continue
      const delta = loaded === 'unsupported' ? undefined : loaded
      let confirmed: HabitBoard | HabitDeltaBoard = delta?.board ?? validateBoard(await api.load())
      if (!isCurrent()) return
      const loadedRevision = confirmed.revision
      const merged = mergeHabits(snapshot.baseline ?? empty, snapshot.habits, confirmed.habits,
        [...snapshot.deletedIds ?? [], ...delta?.removedGoals ?? []],
        [...snapshot.removedCheckIns ?? [], ...delta?.removedCheckIns ?? []])
      if (delta) {
        let cloud = delta.board
        const changes = diffHabitDelta(cloud, merged)
        for (let index = 0; index < changes.length; index += habitBatchSize) {
          const prepared = await prepareHabitSyncWrite(current.owner, snapshot, cloud.revision, isCurrent)
          if (!prepared || !isCurrent()) continue attempts
          const batch = changes.slice(index, index + habitBatchSize)
          const result = await api.delta.write(cloud.revision, batch)
          if (!isCurrent()) return
          if (result?.status === 'conflict') continue attempts
          if (result?.status !== 'saved' || result.revision !== cloud.revision + 1) throw new Error(t('habits.invalidDelta'))
          cloud = applyHabitDelta(cloud, batch, result.revision)
        }
        confirmed = cloud
      } else if (!sameHabits(merged, confirmed.habits)) {
        const prepared = await prepareHabitSyncWrite(current.owner, snapshot, confirmed.revision, isCurrent)
        if (!prepared || !isCurrent()) continue
        const result = await api.save(confirmed.revision, merged)
        if (!isCurrent()) return
        if (result?.status === 'conflict') continue
        if (result?.status !== 'saved') throw new Error(t('habits.invalidSync'))
        confirmed = validateBoard(result.board)
      }
      const contentChanged = !sameHabits(snapshot.habits, confirmed.habits)
      const changed = snapshot.cloudRevision !== confirmed.revision || contentChanged
        || (!!snapshot.cloudPositions !== ('positions' in confirmed))
      const confirmDeletions = !!(snapshot.deletedIds?.length || snapshot.removedCheckIns?.length) && confirmed.revision > (snapshot.pendingWriteRevision ?? -1)
      if (!changed && !confirmDeletions && state.value === 'ready') {
        if (!pending?.again) dirty.value = false
        return
      }
      if (changed || confirmDeletions) {
        const written = await confirmHabitSync(current.owner, snapshot, confirmed, () => session.value === current)
        if (!written) continue
        if (!isCurrent()) return
        publish(written.copy)
        if (written.newerLocalWrite) continue
      }
      if (session.value !== current) return
      state.value = 'ready'
      error.value = ''
      if (contentChanged || confirmed.revision !== loadedRevision || confirmDeletions) lastSynced.value = Date.now()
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
    const run = { current, again: false, task: sync(current).catch(cause => {
      if (session.value !== current) return
      error.value = cause instanceof Error ? cause.message : t('habits.syncFailed')
      state.value = 'offline'
    }) }
    pending = run
    await run.task
    if (pending !== run) return
    pending = undefined
    if (run.again && session.value === current) void refresh()
  }

  async function change(command: HabitChange) {
    const current = session.value
    const owner = localOwner.value
    const isCurrent = () => session.value === current && localOwner.value === owner
    await ready
    if (!isCurrent() || loading.value || (!current && error.value)) throw new Error(t('habits.currentUnavailable'))
    const updated = await changeHabit(command, owner)
    if (!isCurrent()) throw new Error(t('habits.accountChanged'))
    publish(updated)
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

  watch([session, localOwner, () => workspace?.current.value], ([current, owner, space], previous) => {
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
        const [copy, guest] = await Promise.all([readHabitCopy(owner), current && !workspace ? readHabitCopy() : undefined])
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
    void ready.then(() => { if (current && isCurrent() && !error.value) void refresh() })
  }, { immediate: true })

  return { session, habits: shallowReadonly(habits), state: readonly(state), error: readonly(error), loading: readonly(loading),
    lastSynced: readonly(lastSynced), dirty: readonly(dirty), guestCount: readonly(guestCount), importLocal, change, refresh }
}

export type HabitSync = ReturnType<typeof createHabitSync>
