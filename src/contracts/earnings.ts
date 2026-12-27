export interface QuickEntry {
    readonly name: string
    readonly unitCoins: number
    readonly quantity: number
    readonly roleId?: string
    readonly splitRoleIds?: readonly string[]
}

export interface EarningsEntry {
    readonly id: string
    readonly occurredOn: string
    readonly direction: 'income' | 'expense'
    readonly amountCoins: number
    readonly note: string
    readonly quick?: QuickEntry
    readonly revision?: number
    readonly recordedAt?: number
}

export interface QuickItem {
    readonly id: string
    readonly name: string
    readonly unitCoins: number
}

export interface PointCardRole {
    readonly id: string
    readonly name: string
    readonly unavailable?: boolean
}

export interface LedgerProfile {
    roleId: string
    id: string
    name: string
    server: string
    revision: number
    hasGameId?: boolean
}

export interface RoleLink {
    roleId: string
    characterId: string
}

export interface PointCardSession {
    readonly id: string
    readonly roleId: string
    readonly occurredOn: string
    readonly startedAt: number | null
    readonly seconds: number | null
    readonly unitCoins: number
    readonly costCoins: number | null
    readonly automatic?: boolean
    readonly unbilled?: boolean
    readonly lastSeen?: number
}

export interface RemoteTimer {
    id: string
    roleId: string
    device: string
    startedAt: number
    occurredOn: string
    unitCoins: number
    unbilled: boolean
}
export interface PointCardMonth {
    readonly remoteTimers?: readonly RemoteTimer[]
    readonly automatic?: boolean
    readonly billingPaused?: boolean
    readonly watchFailed?: boolean
    readonly profiles?: readonly LedgerProfile[] | null
    readonly roleLinks?: readonly RoleLink[]
    readonly usage?: Readonly<Record<string, number>> | null
    readonly roles: readonly PointCardRole[]
    readonly unitCoins: number
    readonly sessions: readonly PointCardSession[]
}

export type PointCardChange =
    | { type: 'automatic'; enabled: boolean }
    | { type: 'billing'; enabled: boolean; occurredOn: string }
    | { type: 'unlink-role'; roleId: string; previous: string }
    | { type: 'link-role'; request: RoleLink & { revision: number; previous?: string; create: boolean } }
    | { type: 'set-price'; unitCoins: number }
    | { type: 'start'; id: string; roleId: string; occurredOn: string }
    | { type: 'stop'; id: string }
    | { type: 'backfill'; id: string; roleId: string; occurredOn: string; minutes: number; unitCoins: number }

export interface EarningsStore {
    readonly spaceId?: string
    listMonth(month: string): Promise<readonly EarningsEntry[]>
    listQuickEntriesForDay(day: string, includeManual?: boolean): Promise<readonly EarningsEntry[]>
    saveEntry(entry: EarningsEntry, preset?: QuickItem, expected?: number): Promise<void>
    removeEntry(entry: EarningsEntry): Promise<void>
    correctEntry(replacement: EarningsEntry): Promise<EarningsEntry>
    listQuickItems(): Promise<readonly QuickItem[]>
    saveQuickItem(item: QuickItem, expected?: number): Promise<void>
    listPointCards(month: string, includeUsage?: boolean): Promise<PointCardMonth>
    changePointCards(change: PointCardChange): Promise<void>
    exportBackup(): Promise<string>
    restoreBackup(backup: string): Promise<void>
}
