import type { AccountEntry, Currency } from '../../../contracts/economy'
import { t } from '../../../localization'
import { numberFormat } from '../earnings/earnings-ledger'

export function parseMoney(text: string, currency: Currency) {
    const input = text.trim()
    const pattern = currency === 'cny' ? /^(\d{1,16})(?:\.(\d{1,2}))?$/ : /^(\d{1,16})$/
    const match = pattern.exec(input)
    if (!match) return undefined
    const whole = BigInt(match[1])
    const value = currency === 'cny' ? whole * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : whole
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined
}

export function formatMoney(amount: number | bigint, currency: Currency) {
    const value = BigInt(amount)
    if (currency === 'coin') return t('fantasy.accounts.coinAmount', { n: numberFormat.format(value) })
    const absolute = value < 0n ? -value : value
    return `${value < 0n ? '−' : ''}¥${numberFormat.format(absolute / 100n)}.${String(absolute % 100n).padStart(2, '0')}`
}

export function accountTotals(rows: readonly AccountEntry[]) {
    const totals = { coin: { income: 0n, expense: 0n, fee: 0n }, cny: { income: 0n, expense: 0n, fee: 0n } }
    for (const row of rows) {
        totals[row.currency].fee += BigInt(row.fee)
        totals[row.currency][row.direction] += BigInt(row.amount) - BigInt(row.fee)
    }
    return totals
}

// 旧助手的普通寄售快照（2026-11-16），不代表当前结算规则。
export function estimateLegacyConsignment(gross: number, type: 'coin' | 'item') {
    if (!Number.isSafeInteger(gross) || gross < 1) return undefined
    const rounded = (BigInt(gross) + 19n) / 20n
    return Number(type === 'item' && rounded > 100_000n ? 100_000n : rounded)
}

export function yuanInput(cents: number) {
    const amount = BigInt(cents)
    return `${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`
}
