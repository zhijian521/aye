import type { AccountEntry, AccountPeriod, Currency } from '../../../contracts/economy'
import { t } from '../../../localization'
import { compactCoins, today } from '../earnings/earnings-ledger'
import { accountTotals, formatMoney } from './money'

export type BookPeriod = 'week' | 'month' | 'all'
export type BookRanges = Record<Currency, BookPeriod>
export type HistoryPeriod = AccountPeriod | 'week'
export type HistoryFilter = { currency: Currency; channel?: string; category?: string; date?: string }

function bookStart(period: BookPeriod, day: string) {
    if (period === 'all') return ''
    return period === 'month' ? day.slice(0, 7) + '-01' : today(-6, Date.parse(day + 'T12:00:00'))
}

// 两本账共用一次查询。月初的近七天可能落在上一年。
export function bookQuery(ranges: BookRanges, day: string): AccountPeriod {
    if (ranges.coin === 'all' || ranges.cny === 'all') return 'all'
    if ((ranges.coin === 'week' || ranges.cny === 'week') && day.slice(-2) < '07') return 'threeMonths'
    return 'month'
}

export function bookEntries(entries: AccountEntry[], ranges: BookRanges, day: string) {
    const starts = { cny: bookStart(ranges.cny, day), coin: bookStart(ranges.coin, day) }
    return entries.filter((row) => !row.voided && row.day >= starts[row.currency] && row.day <= day)
}

export function channelTotals(entries: AccountEntry[], currency?: Currency) {
    const groups = new Map<string, AccountEntry[]>()
    for (const row of entries) {
        if (currency && row.currency !== currency) continue
        const group = groups.get(row.channel) ?? []
        group.push(row)
        groups.set(row.channel, group)
    }
    return Array.from(groups, ([channel, rows]) => ({ channel, totals: accountTotals(rows), count: rows.length }))
}

export function entryCount(n: number) {
    return n === 1 ? t('fantasy.accounts.singleEntry') : t('fantasy.ledger.entries', { n })
}

// 仅压缩面板读数。明细、提示和记账仍使用整币与分。
export function bookMoney(amount: number | bigint, currency: Currency): string {
    return currency === 'cny' ? formatMoney(amount, currency) : compactCoins(amount, 'account')
}
