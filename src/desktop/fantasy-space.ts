import type { LocalCopy, LocalCopyPreview } from '../contracts/assistant-backup'
import { invoke } from '@tauri-apps/api/core'
import { desktopCharacterStore } from './character-store'
import { desktopGoalStore } from './goal-store'
import { desktopEarningsStore } from './earnings-store'
import { desktopEconomy } from './economy-store'
import { desktopAssistantBackup } from './assistant-backup'

type Space = { id: string; lease: string; owner: string | null }
export type FantasyRequest = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

// 适配器随空间创建。旧页面的延迟提交和重试不能借用新页面的租约。
export function fantasyStores(space: Space | undefined, isCurrent: () => boolean, onWrite?: () => void) {
    const assertCurrent = () => {
        if (!isCurrent()) throw new Error('fantasy-space-changed')
    }
    const request: FantasyRequest = async <T>(command: string, args?: Record<string, unknown>) => {
        assertCurrent()
        const result = await invoke<T>(command, space ? { ...args, lease: space.lease } : args)
        assertCurrent()
        if (!/^(list_|export_|get_|read_)/.test(command)) onWrite?.()
        return result
    }
    return {
        characters: desktopCharacterStore(request, space?.id),
        economy: desktopEconomy(request, space?.id),
        goals: desktopGoalStore(request, space?.id),
        ledger: desktopEarningsStore(request, space?.id),
        backup: desktopAssistantBackup(request, space?.id),
    }
}
export function localFantasyCopy(space: Space, identity: { username: string; id: string }, origin: string): LocalCopy {
    return {
        username: identity.username,
        spaceId: space.id,
        request: (expected) =>
            invoke<LocalCopyPreview | null>('copy_fantasy_local', {
                lease: space.lease,
                origin,
                user: identity.id,
                expected,
            }),
    }
}
export function stepFantasySync(space: Space, reply: unknown) {
    if (!space.owner) throw new Error('fantasy-space-changed')
    const [origin, user] = JSON.parse(space.owner) as [string, string]
    return invoke<{
        since?: number
        status?: 'done' | 'reset'
        updated?: string[]
        send?: Record<string, unknown>
        pull?: Record<string, unknown>
    }>('fantasy_sync', { lease: space.lease, origin, user, reply })
}
