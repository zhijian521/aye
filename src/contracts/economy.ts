export type Currency = 'coin' | 'cny'

interface Fact {
  id: string
  day: string
  name: string
  category: string
}

export interface AccountEntry extends Fact {
  currency: Currency
  direction: 'income' | 'expense'
  amount: number
  fee: number
  channel: string
  note: string
  stock?: { id: string; quantity: number }
}

export interface PricePoint extends Fact {
  currency: Currency
  amount: number
  server: string
  note: string
}

export interface StockItem {
  id: string
  name: string
  category: string
  quantity: number
}

export type StockChange = { id: string; itemId: string; name: string; category: string; delta: number }

export interface EconomyStore {
  listAccount(month: string): Promise<AccountEntry[]>
  recordAccount(entry: AccountEntry): Promise<void>
  listPrices(): Promise<PricePoint[]>
  recordPrice(point: PricePoint): Promise<void>
  correctPrice(previous: PricePoint, point: PricePoint): Promise<void>
  removePrice(id: string): Promise<void>
  listStock(): Promise<StockItem[]>
  changeStock(change: StockChange): Promise<void>
}
