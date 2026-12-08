import type { Habit } from '../../../contracts/habits'

const fields = ['title', 'period', 'unit', 'target', 'paused'] as const

export function sameHabits(a: Habit[], b: Habit[]) {
  const content = (list: Habit[]) => JSON.stringify(list.map(habit => [habit.id, ...fields.map(field => habit[field]),
    habit.records.map(record => [record.id, record.date, record.amount])]))
  return content(a) === content(b)
}

/** Merge changed goal fields and immutable check-ins against the last shared copy. */
export function mergeHabits(baseline: Habit[], local: Habit[], cloud: Habit[], deletedIds: string[] = []): Habit[] {
  const baseById = new Map(baseline.map(habit => [habit.id, habit]))
  const deleted = new Set(deletedIds)
  const localById = new Map(local.filter(habit => !deleted.has(habit.id)).map(habit => [habit.id, habit]))
  // The deletion intent also covers creations whose cloud receipt was lost.
  const merged = cloud.filter(remote => !deleted.has(remote.id) && (localById.has(remote.id) || !baseById.has(remote.id))).map(remote => {
    const own = localById.get(remote.id)
    if (!own) return remote
    localById.delete(remote.id)
    const base = baseById.get(own.id)
    const value = <K extends typeof fields[number]>(field: K) => !base || own[field] !== base[field] ? own[field] : remote[field]
    const baseIds = new Set(base?.records.map(record => record.id))
    const localIds = new Set(own.records.map(record => record.id))
    const remoteIds = new Set(remote.records.map(record => record.id))
    // Keep independent check-ins; never resurrect a record the other client removed.
    const records = [...remote.records.filter(record => !baseIds.has(record.id) || localIds.has(record.id)),
      ...own.records.filter(record => !baseIds.has(record.id) && !remoteIds.has(record.id))]
      .sort((a, b) => b.date.localeCompare(a.date))
    return { ...remote, title: value('title'), period: value('period'), unit: value('unit'),
      target: value('target'), paused: value('paused'), records }
  })
  return [...merged, ...Array.from(localById.values()).filter(habit => !baseById.has(habit.id))]
}
