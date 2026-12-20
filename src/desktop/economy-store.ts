import { invoke } from '@tauri-apps/api/core'

import type { EconomyStore } from '../contracts/economy'

export const desktopEconomy: EconomyStore = {
  listAccount: (month) => invoke('list_account_entries', { month }),
  recordAccount: (entry) => invoke('record_account_entry', { entry }),
  listPrices: () => invoke('list_market_prices'),
  listMarketItems: () => invoke('list_market_items'),
  saveMarketItem: (item, previous, remove = false) => invoke('save_market_item', { item, previous, remove }),
  recordPrice: (point, item, fixed) => invoke('record_market_price', { point, item, fixed }),
  correctPrice: (previous, point) => invoke('correct_market_price', { previous, point }),
  removePrice: (id, previous) => invoke('remove_market_price', { id, previous }),
  listStock: () => invoke('list_stock_items'),
  changeStock: (change) => invoke('change_stock_item', { change }),
}
