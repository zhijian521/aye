import { moduleStorage, type Workspace } from '../../../shared/workspace'
import { t } from '../../../localization'
import { createProjectTodoId } from '../local-project-todos'
import { withLocalTodoData } from '../local-todo-storage'
import { localDate } from '../task-planning'
import { mergeHabits, sameHabits } from './habit-merge'
import { habitPeriods, habitUnits } from './habits'
import type { Habit, HabitGoal } from './habits'

const key = 'habits-v1'
interface HabitCopy {
  version: number
  habits: Habit[]
  baseline?: Habit[]
  cloudRevision?: number
  cloudPositions?: Record<string, number>
  deletedIds?: string[]
  removedCheckIns?: string[]
  pendingWriteRevision?: number
}
interface HabitStorage { guest: HabitCopy; accounts: Record<string, HabitCopy> }
const emptyCopy = (): HabitCopy => ({ version: 0, habits: [] })

function withHabitStorage<T>(mode: 'readonly' | 'readwrite', use: (data: HabitStorage, save: () => void) => T) {
  return withLocalTodoData<HabitStorage | Habit[], T>(key, { guest: emptyCopy(), accounts: {} }, mode, (stored, persist) => {
    const data = Array.isArray(stored) ? { guest: { version: 0, habits: stored }, accounts: {} } : stored
    return use(data, () => persist(data))
  })
}

const copyFor = (data: HabitStorage, owner?: string) => owner ? data.accounts[owner] ?? emptyCopy() : data.guest

let storage: ReturnType<typeof moduleStorage<HabitCopy>> | undefined
export function configureHabitStorage(workspace?: Workspace) {
  storage = workspace && moduleStorage(workspace, 'habits', async space => {
    if (space.id !== 'guest' && !space.owner) return emptyCopy()
    return withHabitStorage('readonly', data => copyFor(data, space.owner ?? undefined))
  })
}

function withHabits<T>(owner: string | undefined, mode: 'readonly' | 'readwrite', use: (copy: HabitCopy, save: () => void) => T) {
  if (storage) return storage((copy, save, space) => {
    if ((space.owner ?? undefined) !== owner) throw new Error(t('todos.sessionChanged'))
    return use(copy, () => save(copy))
  })
  return withHabitStorage(mode, (data, persist) => {
    const copy = copyFor(data, owner)
    return use(copy, () => {
      if (owner) data.accounts[owner] = copy
      persist()
    })
  })
}

/** Copy unowned records only after the user chooses the destination account. */
export function importGuestHabits(owner: string, isCurrent: () => boolean) {
  return withHabitStorage('readwrite', (data, save) => {
    if (!isCurrent() || !data.guest.habits.length) return
    const copy = copyFor(data, owner)
    copy.habits = mergeHabits([], data.guest.habits, copy.habits, copy.deletedIds, copy.removedCheckIns)
    copy.version++
    data.accounts[owner] = copy
    data.guest = emptyCopy()
    save()
    return copy
  })
}

export const readHabitCopy = (owner?: string) => withHabits(owner, 'readonly', copy => copy)

// Record the base revision before sending. Another window must not clear a deletion while
// an older snapshot could still reach the cloud and re-create the habit at this revision.
export function prepareHabitSyncWrite(owner: string, snapshot: HabitCopy, revision: number, isCurrent: () => boolean) {
  return withHabits(owner, 'readwrite', (copy, save) => {
    if (!isCurrent() || copy.version !== snapshot.version || (copy.cloudRevision ?? 0) > revision) return false
    if (revision > (copy.pendingWriteRevision ?? -1)) {
      copy.pendingWriteRevision = revision
      save()
    }
    return true
  })
}

