import { localDate } from '../task-planning'

export const habitPeriods = ['day', 'week', 'month'] as const
export const habitUnits = ['times', 'minutes'] as const
export type HabitPeriod = typeof habitPeriods[number]
export type HabitUnit = typeof habitUnits[number]
export interface HabitGoal {
  title: string
  period: HabitPeriod
  unit: HabitUnit
  target: number
  paused: boolean
}
export interface HabitRecord { id: string; date: string; amount: number }
export interface Habit extends HabitGoal { id: string; records: HabitRecord[] }

export const periodNames = { day: '每天', week: '每周', month: '每月' }
export const unitNames = { times: '次', minutes: '分钟' }

export function cycleFor(period: HabitPeriod, now: Date) {
  const start = new Date(now)
  start.setHours(12, 0, 0, 0)
  if (period === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7)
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
  if (period === 'day') return `每天重复 · ${nextCycle} 至 ${lastDate}`
  if (nextCycle <= lastDate) return `${nextCycle} 开始新一${period === 'week' ? '周' : '月'}`
  return '目标继续进行，可在本周期内灵活安排。'
}

export function progressFor(habit: Habit, now: Date) {
  const { start, end } = cycleFor(habit.period, now)
  const today = localDate(now)
  return habit.records.reduce((sum, entry) =>
    entry.date >= start && entry.date < end && entry.date <= today ? sum + entry.amount : sum, 0)
}
