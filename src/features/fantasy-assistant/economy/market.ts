import type { Currency, MarketItem, PricePoint } from '../../../contracts/economy'
import { activeLocale, t } from '../../../localization'
import { compactCoins, numberFormat } from '../earnings/earnings-ledger'
import { formatMoney } from './money'

export interface MarketSeries {
    key: string
    item: MarketItem
    registered: boolean
    history: PricePoint[]
    latest?: PricePoint
    previous?: PricePoint
    trend: 'up' | 'down' | 'even' | 'first'
}

type Identity = Omit<MarketItem, 'iconId'>
export const marketKey = (item: Identity) => JSON.stringify([item.name, item.category, item.server, item.currency])

export function marketGroups(items: MarketItem[], points: PricePoint[]) {
    const groups = new Map<string, MarketSeries>()
    function register(item: MarketItem, registered: boolean) {
        const key = marketKey(item)
        const row: MarketSeries = { key, item, registered, history: [], trend: 'first' }
        groups.set(key, row)
        return row
    }
    for (const item of items) register(item, true)
    // 旧报价不重复迁移。SQLite 以报价日期、写入顺序倒排，同一天优先最后一次录入。
    for (const point of points) {
        const { name, category, server, currency } = point
        const row = groups.get(marketKey(point)) ?? register({ name, category, server, currency, iconId: '' }, false)
        row.history.push(point)
    }
    for (const row of groups.values()) {
        const [last, prev] = row.history
        row.latest = last
        row.previous = row.history.find((p) => p.day !== last.day) ?? prev
        if (row.previous) {
            const delta = last.amount - row.previous.amount
            row.trend = delta > 0 ? 'up' : delta < 0 ? 'down' : 'even'
        }
    }
    return groups
}

export function marketAmount(amount: number, currency: Currency, compact = false) {
    if (currency === 'cny') return formatMoney(amount, currency)
    if (activeLocale.value === 'en-US') return numberFormat.format(amount) + ' coins'
    return compact ? compactCoins(amount) : formatMoney(amount, currency)
}

export function priceChange(row: MarketSeries) {
    if (!row.latest) return t('fantasy.market.unpriced')
    if (!row.previous) return t('fantasy.market.first')
    if (row.trend === 'even') return t('fantasy.market.even')
    const rate = (Math.abs(row.latest.amount - row.previous.amount) * 100) / row.previous.amount
    const rateText = rate < 0.05 ? '<0.1' : rate.toFixed(1).replace(/\.0$/, '')
    return (row.trend === 'up' ? '▲ ' : '▼ ') + rateText + '%'
}

export function currencyOptions() {
    return [
        { value: 'coin', label: t('fantasy.market.coin') },
        { value: 'cny', label: t('fantasy.market.cny') },
    ]
}

export function marketLabel(item: MarketItem) {
    return [item.server, item.category, t(`fantasy.market.${item.currency}`)].join(' · ')
}

export function pastDays(history: PricePoint[], since: string) {
    const days = new Map<string, PricePoint>()
    for (const row of history) {
        if (row.day < since) break
        if (!days.has(row.day)) days.set(row.day, row)
    }
    return [...days.values()].reverse()
}

const preferencesKey = 'aye.fantasy.marketView'
interface Preferences {
    servers: string[]
    pinned: string[]
    order: string[]
    view: string
    server: string
    currency: string
}

export function readMarketView(): Preferences {
    const defaults = { servers: [], pinned: [], order: [], view: 'cards', server: '', currency: 'coin' }
    try {
        const view = JSON.parse(localStorage.getItem(preferencesKey) ?? 'null')
        const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])
        return {
            servers: [
                ...new Set(
                    strings(view?.servers)
                        .map((s) => s.trim())
                        .filter((s) => s && s.length <= 60 && !s.includes('\0')),
                ),
            ],
            pinned: strings(view?.pinned),
            order: strings(view?.order),
            view: view?.view === 'list' ? 'list' : 'cards',
            server: typeof view?.server === 'string' ? view.server : '',
            currency: view?.currency === 'cny' ? 'cny' : 'coin',
        }
    } catch {
        return defaults
    }
}

export function saveMarketView(view: Preferences) {
    try {
        localStorage.setItem(preferencesKey, JSON.stringify(view))
        return true
    } catch {
        return false
    }
}
