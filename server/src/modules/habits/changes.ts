import { isDeepStrictEqual } from 'node:util'
import type { Habit, HabitChange } from './schema.js'

export function changesBetween(before: Habit[], after: Habit[]): HabitChange[] {
  const old = new Map(
    before.map(({ id, records, ...goal }, position) => [id, { records, goal: { ...goal, position } }]),
  )
  const changes: HabitChange[] = []
  for (const [position, { id, records, ...goal }] of after.entries()) {
    const previous = old.get(id)
    const value = { ...goal, position }
    if (!isDeepStrictEqual(previous?.goal, value)) changes.push({ type: 'goal', habitId: id, value })
    old.delete(id)
    const prior = new Map(previous?.records.map(({ id, ...value }) => [id, value]))
    for (const { id: recordId, ...value } of records) {
      if (!isDeepStrictEqual(prior.get(recordId), value))
        changes.push({ type: 'record', habitId: id, recordId, value })
      prior.delete(recordId)
    }
    for (const recordId of prior.keys()) changes.push({ type: 'record', habitId: id, recordId, value: null })
  }
  for (const habitId of old.keys()) changes.push({ type: 'goal', habitId, value: null })
  return changes
}

export function materialize(changes: HabitChange[]): Habit[] {
  const goals = new Map<string, { position: number; habit: Habit }>()
  for (const change of changes) {
    if (change.type !== 'goal' || !change.value) continue
    const { position, ...goal } = change.value
    goals.set(change.habitId, { position, habit: { id: change.habitId, ...goal, records: [] } })
  }
  for (const change of changes) {
    if (change.type === 'record' && change.value)
      goals.get(change.habitId)?.habit.records.push({ id: change.recordId, ...change.value })
  }
  return [...goals.values()]
    .sort((a, b) => a.position - b.position || a.habit.id.localeCompare(b.habit.id))
    .map(({ habit }) => ({
      ...habit,
      records: habit.records.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    }))
}
