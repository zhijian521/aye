import type { EarningsEntry, PointCardMonth } from '../../../contracts/earnings'
import { summarizeEarningsMonth } from '../earnings-ledger'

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
  const peak = days.reduce((max, { net }) => {
    const size = net < 0n ? -net : net
    return size > max ? size : max
  }, 1n)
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
