import type { EarningsEntry, PointCardMonth, RoleLink } from './earnings'
import type { WarehouseItem } from './characters'

export interface AccountSources {
    entries: EarningsEntry[]
    cards: PointCardMonth
    links: RoleLink[]
}

export type Currency = 'coin' | 'cny'
export type AccountPeriod = 'month' | 'threeMonths' | 'all'

interface Fact {
    id: string
    day: string
    name: string
    category: string
}

export interface AccountEntry extends Fact {
    revision?: number
    voided?: boolean
    source?: 'ledger' | 'card'
    characterId?: string
    currency: Currency
    direction: 'income' | 'expense'
    amount: number
    fee: number
    channel: string
    note: string
    stock?: { id: string; quantity: number }
    warehouse?: WarehouseItem
}

export interface PricePoint extends Fact {
    currency: Currency
    amount: number
    server: string
    note: string
    time?: string
}

export type MarketItem = Pick<PricePoint, 'name' | 'category' | 'currency' | 'server'> & { iconId: string }

export interface StockItem {
    characterId?: string
    changes?: StockChange[]
    id: string
    name: string
    category: string
    quantity: number
}

export type StockChange = {
    previousOwner?: string
    day?: string
    characterId?: string
    id: string
    itemId: string
    name: string
    category: string
    delta: number
}

export interface EconomyStore {
    readonly spaceId?: string
    listAccount(month: string, period?: AccountPeriod): Promise<AccountEntry[]>
    listTrades(): Promise<AccountEntry[]>
    listSources(from: string, to: string): Promise<AccountSources>
    correctAccount(previous: AccountEntry, entry: AccountEntry): Promise<void>
    // 传原记录时只更正角色归属，不重复执行库存交易。
    recordAccount(entry: AccountEntry, previous?: AccountEntry): Promise<void>
    listPrices(): Promise<PricePoint[]>
    listMarketItems(): Promise<MarketItem[]>
    saveMarketItem(item: MarketItem, previous?: MarketItem, remove?: boolean): Promise<void>
    recordPrice(point: PricePoint, item?: MarketItem, fixed?: { id: string; previous?: number }): Promise<void>
    correctPrice(previous: PricePoint, point: PricePoint): Promise<void>
    removePrice(id: string, previous?: PricePoint): Promise<void>
    listStock(): Promise<StockItem[]>
    changeStock(change: StockChange): Promise<void>
}
