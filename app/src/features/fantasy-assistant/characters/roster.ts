import { spaceKey } from '../preferences'
import type { CharacterDraft, CharacterProfile } from '../../../contracts/characters'

type Identity = Pick<CharacterDraft, 'id' | 'name' | 'server'>

export function profileLabel(profile: Identity, profiles: readonly Identity[]) {
    const duplicate = profiles.some(
        (p) => p.id !== profile.id && p.name === profile.name && p.server === profile.server,
    )
    const suffix = duplicate ? profile.id : ''
    return [profile.name, profile.server, suffix].filter(Boolean).join(' · ')
}

const selectionKey = 'aye.fantasy.selectedCharacter'
const orderKey = 'aye.fantasy.characterOrder'

// 排序缓存按空间隔离，账号通过 SQLite 队列同步。新建或导入的角色仍排在前面，不写入档案版本和成长记录。
export function orderedProfiles(profiles: CharacterProfile[], spaceId?: string) {
    return orderedByCharacter(profiles, (p) => p.draft.id, spaceId)
}

export function orderedByCharacter<T>(profiles: T[], idOf: (profile: T) => string, spaceId?: string) {
    try {
        const order: unknown = JSON.parse(localStorage.getItem(spaceKey(orderKey, spaceId)) ?? 'null')
        if (!Array.isArray(order)) return profiles
        const positions = new Map<string, number>()
        for (const id of order) {
            if (typeof id === 'string' && !positions.has(id)) positions.set(id, positions.size)
        }
        return profiles.slice().sort((a, b) => (positions.get(idOf(a)) ?? -1) - (positions.get(idOf(b)) ?? -1))
    } catch {
        return profiles
    }
}

export function rememberOrder(profiles: CharacterProfile[], spaceId?: string) {
    return cacheOrder(
        profiles.map((p) => p.draft.id),
        spaceId,
    )
}
export function cacheOrder(ids: string[], spaceId?: string) {
    try {
        localStorage.setItem(spaceKey(orderKey, spaceId), JSON.stringify(ids))
        return true
    } catch {
        return false
    }
}

export function lastCharacter(spaceId?: string) {
    try {
        return localStorage.getItem(spaceKey(selectionKey, spaceId))
    } catch {
        return null
    }
}

export function rememberCharacter(id: string, spaceId?: string) {
    try {
        if (id) localStorage.setItem(spaceKey(selectionKey, spaceId), id)
        else localStorage.removeItem(spaceKey(selectionKey, spaceId))
    } catch {
        /* 存储不可用时仍可在本页切换。 */
    }
}
