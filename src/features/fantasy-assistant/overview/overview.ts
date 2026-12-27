import type { CharacterMetric } from '../../../contracts/characters'
import type { AccountEntry, AccountSources } from '../../../contracts/economy'
import { activeLocale, t } from '../../../localization'
import { numberFormat, today } from '../earnings/earnings-ledger'
import { coinText, elapsedSeconds, summarizeOnlineDay } from '../earnings/ledger-report'
import { accountTotals } from '../economy/money'

export type Period = 'week' | 'month' | 'all'

const wholeCompact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 0 })

// 只在总览展示时取整，收支、净额和点卡都先按整币计算。
export function overviewCoins(amount: number | bigint): string {
    const coins = BigInt(amount)
    if (coins < 0n) return '−' + overviewCoins(-coins)
    if (activeLocale.value === 'en-US') return coins < 1000n ? coinText(coins) : wholeCompact.format(coins)
    if (coins < 10_000n) return coinText(coins)
    return numberFormat.format((coins + 5_000n) / 10_000n) + ' ' + t('fantasy.ledger.tenThousand')
}

export function trainingTotals(metrics: CharacterMetric[]) {
    let training: number | null = null
    let petTraining: number | null = null
    for (const { group, value } of metrics) {
        if (group === 'training') training = (training ?? 0) + value
        if (group === 'pet-training') petTraining = (petTraining ?? 0) + value
    }
    return { training, petTraining }
}

export function overviewRange(period: Period, to: string) {
    const monday = new Date(to + 'T00:00Z')
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
    const from =
        period === 'all'
            ? '0001-01-01'
            : period === 'month'
              ? to.slice(0, 7) + '-01'
              : monday.toISOString().slice(0, 10)
    return { from, to }
}

type Range = ReturnType<typeof overviewRange>
const values = () => ({ net: 0n, quick: 0n, seconds: 0 })
type Values = ReturnType<typeof values>

// 短周期逐日展示。长历史按自然月、年合并，保留没有流水的间隔。
function timeline(daily: Map<string, Values>, { from, to }: Range) {
    const start = from === '0001-01-01' ? [...daily.keys()].reduce((min, day) => (day < min ? day : min), to) : from
    const cursor = new Date(start + 'T00:00Z')
    const end = new Date(to + 'T00:00Z')
    const years = end.getUTCFullYear() - cursor.getUTCFullYear()
    const months = years * 12 + end.getUTCMonth() - cursor.getUTCMonth()
    const byDay = end.getTime() - cursor.getTime() <= 30 * 86400000
    const byMonth = !byDay && months < 24
    const step = Math.ceil((years + 1) / 24)
    const firstYear = cursor.getUTCFullYear()
    const index = (day: string) =>
        byDay ? day : byMonth ? day.slice(0, 7) : String(Math.floor((Number(day.slice(0, 4)) - firstYear) / step))
    const bins = new Map<string, Values & { day: string; label: string }>()
    while (cursor <= end) {
        const day = cursor.toISOString().slice(0, 10)
        const year = cursor.getUTCFullYear()
        const last = Math.min(year + step - 1, end.getUTCFullYear())
        const label = byDay
            ? day.slice(5).replace('-', '/')
            : byMonth
              ? day.slice(2, 7).replace('-', '/')
              : year === last
                ? String(year)
                : year + '–' + last
        bins.set(index(day), { ...values(), day: byDay ? day : byMonth ? day.slice(0, 7) : label, label })
        if (byDay) cursor.setUTCDate(cursor.getUTCDate() + 1)
        else if (byMonth) cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1)
        else cursor.setUTCFullYear(year + step, 0, 1)
    }
    for (const [day, row] of daily) {
        const target = bins.get(index(day))!
        target.net += row.net
        target.quick += row.quick
        target.seconds += row.seconds
    }
    return [...bins.values()]
}

export function overviewLedger({ entries, cards, links }: AccountSources, range: Range, now: number) {
    const { from, to } = range
    const days = new Map<string, Values>()
    function on(day: string) {
        let row = days.get(day)
        if (!row) {
            row = values()
            days.set(day, row)
        }
        return row
    }

    let income = 0n
    let expense = 0n
    for (const entry of entries) {
        if (entry.occurredOn < from || entry.occurredOn > to) continue
        const amount = BigInt(entry.amountCoins)
        if (entry.direction === 'income') income += amount
        else expense += amount
        const signed = entry.direction === 'income' ? amount : -amount
        const row = on(entry.occurredOn)
        row.net += signed
        if (entry.quick) row.quick += signed
    }

    const owners = new Map(links.map((link) => [link.roleId, link.characterId]))
    const online = new Set<string>()
    const durations = new Map<string, number>()
    let cost = 0n
    let billedSeconds = 0
    const seen = new Set<string>()
    for (const session of cards.sessions) {
        if (seen.has(session.id)) continue
        seen.add(session.id)
        const owner = owners.get(session.roleId)
        if (owner && session.seconds === null && session.startedAt !== null && session.startedAt <= now)
            online.add(owner)
        const length = elapsedSeconds(session, now)
        if (!length) continue
        const first = session.startedAt === null ? session.occurredOn : today(0, session.startedAt)
        const last = session.startedAt === null ? first : today(0, session.startedAt + (length - 1) * 1000)
        // 仅拆分实际跨越的日期，沿用台账的本地午夜和累计计费取整规则。
        for (
            let day = first < from ? from : first;
            day <= last && day <= to;
            day = today(1, Date.parse(day + 'T12:00:00'))
        ) {
            const part = summarizeOnlineDay([session], day, now)
            if (!part.seconds) continue
            on(day).seconds += part.seconds
            if (owner) durations.set(owner, (durations.get(owner) ?? 0) + part.seconds)
            if (!session.unbilled) billedSeconds += part.seconds
            cost += part.cost
        }
    }

    const totals = values()
    let playDays = 0
    for (const row of days.values()) {
        totals.net += row.net
        totals.quick += row.quick
        totals.seconds += row.seconds
        if (row.seconds) playDays++
    }
    return {
        income,
        expense,
        cost,
        billedSeconds,
        playDays,
        online,
        durations,
        trend: { days: timeline(days, range), totals, empty: !days.size },
    }
}

export function overviewAccounts(rows: AccountEntry[], { from, to }: Range) {
    // 自动记账是日常流水与计时的投影，总览已从源数据直接计入。
    const entries = rows.filter((row) => !row.voided && !row.source && row.day >= from && row.day <= to)
    return { ...accountTotals(entries), recent: entries.sort((a, b) => b.day.localeCompare(a.day)).slice(0, 6) }
}
export type OverviewLedger = ReturnType<typeof overviewLedger>
export type OverviewAccounts = ReturnType<typeof overviewAccounts>
export type OverviewTrendData = OverviewLedger['trend']