export function confirmHabitSync(owner: string, snapshot: HabitCopy, board: { revision: number; habits: Habit[]; positions?: Record<string, number> }, isCurrent: () => boolean) {
  return withHabits(owner, 'readwrite', (copy, save) => {
    if (!isCurrent() || (copy.cloudRevision ?? 0) > board.revision) return
    const habits = copy.version === snapshot.version ? board.habits : mergeHabits(snapshot.habits, copy.habits, board.habits, copy.deletedIds, copy.removedCheckIns)
    if (board.revision > (copy.pendingWriteRevision ?? -1)) {
      delete copy.pendingWriteRevision
      const cloudIds = new Set(board.habits.map(habit => habit.id))
      const unconfirmed = copy.deletedIds?.filter(id => cloudIds.has(id))
      if (unconfirmed?.length) copy.deletedIds = unconfirmed
      else delete copy.deletedIds
      if (copy.removedCheckIns?.length) {
        const recorded = new Set(board.habits.flatMap(habit => habit.records.map(record => `${habit.id}/${record.id}`)))
        copy.removedCheckIns = copy.removedCheckIns.filter(key => recorded.has(key))
        if (!copy.removedCheckIns.length) delete copy.removedCheckIns
      }
    }
    copy.habits = habits
    copy.baseline = board.habits
    copy.cloudRevision = board.revision
    if (board.positions) copy.cloudPositions = board.positions
    else delete copy.cloudPositions
    copy.version++
    save()
    return { copy, newerLocalWrite: !sameHabits(habits, board.habits) }
  })
}

export type HabitChange =
  | { type: 'create'; goal: HabitGoal }
  | { type: 'edit'; id: string; goal: HabitGoal; baseline: HabitGoal }
  | { type: 'delete'; id: string }
  | { type: 'record'; id: string; amount: number }
  | { type: 'remove-record'; id: string; recordId: string }

const editableFields = ['title', 'target', 'paused'] as const

function validateGoal(goal: HabitGoal) {
  if (!goal.title || goal.title.length > 80) throw new Error(t('notes.invalidName'))
  if (!Number.isSafeInteger(goal.target) || goal.target < 1 || goal.target > 9999) throw new Error(t('habits.invalidTarget'))
  if (!habitPeriods.includes(goal.period) || !habitUnits.includes(goal.unit)) throw new Error(t('habits.invalidPeriodUnit'))
}

export function changeHabit(change: HabitChange, owner?: string) {
  return withHabits<{ habits: Habit[]; version: number; conflict?: string }>(owner, 'readwrite', (copy, save) => {
    // IndexedDB preserves object aliases. Never mutate the last shared baseline.
    const habits = structuredClone(copy.habits)
    if (change.type === 'create') {
      const goal = { ...change.goal, title: change.goal.title.trim() }
      validateGoal(goal)
      habits.push({ ...goal, id: createProjectTodoId(), records: [] })
    } else if (change.type === 'delete') {
      const index = habits.findIndex(habit => habit.id === change.id)
      if (index < 0) return { habits, version: copy.version }
      habits.splice(index, 1)
      if (owner) (copy.deletedIds ??= []).push(change.id)
    } else {
      const existing = habits.find(habit => habit.id === change.id)
      if (!existing) throw new Error(t('habits.notFound'))
      if (change.type === 'edit') {
        const { baseline } = change
        const goal = { ...change.goal, title: change.goal.title.trim() }
        const changed = editableFields.filter(field => goal[field] !== baseline[field])
        if (changed.some(field => existing[field] !== baseline[field] && existing[field] !== goal[field])) {
          return { habits, version: copy.version, conflict: t('habits.conflictingEdit') }
        }
        // Preserve fields the user did not edit, including period, unit, and any new records.
        const value = <K extends typeof editableFields[number]>(field: K) => changed.includes(field) ? goal[field] : existing[field]
        const merged = { ...existing, title: value('title'), target: value('target'), paused: value('paused') }
        validateGoal(merged)
        Object.assign(existing, merged)
      } else if (change.type === 'record') {
        if (existing.paused) throw new Error(t('habits.pausedRecord'))
        const max = existing.unit === 'times' ? 1 : 1440
        if (!Number.isSafeInteger(change.amount) || change.amount < 1 || change.amount > max) throw new Error(t('habits.invalidAmount', { max }))
        existing.records.unshift({ id: createProjectTodoId(), date: localDate(), amount: change.amount })
      } else {
        if (!existing.records.some(record => record.id === change.recordId)) return { habits, version: copy.version }
        if (owner && copy.pendingWriteRevision !== undefined) (copy.removedCheckIns ??= []).push(`${change.id}/${change.recordId}`)
        existing.records = existing.records.filter(record => record.id !== change.recordId)
      }
    }
    copy.habits = habits
    copy.version++
    save()
    return { habits, version: copy.version }
  })
}
