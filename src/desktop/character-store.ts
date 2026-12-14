import { invoke } from '@tauri-apps/api/core'

import type { CharacterStore } from '../contracts/characters'

export const desktopCharacterStore: CharacterStore = {
  list: () => invoke('list_characters'),
  history: (id) => invoke('list_character_history', { id }),
  save: (draft, expectedRevision) => invoke('save_character', { draft, expectedRevision }),
  removeArchived: (id, expectedRevision) => invoke('remove_archived_character', { id, expectedRevision }),
}
