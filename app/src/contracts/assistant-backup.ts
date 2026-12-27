export interface DesktopAssistantBackup {
    readonly spaceId?: string
    exportBackup(scope?: 'market'): Promise<string>
    clearData(scope: 'all' | 'market', before: string): Promise<void>
    restoreBackup(backup: string, scope?: 'market'): Promise<void>
}
export interface LocalCopyPreview {
    characters: number
    history: number
    items: number
    roles: number
    stock: number
    goals: number
    sessions: number
    presets: number
    earnings: number
    prices: number
    warehouse: number
    accounts: number
    active: boolean
    token: string
}
export interface LocalCopy {
    username: string
    spaceId: string
    request(expected?: string): Promise<LocalCopyPreview | null>
}
