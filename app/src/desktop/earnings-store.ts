import type { FantasyRequest } from './fantasy-space'

import type { EarningsStore } from '../contracts/earnings'

export function desktopEarningsStore(invoke: FantasyRequest, spaceId?: string): EarningsStore {
    return {
        spaceId,
        listMonth(month) {
            return invoke('list_earnings_month', { month })
        },
        listQuickEntriesForDay(day, includeManual) {
            return invoke('list_quick_entries_for_day', { day, includeManual })
        },
        saveEntry(entry, preset, expected) {
            return invoke('save_earnings_entry', { entry, preset, expected })
        },
        removeEntry(entry) {
            return invoke('remove_earnings_entry', { entry })
        },
        correctEntry(replacement) {
            return invoke('correct_earnings_entry', { replacement })
        },
        listQuickItems() {
            return invoke('list_quick_items')
        },
        saveQuickItem(item, expected) {
            return invoke('save_quick_item', { item, expected })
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
}
