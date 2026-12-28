import type { Workspace } from '../../../shared/workspace'
import { localDate } from '../task-planning'
import { validDate } from '../todo-queries'
import { cycleFor, progressFor, type Habit } from './habits'

type Snapshot = { habits: Habit[]; deletedIds?: string[]; removedCheckIns?: string[] }

export async function habitStats(workspace: Workspace, valid: () => boolean, args: Record<string, unknown>) {
    const space = workspace.current.value
    const { from, to, query } = args
    if (!space || !valid()) return { error: 'revoked' }
    if (
        typeof from !== 'string' ||
        typeof to !== 'string' ||
        !validDate(from) ||
        !validDate(to) ||
        from > to ||
        Date.parse(to) - Date.parse(from) >= 366 * 86400000
    )
        return { error: 'invalidRange' }
    if (query !== null && (typeof query !== 'string' || !query.trim() || query.length > 80))
        return { error: 'invalidQuery' }
    const fragment = query?.trim().toLowerCase()
    const stored = await workspace.run<{ data: Snapshot } | null>('readObject', { kind: 'habits' }, space)
    if (!valid() || workspace.current.value !== space) return { error: 'revoked' }
    const now = new Date()
    const today = localDate(now)
    const deleted = new Set(stored?.data.deletedIds)
    const removed = new Set(stored?.data.removedCheckIns)
    const matches = (stored?.data.habits ?? []).filter(
        (h) => !deleted.has(h.id) && (!fragment || h.title.toLowerCase().includes(fragment)),
    )
    const items = matches.slice(0, 20).map((habit) => {
        const { title, unit, period, target, paused } = habit
        const records = habit.records.filter((r) => !removed.has(habit.id + '/' + r.id) && r.date <= today)
        const range = records.filter((r) => r.date >= from && r.date <= to)
        return {
            title,
            unit,
            activities: habit.plan.activities ?? [],
            paused,
            days: new Set(range.map((r) => r.date)).size,
            amount: range.reduce((sum, r) => sum + r.amount, 0),
            currentCycle: {
                period,
                start: cycleFor(period, now).start,
                target,
                amount: progressFor({ ...habit, records }, now),
            },
        }
    })
    return { data: { from, to, today, items, truncated: matches.length > items.length } }
}
