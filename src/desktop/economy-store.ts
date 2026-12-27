import type { FantasyRequest } from './fantasy-space'

import type { EconomyStore } from '../contracts/economy'

export function desktopEconomy(invoke: FantasyRequest, spaceId?: string): EconomyStore {
    return {
        spaceId,
        listAccount: (month, period) => invoke('list_account_entries', { month, period }),
        listTrades: () => invoke('list_account_entries', { month: '', stockHistory: true }),
        listSources: (from, to) => invoke('list_account_sources', { from, to }),
        correctAccount: (previous, entry) => invoke('correct_account_entry', { previous, entry }),
        recordAccount: (entry, previous) => invoke('record_account_entry', { entry, previous }),
        listPrices: () => invoke('list_market_prices'),
        listMarketItems: () => invoke('list_market_items'),
        saveMarketItem: (item, previous, remove = false) => invoke('save_market_item', { item, previous, remove }),
        recordPrice: (point, item, fixed) => invoke('record_market_price', { point, item, fixed }),
        correctPrice: (previous, point) => invoke('correct_market_price', { previous, point }),
        removePrice: (id, previous) => invoke('remove_market_price', { id, previous }),
        listStock: () => invoke('list_stock_items'),
        changeStock: (change) => invoke('change_stock_item', { change }),
    }
}
