import type { AccountEntry, AccountPeriod, AccountSources, EconomyStore } from '../../../contracts/economy'
import { t } from '../../../localization'
import { allocateQuickCoins } from '../earnings/earnings-ledger'
import { summarizeOnlineDay } from '../earnings/ledger-report'
import { preference } from '../preferences'

export function accountRange(month: string, period: AccountPeriod) {
    if (period === 'all') return { from: '0001-01-01', to: '9999-12-31' }
    const date = new Date(month + '-01T00:00:00Z')
    date.setUTCMonth(date.getUTCMonth() + 1, 0)
    const to = date.toISOString().slice(0, 10)
    date.setUTCMonth(date.getUTCMonth() - (period === 'threeMonths' ? 2 : 0), 1)
    return { from: date.getUTCFullYear() < 1 ? '0001-01-01' : date.toISOString().slice(0, 10), to }
}

function localDay(date: Date) {
    return [
        String(date.getFullYear()).padStart(4, '0'),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
    ].join('-')
}

// 按原始来源投影，脱离手工表。跨月时段按本地午夜切片，点卡只计已结算段。
export function automaticRows({ entries, cards, links }: AccountSources, from: string, to: string, bill: boolean) {
    const owners = new Map(links.map((link) => [link.roleId, link.characterId]))
    const roles = new Map(cards.roles.map((role) => [role.id, role.name]))
    const groups = new Map<string, { day: string; role: string; source: 'ledger' | 'card'; net: bigint }>()
    function add(day: string, role: string, source: 'ledger' | 'card', amount: bigint) {
        if (day < from || day > to || !amount) return
        const key = [source, day, role].join(':')
        const group = groups.get(key) ?? { day, role, source, net: 0n }
        group.net += amount
        groups.set(key, group)
    }
    for (const entry of entries) {
        const shares = allocateQuickCoins(entry)
        if (!shares.length) shares.push({ id: '', amountCoins: entry.amountCoins })
        for (const share of shares)
            add(
                entry.occurredOn,
                share.id,
                'ledger',
                BigInt(share.amountCoins) * (entry.direction === 'expense' ? -1n : 1n),
            )
    }
    if (bill)
        for (const s of cards.sessions) {
            if (s.seconds === null || !s.costCoins || s.unbilled) continue
            if (s.startedAt === null) {
                add(s.occurredOn, s.roleId, 'card', -BigInt(s.costCoins))
                continue
            }
            const date = new Date(Math.max(s.startedAt, Date.parse(from + 'T00:00:00')))
            date.setHours(0, 0, 0, 0)
            const end = s.startedAt + s.seconds * 1000
            if (!Number.isFinite(date.getTime()) || end > 253402300800000) throw new Error('invalid-session')
            for (
                ;
                date.getTime() < end && date.getFullYear() <= 9999 && localDay(date) <= to;
                date.setDate(date.getDate() + 1)
            ) {
                const day = localDay(date)
                if (day >= from) add(day, s.roleId, 'card', -summarizeOnlineDay([s], day, end).cost)
            }
        }
    const result: AccountEntry[] = []
    for (const [key, { day, role, source, net }] of groups) {
        const characterId = owners.get(role)
        let remainder = net < 0n ? -net : net
        let index = 0
        while (remainder) {
            const amount = remainder > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(remainder)
            result.push({
                id: key + ':' + index++,
                day,
                source,
                characterId,
                currency: 'coin',
                amount,
                fee: 0,
                direction: net < 0n ? 'expense' : 'income',
                name: t(source === 'card' ? 'fantasy.biz.billed' : 'fantasy.biz.game'),
                category: source === 'card' ? '点卡购买' : '游戏产出',
                channel: t('nav.earnings'),
                note: !characterId && role ? (roles.get(role) ?? '') : '',
            })
            remainder -= BigInt(amount)
        }
    }
    return result
}

export async function readAccounts(store: EconomyStore, month: string, period: AccountPeriod = 'month') {
    if (!preference('automatic')) return store.listAccount(month, period)
    const { from, to } = accountRange(month, period)
    const [manual, sources] = await Promise.all([store.listAccount(month, period), store.listSources(from, to)])
    return [...manual, ...automaticRows(sources, from, to, preference('bill'))].sort((a, b) =>
        b.day.localeCompare(a.day),
    )
}
