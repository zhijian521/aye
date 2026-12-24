import { t } from '../../../localization'
import type { Habit, HabitPeriod, HabitUnit } from '../../../contracts/habits'
export type { Habit, HabitGoal, HabitPeriod, HabitRecord, HabitUnit } from '../../../contracts/habits'
import { localDate } from '../task-planning'

export const habitPeriods = ['day', 'week', 'month'] as const
export const habitUnits = ['times', 'minutes'] as const
export const habitPeriodLabel = (period: HabitPeriod) => t(`habits.period.${period}`)
export const habitUnitLabel = (unit: HabitUnit) => t(`habits.unit.${unit}`)
export const habitAmount = (unit: HabitUnit, count: number) => t(`habits.amount.${unit}`, { count }, count)

export function cycleFor(period: HabitPeriod, now: Date) {
    const start = new Date(now)
    start.setHours(12, 0, 0, 0)
    if (period === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
    if (period === 'month') start.setDate(1)
    const end = new Date(start)
    if (period === 'month') end.setMonth(end.getMonth() + 1)
    else end.setDate(end.getDate() + (period === 'week' ? 7 : 1))
    return { start: localDate(start), end: localDate(end) }
}

export function upcomingHabitNote(period: HabitPeriod, now: Date) {
    const last = new Date(now)
    last.setDate(last.getDate() + 7)
    const lastDate = localDate(last)
    const nextCycle = cycleFor(period, now).end
    if (period === 'day') return t('habits.range', { start: nextCycle, end: lastDate })
    if (nextCycle <= lastDate) return t(period === 'week' ? 'habits.nextWeek' : 'habits.nextMonth', { date: nextCycle })
}

export function progressFor(habit: Habit, now: Date) {
    const { start, end } = cycleFor(habit.period, now)
    const today = localDate(now)
    return habit.records.reduce(
        (sum, entry) => (entry.date >= start && entry.date < end && entry.date <= today ? sum + entry.amount : sum),
        0,
    )
}
