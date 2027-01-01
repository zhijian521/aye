import { moduleStorage, type Workspace } from '../../../shared/workspace'
import { t } from '../../../localization'
import { createProjectTodoId } from '../local-project-todos'
import { withLocalTodoData } from '../local-todo-storage'
import { localDate } from '../task-planning'
import type { HabitDeltaBoard } from './habit-delta'
import { mergeHabits, sameHabits } from './habit-merge'
import { samePlan, validPlan, validReflection } from './habit-plan'
import { habitPeriods, habitUnits } from './habits'
import type { Habit, HabitGoal, HabitRecord } from './habits'

const key = 'habits-v1'
interface HabitView {
    version: number
    habits: Habit[]
}
interface HabitCopy extends HabitView {
    baseline?: Habit[]
    cloudRevision?: number
    cloudPositions?: Record<string, number>
    deletedIds?: string[]
    removedCheckIns?: string[]
    pendingWriteRevision?: number
}
interface HabitStorage {
    guest: HabitCopy
    accounts: Record<string, HabitCopy>
}
const emptyCopy = (): HabitCopy => ({ version: 0, habits: [] })

function withHabitStorage<T>(mode: 'readonly' | 'readwrite', use: (data: HabitStorage, save: () => void) => T) {
    return withLocalTodoData<HabitStorage, T>(key, { guest: emptyCopy(), accounts: {} }, mode, (data, persist) => {
        if (!data.guest || !data.accounts) throw new Error(t('todos.localReadError'))
        return use(data, () => persist(data))
    })
}

const copyFor = (data: HabitStorage, owner?: string) => (owner ? (data.accounts[owner] ?? emptyCopy()) : data.guest)

