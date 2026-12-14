import type { CharacterDraft } from '../../../contracts/characters'

type Identity = Pick<CharacterDraft, 'id' | 'name' | 'server'>

export function profileLabel(profile: Identity, profiles: readonly Identity[]) {
  const duplicate = profiles.some(p => p.id !== profile.id && p.name === profile.name && p.server === profile.server)
  const suffix = duplicate ? profile.id : ''
  return [profile.name, profile.server, suffix].filter(Boolean).join(' · ')
}

const selectionKey = 'aye.fantasy.selectedCharacter'

export function lastCharacter() {
  try { return localStorage.getItem(selectionKey) } catch { return null }
}

export function rememberCharacter(id: string) {
  try {
    if (id) localStorage.setItem(selectionKey, id)
    else localStorage.removeItem(selectionKey)
  } catch { /* 存储不可用时仍可在本页切换。 */ }
}
