import { t } from '../../../localization'
import type { Habit, HabitPeriod, HabitUnit } from '../../../contracts/habits'
export type { Habit, HabitGoal, HabitPeriod, HabitRecord, HabitUnit } from '../../../contracts/habits'
import { localDate, localDateAfter } from '../task-planning'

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
    const first = -((now.getDay() + 6) % 7) - 49
    const weeks = Array.from({ length: 8 }, (_, i) => ({
        start: localDateAfter(first + i * 7, now),
        end: localDateAfter(first + i * 7 + 6, now),
        amount: 0,
    }))
    const start = Date.parse(weeks[0].start)
    for (const entry of records) {
        if (entry.date < weeks[0].start || entry.date > today) continue
        const week = weeks[Math.floor((Date.parse(entry.date) - start) / 604800000)]
        if (week) week.amount += entry.amount
    }
    return weeks
}
