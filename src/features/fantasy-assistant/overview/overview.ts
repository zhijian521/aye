import type { EarningsEntry, PointCardMonth } from '../../../contracts/earnings'
import { summarizeOnlineDay } from '../earnings/ledger-report'
import { summarizeEarningsMonth } from '../earnings/earnings-ledger'

export function buildOverview(entries: readonly EarningsEntry[], cards: PointCardMonth, month: string) {
  const totals = summarizeEarningsMonth(entries, month)
  const end = new Date(`${month}-01T00:00:00Z`)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  const days = Array.from({ length: end.getUTCDate() }, (_, index) => ({ day: index + 1, income: 0n, expense: 0n, net: 0n }))
  for (const entry of entries) {
    if (entry.occurredOn.slice(0, 7) !== month) continue
    const day = days[Number(entry.occurredOn.slice(8)) - 1]
    if (!day) continue
    const amount = BigInt(entry.amountCoins)
    if (entry.direction === 'income') day.income += amount
    else day.expense += amount
    day.net = day.income - day.expense
  }
  let active = 0
  let estimatedCoins = 0n
  let completeSessions = 0
  for (const session of cards.sessions) {
    if (session.seconds === null) { active += 1; continue }
    const activeDays = days.map(({ day }) => summarizeOnlineDay([session], month + '-' + String(day).padStart(2, '0'), 0))
    if (activeDays.some(part => part.seconds)) completeSessions += 1
    for (const part of activeDays) estimatedCoins += part.cost
  }
  return { totals, days, active, completeSessions, estimatedCoins }
}

export function recentOverviewRanges(to: string) {
  const end = new Date(`${to}T00:00Z`)
  const dates = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(end)
    day.setUTCDate(day.getUTCDate() - 6 + index)
    return day.toISOString().slice(0, 10)
  })
  const previousMonth = new Date(end)
  previousMonth.setUTCDate(0)
  previousMonth.setUTCDate(Math.min(previousMonth.getUTCDate(), end.getUTCDate()))
  return { dates, monthFrom: previousMonth.toISOString().slice(0, 10), to }
}

export function buildRecentWeek(entries: readonly EarningsEntry[], cards: readonly PointCardMonth[], dates: readonly string[]) {
  const days = dates.map(day => ({ day, net: 0n, quick: 0n, count: 0, quickCount: 0, seconds: 0, cost: 0n }))
  const lookup = new Map(days.map(row => [row.day, row]))
  for (const entry of entries) {
    const row = lookup.get(entry.occurredOn)
    if (!row) continue
    const value = BigInt(entry.amountCoins) * (entry.direction === 'expense' ? -1n : 1n)
    row.net += value
    row.count++
    if (entry.quick) {
      row.quick += value
      row.quickCount++
    }
  }
  const sessions = new Set<string>()
  for (const session of cards.flatMap(({ sessions }) => sessions)) {
    if (session.seconds === null || sessions.has(session.id)) continue
    sessions.add(session.id)
    for (const row of days) {
      const part = summarizeOnlineDay([session], row.day, 0)
      row.seconds += part.seconds
      row.cost += part.cost
    }
  }
  const totals = days.reduce((sum, row) => ({
    net: sum.net + row.net, quick: sum.quick + row.quick, count: sum.count + row.count,
    quickCount: sum.quickCount + row.quickCount, seconds: sum.seconds + row.seconds, cost: sum.cost + row.cost,
  }), { net: 0n, quick: 0n, count: 0, quickCount: 0, seconds: 0, cost: 0n })
  return { days, totals }
}

export type OverviewWeek = ReturnType<typeof buildRecentWeek>
