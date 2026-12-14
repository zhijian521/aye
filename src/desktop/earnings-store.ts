import { invoke } from '@tauri-apps/api/core'

import type { EarningsStore } from '../contracts/earnings'

export const desktopEarningsStore: EarningsStore = {
  listMonth(month) {
    return invoke('list_earnings_month', { month })
  },
  listQuickEntriesForDay(day) {
    return invoke('list_quick_entries_for_day', { day })
  },
  saveEntry(entry, preset) {
    return invoke('save_earnings_entry', { entry, preset })
  },
  correctEntry(replacement) {
    return invoke('correct_earnings_entry', { replacement })
  },
  listQuickItems() {
    return invoke('list_quick_items')
  },
  saveQuickItem(item) {
    return invoke('save_quick_item', { item })
  },
  listPointCards(month, includeUsage) {
    return invoke('list_point_cards', { month, includeUsage })
  },
  changePointCards(change) {
    return invoke('change_point_cards', { change })
  },
  exportBackup() {
    return invoke('export_earnings_backup')
  },
  restoreBackup(backup) {
    return invoke('restore_earnings_backup', { backup })
  },
}
