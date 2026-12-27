import { invoke } from '@tauri-apps/api/core'

import type { CharacterStore } from '../contracts/characters'

export const desktopCharacterStore: CharacterStore = {
    list: () => invoke('list_characters'),
    history: (id) => invoke('list_character_history', { id }),
    save: (draft, expectedRevision, transfers) => invoke('save_character', { draft, expectedRevision, transfers }),
    listWarehouse: () => invoke('list_warehouse_assets'),
    changeWarehouse: (items, remove) => invoke('change_warehouse_assets', { items, remove }),
    remove: (id, expectedRevision) => invoke('remove_character', { id, expectedRevision }),
}