export function createHabitStorage(workspace?: Workspace) {
    const storage = workspace && moduleStorage(workspace, 'habits', emptyCopy)
    return function withHabits<T>(
        owner: string | undefined,
        mode: 'readonly' | 'readwrite',
        use: (copy: HabitCopy, save: (record?: HabitRecord) => void) => T,
        checkIn?: HabitView & { id: string },
    ) {
        if (storage && checkIn) {
            return storage.editPart<{ version: number; habits?: Habit[] }, T>(
                { part: 'checkIn', knownVersion: checkIn.version },
                (data) => data,
                ({ version, habits }, edit, space) => {
                    if ((space.owner ?? undefined) !== owner) throw new Error(t('todos.sessionChanged'))
                    if (!habits && version !== checkIn.version) throw new Error(t('habits.concurrentUpdate'))
                    return use({ version, habits: habits ?? checkIn.habits }, (record) =>
                        edit({ type: 'record', id: checkIn.id, record }),
                    )
                },
            )
        }
        if (storage)
            return storage((copy, save, space) => {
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
}
type HabitAccess = ReturnType<typeof createHabitStorage>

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

// Record the base revision before sending. Another window must not clear a deletion while
// an older snapshot could still reach the cloud and re-create the habit at this revision.
export function prepareHabitSyncWrite(
    withHabits: HabitAccess,
    owner: string,
    snapshot: HabitCopy,
    revision: number,
    isCurrent: () => boolean,
) {
    return withHabits(owner, 'readwrite', (copy, save) => {
        if (!isCurrent() || copy.version !== snapshot.version || (copy.cloudRevision ?? 0) > revision) return false
        if (revision > (copy.pendingWriteRevision ?? -1)) {
            copy.pendingWriteRevision = revision
            save()
        }
        return true
    })
}

export function confirmHabitSync(
    withHabits: HabitAccess,
    owner: string,
    snapshot: HabitCopy,
    board: HabitDeltaBoard,
    isCurrent: () => boolean,
) {
    return withHabits(owner, 'readwrite', (copy, save) => {
        if (!isCurrent() || (copy.cloudRevision ?? 0) > board.revision) return
        const habits =
            copy.version === snapshot.version
                ? board.habits
                : mergeHabits(snapshot.habits, copy.habits, board.habits, copy.deletedIds, copy.removedCheckIns)
        if (board.revision > (copy.pendingWriteRevision ?? -1)) {
            delete copy.pendingWriteRevision
            const cloudIds = new Set(board.habits.map((habit) => habit.id))
            const unconfirmed = copy.deletedIds?.filter((id) => cloudIds.has(id))
            if (unconfirmed?.length) copy.deletedIds = unconfirmed
            else delete copy.deletedIds
            if (copy.removedCheckIns?.length) {
                const recorded = new Set(
                    board.habits.flatMap((habit) => habit.records.map((record) => `${habit.id}/${record.id}`)),
                )
                copy.removedCheckIns = copy.removedCheckIns.filter((key) => recorded.has(key))
                if (!copy.removedCheckIns.length) delete copy.removedCheckIns
            }
        }
        copy.habits = habits
        copy.baseline = board.habits
        copy.cloudRevision = board.revision
        copy.cloudPositions = board.positions
        copy.version++
        save()
        return { copy, newerLocalWrite: !sameHabits(habits, board.habits) }
    })
}

export type HabitChange =
    | { type: 'create'; goal: HabitGoal; id?: string; uniqueTitle?: boolean }
    | { type: 'edit'; id: string; goal: HabitGoal; baseline: HabitGoal }
    | { type: 'delete'; id: string }
    | {
          type: 'record'
          id: string
          recordId?: string
          date?: string
          amount: number
          activity?: string
          reflection?: string
          expected?: { title: string; unit: Habit['unit'] }
      }
    | { type: 'remove-record'; id: string; recordId: string }

const editableFields = ['title', 'target', 'paused'] as const

function validateGoal(goal: HabitGoal) {
    if (!validPlan(goal.plan)) throw new Error(t('habits.invalidPlan'))
    if (!goal.title || goal.title.length > 80) throw new Error(t('notes.invalidName'))
    if (!Number.isSafeInteger(goal.target) || goal.target < 1 || goal.target > 9999)
        throw new Error(t('habits.invalidTarget'))
    if (!habitPeriods.includes(goal.period) || !habitUnits.includes(goal.unit))
        throw new Error(t('habits.invalidPeriodUnit'))
}

export function changeHabit(
    withHabits: HabitAccess,
    change: HabitChange,
    owner: string | undefined,
    allowed: () => boolean,
    view: HabitView,
) {
    const checkIn = change.type === 'record' && view.version >= 0 ? { ...view, id: change.id } : undefined
    function apply(
        copy: HabitCopy,
        save: (record?: HabitRecord) => void,
    ): HabitView & { saved?: boolean; conflict?: string } {
        if (!allowed()) throw new Error(t('habits.accountChanged'))
        // The visible list and IndexedDB sync baseline may share objects. Replace only the changed ones.
        const habits = copy.habits.slice()
        let record: HabitRecord | undefined
        if (change.type === 'create') {
            const goal = { ...change.goal, title: change.goal.title.trim() }
            validateGoal(goal)
            if (change.id && habits.some((h) => h.id === change.id)) throw new Error(t('habits.concurrentUpdate'))
            if (change.uniqueTitle && habits.some((h) => h.title === goal.title))
                return { habits, version: copy.version, conflict: t('habits.conflictingEdit') }
            habits.push({ ...goal, id: change.id ?? createProjectTodoId(), records: [] })
        } else if (change.type === 'delete') {
            const index = habits.findIndex((habit) => habit.id === change.id)
            if (index < 0) return { habits, version: copy.version }
            habits.splice(index, 1)
            if (owner) (copy.deletedIds ??= []).push(change.id)
        } else {
            const index = habits.findIndex((habit) => habit.id === change.id)
            const existing = habits[index]
            if (!existing) throw new Error(t('habits.notFound'))
            if (change.type === 'edit') {
                const { baseline } = change
                const goal = { ...change.goal, title: change.goal.title.trim() }
                const changed = editableFields.filter((field) => goal[field] !== baseline[field])
                if (changed.some((field) => existing[field] !== baseline[field] && existing[field] !== goal[field])) {
                    return { habits, version: copy.version, conflict: t('habits.conflictingEdit') }
                }
                // Preserve fields the user did not edit, including period, unit, and any new records.
                const value = <K extends (typeof editableFields)[number]>(field: K) =>
                    changed.includes(field) ? goal[field] : existing[field]
                const merged = { ...existing, title: value('title'), target: value('target'), paused: value('paused') }
                if (!samePlan(baseline.plan, goal.plan)) {
                    if (!samePlan(existing.plan, baseline.plan) && !samePlan(existing.plan, goal.plan))
                        return { habits, version: copy.version, conflict: t('habits.conflictingEdit') }
                    merged.plan = structuredClone(goal.plan)
                }
                validateGoal(merged)
                if (changed.every((key) => merged[key] === existing[key]) && samePlan(existing.plan, merged.plan))
                    return { habits, version: copy.version }
                habits[index] = merged
            } else if (change.type === 'record') {
                if (existing.paused || existing.plan?.archived) throw new Error(t('habits.pausedRecord'))
                if (
                    change.expected &&
                    (existing.title !== change.expected.title || existing.unit !== change.expected.unit)
                )
                    return { habits, version: copy.version, conflict: t('habits.conflictingEdit') }
                const max = existing.unit === 'times' ? 1 : 1440
                if (!Number.isSafeInteger(change.amount) || change.amount < 1 || change.amount > max)
                    throw new Error(t('habits.invalidAmount', { max }))
                const { activity, reflection } = change
                if (reflection !== undefined && !validReflection(reflection))
                    throw new Error(t('habits.invalidReflection'))
                if (activity !== undefined && !existing.plan.activities?.includes(activity))
                    throw new Error(t('habits.conflictingEdit'))
                const recordId = change.recordId ?? createProjectTodoId()
                const previous = existing.records.find((item) => item.id === recordId)
                if (previous) {
                    if (
                        previous.amount !== change.amount ||
                        (change.date && previous.date !== change.date) ||
                        previous.activity !== (activity || undefined) ||
                        previous.reflection !== (reflection || undefined)
                    )
                        return { habits, version: copy.version, conflict: t('habits.conflictingEdit') }
                    return { habits, version: copy.version }
                }
                record = {
                    id: recordId,
                    date: change.date ?? localDate(),
                    amount: change.amount,
                    ...(activity ? { activity } : {}),
                    ...(reflection ? { reflection } : {}),
                }
                habits[index] = { ...existing, records: [record, ...existing.records] }
            } else {
                if (!existing.records.some((record) => record.id === change.recordId))
                    return { habits, version: copy.version }
                if (owner && copy.pendingWriteRevision !== undefined)
                    (copy.removedCheckIns ??= []).push(`${change.id}/${change.recordId}`)
                habits[index] = { ...existing, records: existing.records.filter((item) => item.id !== change.recordId) }
            }
        }
        copy.habits = habits
        copy.version++
        save(record)
        return { habits, version: copy.version, saved: true }
    }
    return withHabits(owner, 'readwrite', apply, checkIn)
}
