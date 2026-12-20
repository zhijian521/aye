import type { EarningsEntry, PointCardMonth } from '../../../contracts/earnings'
import { summarizeEarningsMonth } from '../earnings/earnings-ledger'

function absolutePeak(max: bigint, value: bigint) {
  const size = value < 0n ? -value : value
  return size > max ? size : max
}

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
  const peak = days.reduce((max, { net }) => absolutePeak(max, net), 1n)
  let active = 0
  let estimatedCoins = 0n
  let completeSessions = 0
  for (const session of cards.sessions) {
    if (session.seconds === null) { active += 1; continue }
    if (session.occurredOn.slice(0, 7) !== month) continue
    completeSessions += 1
    if (session.costCoins !== null) estimatedCoins += BigInt(session.costCoins)
  }
  return { totals, days, peak, active, completeSessions, estimatedCoins }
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
  const days = new Map(dates.map((day) => [day, 0n]))
  const sessions = new Set<string>()
  let seconds = 0
  let cost = 0n
  let count = 0
  for (const entry of entries) {
    const net = days.get(entry.occurredOn)
    if (!entry.quick || net === undefined) continue
    count += 1
    const amount = BigInt(entry.amountCoins)
    days.set(entry.occurredOn, entry.direction === 'expense' ? net - amount : net + amount)
  }
  for (const session of cards.flatMap(({ sessions }) => sessions)) {
    if (session.seconds === null || !days.has(session.occurredOn) || sessions.has(session.id)) continue
    sessions.add(session.id)
    seconds += session.seconds
    cost += BigInt(session.costCoins ?? 0)
  }
  const net = [...days.values()].reduce((total, value) => total + value, 0n)
  const peak = [...days.values()].reduce(absolutePeak, 1n)
  return { days: [...days].map(([day, value]) => ({ day, value })), count, net, peak, seconds, cost }
}
