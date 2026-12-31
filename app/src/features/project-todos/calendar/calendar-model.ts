import { computed } from 'vue'
import { activeLocale } from '../../../localization'
import type { ProjectTask, TodoProject } from '../../../contracts/project-todos'
import { offsetDay, offsetMonth, weekdayIndex } from '../../../shared/calendar-date'

const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const
export type CalendarView = 'month' | 'week'

export { offsetDay, offsetMonth, weekdayIndex }

export function daysInView(selected: string, view: CalendarView) {
    const monthStart = `${selected.slice(0, 7)}-01`
    const anchor = view === 'month' ? monthStart : selected
    const first = offsetDay(anchor, -weekdayIndex(anchor))
    const last = offsetDay(offsetMonth(monthStart, 1), -1)
    const count =
        view === 'week' ? 7 : Math.max(35, Math.ceil((weekdayIndex(monthStart) + Number(last.slice(-2))) / 7) * 7)
    return Array.from({ length: count }, (_, index) => offsetDay(first, index))
}

const fullDateFormat = computed(
    () =>
        new Intl.DateTimeFormat(activeLocale.value, {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            weekday: 'long',
            timeZone: 'UTC',
        }),
)
export function weekdayLabel(key: string) {
    return activeLocale.value === 'zh-CN' ? weekdays[weekdayIndex(key)] : weekdayFormat.value.format(Date.parse(key))
}
const weekdayFormat = computed(() => new Intl.DateTimeFormat(activeLocale.value, { weekday: 'short', timeZone: 'UTC' }))

export function dayLabel(key: string) {
    if (activeLocale.value !== 'zh-CN') return fullDateFormat.value.format(Date.parse(key))
    const [year, month, day] = key.split('-').map(Number)
    return `${year}年${month}月${day}日 ${weekdays[weekdayIndex(key)]}`
}

export type CalendarEntry = { project: TodoProject; task: ProjectTask }

export function calendarEntries(projects: readonly TodoProject[]) {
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
            add(task.dueDate, { project, task })
        }
    }
    for (const entries of byDate.values()) entries.sort((a, b) => Number(a.task.completed) - Number(b.task.completed))
    return byDate
}
