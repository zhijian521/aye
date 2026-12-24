import type { EarningsEntry } from '../../../contracts/earnings'
import { t } from '../../../localization'

export const MAX_EARNINGS_NOTE_LENGTH = 500
const MAX_EARNINGS_NAME_LENGTH = 60
export const MAX_POINT_CARD_MINUTES = 1440
export const POINTS_PER_HOUR = 6
export const numberFormat = new Intl.NumberFormat('zh-CN')

// 编辑时按万输入，按十进制拆分，避免浮点乘法改变实际币数。
export function parseCoinUnits(text: string): number | undefined {
    const match = /^(\d*)(?:\.(\d{0,4}))?$/.exec(text.trim())
    if (!match) return
    return positiveInteger(match[1] + (match[2] ?? '').padEnd(4, '0'))
}

export function coinUnits(coins: number): string {
    const digits = String(coins).padStart(5, '0')
    const fraction = digits.slice(-4).replace(/0+$/, '')
    return digits.slice(0, -4) + (fraction ? '.' + fraction : '')
}

export function compactCoins(amount: number | bigint): string {
    const coins = BigInt(amount)
    if (coins < 0n) return `−${compactCoins(-coins)}`
    if (coins < 10_000n) return `${numberFormat.format(coins)} 币`
    const fraction = (coins % 10_000n).toString().padStart(4, '0').replace(/0+$/, '')
    return `${numberFormat.format(coins / 10_000n)}${fraction ? `.${fraction}` : ''} 万`
}

export function today(offset = 0, at = Date.now()) {
    const date = new Date(at)
    date.setDate(date.getDate() + offset)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function positiveInteger(text: string) {
    const value = Number(text)
    return /^[0-9]+$/.test(text.trim()) && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

export function validName(name: string) {
    return (
        name.trim() === name && name.length > 0 && [...name].length <= MAX_EARNINGS_NAME_LENGTH && !name.includes('\0')
    )
}

export function estimateCardCost(seconds: number, unitCoins: number) {
    const total = (BigInt(seconds) * BigInt(unitCoins) * BigInt(POINTS_PER_HOUR) + 1800n) / 3600n
    return total <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(total) : undefined
}

export function ledgerErrorMessage(error: unknown) {
    if (error === 'link-conflict' || error === 'profile-unavailable') return t('fantasy.link.conflict')
    if (error === 'invalid-backup') return t('fantasy.ledger.invalidBackup')
    if (error === 'backup-too-large') return t('fantasy.ledger.backupSize')
    if (error === 'unsupported-schema') return t('fantasy.ledger.schema')
    if (error === 'price-conflict') return t('fantasy.ledger.priceConflict')
    if (error === 'entry-conflict') return t('fantasy.ledger.entryConflict')
    if (error === 'name-taken') return t('fantasy.ledger.nameTaken')
    if (error === 'role-active') return t('fantasy.ledger.alreadyRunning')
    if (error === 'clock-error') return t('fantasy.ledger.clockError')
    if (error === 'invalid-input') return t('fantasy.ledger.invalidInput')
    return ''
}

interface EarningsEntryDraft {
    id: string
    occurredOn: string
    direction: string
    amountCoinsText: string
    note?: string
}

type EarningsEntryResult =
    | { entry: EarningsEntry }
    | {
          error: 'invalid-id' | 'invalid-day' | 'invalid-direction' | 'invalid-amount' | 'invalid-note'
      }

interface EarningsSummary {
    readonly count: number
    readonly incomeCoins: bigint
    readonly expenseCoins: bigint
    readonly netCoins: bigint
}

export function isCalendarDay(day: string) {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) || day.startsWith('0000-')) return false

    // 用 UTC 核对日历有效性，保留输入的账目日期，不把它转换为时间戳。
    const date = new Date(`${day}T00:00:00Z`)
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
}

export function createEarningsEntry(draft: EarningsEntryDraft): EarningsEntryResult {
    const { id, occurredOn, direction, note } = draft
    if (!id || id.length > 64 || /[^A-Za-z0-9_-]/.test(id)) return { error: 'invalid-id' }
    if (!isCalendarDay(occurredOn)) return { error: 'invalid-day' }
    if (direction !== 'income' && direction !== 'expense') return { error: 'invalid-direction' }

    const amountCoins = positiveInteger(draft.amountCoinsText)
    if (amountCoins === undefined) return { error: 'invalid-amount' }

    const cleanNote = note?.trim() ?? ''
    if (cleanNote.includes('\0') || [...cleanNote].length > MAX_EARNINGS_NOTE_LENGTH) return { error: 'invalid-note' }
    return { entry: { id, occurredOn, direction, amountCoins, note: cleanNote } }
}

export function isEarningsMonth(month: string) {
    return month.length === 7 && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) && !month.startsWith('0000-')
}

export function summarizeEarningsMonth(entries: readonly EarningsEntry[], month: string): EarningsSummary {
    if (!isEarningsMonth(month)) {
        throw new RangeError('Expected a calendar month in YYYY-MM format')
    }

    let count = 0
    let incomeCoins = 0n
    let expenseCoins = 0n
    for (const entry of entries) {
        if (!entry.occurredOn.startsWith(month)) continue
        const amount = BigInt(entry.amountCoins)
        if (entry.direction === 'income') incomeCoins += amount
        if (entry.direction === 'expense') expenseCoins += amount
        count += 1
    }

    return { count, incomeCoins, expenseCoins, netCoins: incomeCoins - expenseCoins }
}

export const MAX_SPLIT_ROLES = 20

export function allocateQuickCoins(entry: Pick<EarningsEntry, 'amountCoins' | 'quick'>) {
    const ids = entry.quick?.splitRoleIds ?? (entry.quick?.roleId ? [entry.quick.roleId] : [])
    const total = BigInt(entry.amountCoins)
    const count = BigInt(ids.length || 1)
    const base = total / count
    const remainder = Number(total % count)
    return ids.map((id, index) => ({ id, amountCoins: Number(base) + (index < remainder ? 1 : 0) }))
}
