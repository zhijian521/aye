import type { FantasyRequest } from './fantasy-space'

import type { CharacterStore } from '../contracts/characters'

export function desktopCharacterStore(invoke: FantasyRequest, spaceId?: string): CharacterStore {
    return {
        spaceId,
        list: () => invoke('list_characters'),
        saveOrder: spaceId && spaceId !== 'guest' ? (ids) => invoke('save_character_order', { ids }) : undefined,
        history: (id) => invoke('list_character_history', { id }),
        save: (draft, expectedRevision, transfers) => invoke('save_character', { draft, expectedRevision, transfers }),
        listWarehouse: () => invoke('list_warehouse_assets'),
        changeWarehouse: (items, remove) => invoke('change_warehouse_assets', { items, remove }),
        remove: (id, expectedRevision) => invoke('remove_character', { id, expectedRevision }),
    }
}
