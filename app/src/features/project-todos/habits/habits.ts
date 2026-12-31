import { t } from '../../../localization'
import type { Habit, HabitPeriod, HabitUnit } from '../../../contracts/habits'
export type { Habit, HabitGoal, HabitPeriod, HabitRecord, HabitUnit } from '../../../contracts/habits'
import { daysBetween, localDate, offsetDay, offsetMonth, weekdayIndex } from '../../../shared/calendar-date'

export const habitPeriods = ['day', 'week', 'month'] as const
export const habitUnits = ['times', 'minutes'] as const
export const habitPeriodLabel = (period: HabitPeriod) => t(`habits.period.${period}`)
export const habitUnitLabel = (unit: HabitUnit) => t(`habits.unit.${unit}`)
export const habitAmount = (unit: HabitUnit, count: number) => t(`habits.amount.${unit}`, { count }, count)

export function cycleFor(period: HabitPeriod, now: Date) {
    const today = localDate(now)
    if (period === 'month') {
        const start = today.slice(0, 7) + '-01'
        return { start, end: offsetMonth(start, 1) }
    }
    const start = period === 'week' ? offsetDay(today, -weekdayIndex(today)) : today
    return { start, end: offsetDay(start, period === 'week' ? 7 : 1) }
}

export function progressFor(habit: Habit, now: Date) {
    const { start, end } = cycleFor(habit.period, now)
    const today = localDate(now)
    return habit.records.reduce(
        (sum, entry) => (entry.date >= start && entry.date < end && entry.date <= today ? sum + entry.amount : sum),
        0,
    )
}

// 先取本地日期，再按日历周分桶，避免夏令时切换时把周一算进上一周。
export function weeklyTotals(records: Habit['records'], now: Date) {
    const today = localDate(now)
    const first = offsetDay(today, -weekdayIndex(today) - 49)
    const weeks = Array.from({ length: 8 }, (_, i) => ({
        start: offsetDay(first, i * 7),
        end: offsetDay(first, i * 7 + 6),
        amount: 0,
    }))
    for (const entry of records) {
        if (entry.date < first || entry.date > today) continue
        const week = weeks[Math.floor(daysBetween(first, entry.date) / 7)]
        if (week) week.amount += entry.amount
    }
    return weeks
}
