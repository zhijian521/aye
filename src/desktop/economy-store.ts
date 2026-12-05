import { invoke } from '@tauri-apps/api/core'

import type { EconomyStore } from '../contracts/economy'

export const desktopEconomy: EconomyStore = {
  listAccount: (month) => invoke('list_account_entries', { month }),
  recordAccount: (entry) => invoke('record_account_entry', { entry }),
  listPrices: () => invoke('list_market_prices'),
  recordPrice: (point) => invoke('record_market_price', { point }),
  correctPrice: (previous, point) => invoke('correct_market_price', { previous, point }),
  removePrice: (id) => invoke('remove_market_price', { id }),
  listStock: () => invoke('list_stock_items'),
  changeStock: (change) => invoke('change_stock_item', { change }),
}
