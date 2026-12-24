import type { EarningsEntry, PointCardSession } from '../../../contracts/earnings'
import { activeLocale, t } from '../../../localization'
import { allocateQuickCoins, compactCoins, numberFormat, today } from './earnings-ledger'

export function coinText(amount: number | bigint) {
    return t('fantasy.ledger.coins', { n: numberFormat.format(amount) })
}

// 仅用于速记和报表展示。流水明细保留原值，更正按万精确回填。
export function ledgerCoins(amount: number | bigint): string {
    const coins = BigInt(amount)
    if (coins < 0n) return '−' + ledgerCoins(-coins)
    if (activeLocale.value === 'en-US') {
        if (coins < 1000n) return coinText(coins)
        return englishCoins.format(coins)
    }
    if (coins < 100_000_000n) return compactCoins(coins)
    const rounded = (coins + 500_000n) / 1_000_000n
    const fraction = String(rounded % 100n)
        .padStart(2, '0')
        .replace(/0+$/, '')
    return numberFormat.format(rounded / 100n) + (fraction ? '.' + fraction : '') + ' 亿'
}
const englishCoins = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })

export function clockLabel(seconds: number, showSeconds = false) {
    const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60]
    if (showSeconds) parts.push(seconds % 60)
    return parts.map((n) => String(n).padStart(2, '0')).join(':')
}

export function recordedTime(entry: EarningsEntry) {
    if (!entry.recordedAt || today(0, entry.recordedAt) !== entry.occurredOn) return ''
    const date = new Date(entry.recordedAt)
    return clockLabel(date.getHours() * 3600 + date.getMinutes() * 60)
}

export function elapsedSeconds(session: PointCardSession, now: number) {
    if (session.seconds !== null) return session.seconds
    const end = session.automatic && session.lastSeen ? session.lastSeen : now
    return Math.max(0, Math.floor((end - (session.startedAt ?? end)) / 1000))
}

export function summarizeOnlineDay(sessions: readonly PointCardSession[], day: string, now: number) {
    const start = new Date(day + 'T00:00:00')
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    let seconds = 0
    let cost = 0n
    for (const session of sessions) {
        const total = elapsedSeconds(session, now)
        const from = session.startedAt
        if (from === null && session.occurredOn !== day) continue
        const until = (date: Date) => Math.min(total, Math.max(0, Math.ceil((date.getTime() - (from ?? 0)) / 1000)))
        const before = from === null ? 0 : until(start)
        const after = from === null ? total : until(end)
        if (after <= before) continue
        seconds += after - before
        if (session.unbilled) continue
        // 对累计金额取差，避免跨日切片重复四舍五入。
        const fee = (n: number) =>
            n === total && session.costCoins !== null
                ? BigInt(session.costCoins)
                : (BigInt(n) * BigInt(session.unitCoins) + 300n) / 600n
        cost += fee(after) - fee(before)
    }
    return { seconds, cost }
}

export function harvestRows(entries: readonly EarningsEntry[], role: string) {
    return entries
        .filter((entry) => entry.direction === 'income')
        .flatMap((entry) => {
            const shares = allocateQuickCoins(entry)
            const share = shares.find((row) => row.id === role)
            if (role && !(role === ':unassigned' && !shares.length) && !share) return []
            const quick = entry.quick
            const name = quick?.name || entry.note
            // 多人分账只分币，物品仍是同一批。单角色筛选显示参与获得的件数。
            const quantity = quick && quick.name !== '金币' ? BigInt(quick.quantity) : 0n
            return [{ entry, name, quantity, amount: BigInt(share?.amountCoins ?? entry.amountCoins) }]
        })
}

export type HarvestRow = ReturnType<typeof harvestRows>[number]

export function reportSeries(days: string[], rows: HarvestRow[], sessions: readonly PointCardSession[], now: number) {
    const series = days.map((day) => ({ day, amount: 0n, quantity: 0n, ...summarizeOnlineDay(sessions, day, now) }))
    const lookup = new Map(series.map((item) => [item.day, item]))
    for (const row of rows) {
        const item = lookup.get(row.entry.occurredOn)
        if (item) {
            item.amount += row.amount
            item.quantity += row.quantity
        }
    }
    return series
}

export function rankHarvest(rows: HarvestRow[], sort: string) {
    const items = new Map<string, { name: string; amount: bigint; quantity: bigint }>()
    for (const row of rows) {
        if (!row.quantity) continue
        const item = items.get(row.name) ?? { name: row.name, amount: 0n, quantity: 0n }
        item.quantity += row.quantity
        item.amount += row.amount
        items.set(row.name, item)
    }
    const key = sort === 'quantity' ? 'quantity' : 'amount'
    return [...items.values()].sort((a, b) => Number(b[key] - a[key]))
}

export function receiptGroups(rows: HarvestRow[], by: 'receipt' | 'item' = 'receipt') {
    const groups = new Map<string, HarvestRow[]>()
    for (const row of rows) {
        const q = row.entry.quick
        // 台账按名称汇总各次成交，手工收入与同名物品分开。今日记录仍按成交快照合并。
        const key =
            by === 'item'
                ? JSON.stringify([Boolean(q), row.name])
                : q
                  ? JSON.stringify([q.name, q.unitCoins, q.roleId, q.splitRoleIds])
                  : row.entry.id
        const group = groups.get(key) ?? []
        group.push(row)
        groups.set(key, group)
    }
    return [...groups.values()].map((parts) => ({
        ...parts[0],
        parts,
        amount: parts.reduce((sum, p) => sum + p.amount, 0n),
        quantity: parts.reduce((sum, p) => sum + p.quantity, 0n),
    }))
}
