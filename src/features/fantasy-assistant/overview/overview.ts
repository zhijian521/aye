import type { EarningsEntry, PointCardMonth } from '../../../contracts/earnings'
import { summarizeOnlineDay } from '../earnings/ledger-report'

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

export function buildRecentWeek(
    entries: readonly EarningsEntry[],
    cards: readonly PointCardMonth[],
    dates: readonly string[],
) {
    const days = dates.map((day) => ({ day, net: 0n, quick: 0n, count: 0, quickCount: 0, seconds: 0 }))
    const lookup = new Map(days.map((row) => [row.day, row]))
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
        }
    }
    const totals = days.reduce(
        (sum, row) => ({
            net: sum.net + row.net,
            quick: sum.quick + row.quick,
            count: sum.count + row.count,
            quickCount: sum.quickCount + row.quickCount,
            seconds: sum.seconds + row.seconds,
        }),
        { net: 0n, quick: 0n, count: 0, quickCount: 0, seconds: 0 },
    )
    return { days, totals }
}

export type OverviewWeek = ReturnType<typeof buildRecentWeek>
