import { ref, shallowReadonly, readonly, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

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
    throw new Error('习惯同步响应格式不正确。')
  }
  return board
}

export function createHabitSync(session: Readonly<Ref<Session | undefined>>, connect: (generation: number) => HabitsCloudApi) {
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

  function publish(current: Session | undefined, copy: { habits: Habit[]; version: number }) {
    if (session.value !== current || copy.version < version) return
    version = copy.version
    if (!sameHabits(habits.value, copy.habits)) habits.value = copy.habits
  }

  async function sync(current: Session) {
    const api = connect(current.session)
    for (let attempt = 0; attempt < 3 && session.value === current; attempt++) {
      const [snapshot, cloud] = await Promise.all([readHabitCopy(current.owner), api.load().then(validateBoard)])
      if (session.value !== current) return
      publish(current, snapshot)
      const merged = mergeHabits(snapshot.baseline ?? empty, snapshot.habits, cloud.habits, snapshot.deletedIds)
      let confirmed = cloud
      if (!sameHabits(merged, cloud.habits)) {
        const prepared = await prepareHabitSyncWrite(current.owner, snapshot, cloud.revision, () => session.value === current)
        if (!prepared || session.value !== current) continue
        const result = await api.save(cloud.revision, merged)
        if (session.value !== current) return
        if (result.status === 'conflict') continue
        if (result.status !== 'saved') throw new Error('习惯同步响应格式不正确。')
        confirmed = validateBoard(result.board)
      }
      const changed = snapshot.cloudRevision !== confirmed.revision || !sameHabits(snapshot.habits, confirmed.habits)
      const confirmDeletions = !!snapshot.deletedIds?.length && confirmed.revision > (snapshot.pendingWriteRevision ?? -1)
      if (!changed && !confirmDeletions && state.value === 'ready') {
        if (!pending?.again) dirty.value = false
        return
      }
      if (changed || confirmDeletions) {
        const written = await confirmHabitSync(current.owner, snapshot, confirmed, () => session.value === current)
        if (!written) continue
        publish(current, written.copy)
        if (written.newerLocalWrite) continue
      }
      if (session.value !== current) return
      state.value = 'ready'
      error.value = ''
      lastSynced.value = Date.now()
      if (!pending?.again) dirty.value = false
      return
    }
    if (session.value === current) throw new Error('习惯在其他窗口持续更新，将自动重试。')
  }

  async function refresh(afterEdit = false) {
    const current = session.value
    await ready
    if (session.value !== current || loading.value) return
    if (!current) {
      try {
        publish(current, await readHabitCopy())
        if (!session.value) error.value = ''
      } catch (cause) {
        if (!session.value) error.value = cause instanceof Error ? cause.message : '读取本机习惯失败。'
      }
      return
    }
    if (pending?.current === current) {
      pending.again ||= afterEdit
      return pending.task
    }
    const run = { current, again: false, task: sync(current).catch(cause => {
      if (session.value !== current) return
      error.value = cause instanceof Error ? cause.message : '无法同步习惯，稍后重试。'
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
    await ready
    if (current !== session.value || loading.value || (!current && error.value)) throw new Error('无法读取当前习惯数据。')
    const updated = await changeHabit(command, current?.owner)
    if (current !== session.value) throw new Error('当前账号已切换，请检查习惯。')
    publish(current, updated)
    if (!updated.conflict && current) {
      dirty.value = true
      void refresh(true)
    }
    return updated
  }

  async function importLocal() {
    const current = session.value
    if (!current) return
    const copy = await importGuestHabits(current.owner, () => session.value === current)
    if (session.value !== current) return
    guestCount.value = 0
    if (!copy) return
    publish(current, copy)
    dirty.value = true
    void refresh(true)
  }

  watch(session, current => {
    version = -1
    habits.value = empty
    loading.value = true
    error.value = ''
    lastSynced.value = 0
    dirty.value = false
    guestCount.value = 0
    state.value = current ? 'checking' : 'local'
    ready = (async () => {
      try {
        const [copy, guest] = await Promise.all([readHabitCopy(current?.owner), current ? readHabitCopy() : undefined])
        if (session.value !== current) return
        if (guest) guestCount.value = guest.habits.length
        if (current) dirty.value = !sameHabits(copy.habits, copy.baseline ?? empty)
        publish(current, copy)
      } catch (cause) {
        if (session.value === current) {
          error.value = cause instanceof Error ? cause.message : '读取本机习惯失败。'
          state.value = current ? 'offline' : 'local'
        }
      } finally {
        if (session.value === current) loading.value = false
      }
    })()
    void ready.then(() => { if (current && session.value === current && !error.value) void refresh() })
  }, { immediate: true, flush: 'sync' })

  return { session, habits: shallowReadonly(habits), state: readonly(state), error: readonly(error), loading: readonly(loading),
    lastSynced: readonly(lastSynced), dirty: readonly(dirty), guestCount: readonly(guestCount), importLocal, change, refresh }
}

export type HabitSync = ReturnType<typeof createHabitSync>
