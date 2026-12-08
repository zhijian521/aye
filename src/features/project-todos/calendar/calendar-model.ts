import type { ProjectTask, TodoProject } from '../../../contracts/project-todos'
import { localDate } from '../task-planning'

export const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const
export type CalendarView = 'month' | 'week'

function dateFromKey(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  // Calendar dates have no time zone; use local noon for date arithmetic, not UTC parsing.
  const date = new Date(2000, 0, 1, 12)
  date.setFullYear(year, month - 1, day)
  return date
}

export function offsetDay(key: string, offset: number) {
  const date = dateFromKey(key)
  date.setDate(date.getDate() + offset)
  return localDate(date)
}

export function offsetMonth(key: string, offset: number) {
  const date = dateFromKey(key)
  const day = date.getDate()
  date.setDate(1)
  date.setMonth(date.getMonth() + offset + 1, 0)
  date.setDate(Math.min(day, date.getDate()))
  return localDate(date)
}

export function weekdayIndex(key: string) {
  return (dateFromKey(key).getDay() + 6) % 7
}

export function daysInView(selected: string, view: CalendarView) {
  const monthStart = `${selected.slice(0, 7)}-01`
  const anchor = view === 'month' ? monthStart : selected
  const first = offsetDay(anchor, -weekdayIndex(anchor))
  const last = offsetDay(offsetMonth(monthStart, 1), -1)
  const count = view === 'week' ? 7 : Math.max(35, Math.ceil((weekdayIndex(monthStart) + Number(last.slice(-2))) / 7) * 7)
  return Array.from({ length: count }, (_, index) => offsetDay(first, index))
}

export function dayLabel(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  return `${year}年${month}月${day}日 ${weekdays[weekdayIndex(key)]}`
}

export type CalendarEntry = { kind: 'task' | 'deadline'; project: TodoProject; task: ProjectTask }

export function calendarEntries(projects: readonly TodoProject[], showCompleted: boolean) {
  const byDate = new Map<string, CalendarEntry[]>()
  function add(date: string | null | undefined, entry: CalendarEntry) {
    if (!date) return
    const entries = byDate.get(date)
    if (entries) entries.push(entry)
    else byDate.set(date, [entry])
  }
  for (const project of projects) {
    if (project.archived) continue
    for (const task of project.tasks) {
      if (task.completed && !showCompleted) continue
      const planned = task.plan?.date
      add(planned || task.dueDate, { kind: 'task', project, task })
      if (planned && task.dueDate !== planned) add(task.dueDate, { kind: 'deadline', project, task })
    }
  }
  for (const entries of byDate.values()) entries.sort((a, b) =>
    Number(a.kind === 'deadline') - Number(b.kind === 'deadline') || Number(a.task.completed) - Number(b.task.completed))
  return byDate
}
