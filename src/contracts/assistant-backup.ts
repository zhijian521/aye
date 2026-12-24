export interface DesktopAssistantBackup {
    exportBackup(scope?: 'market'): Promise<string>
    clearData(scope: 'all' | 'market', before: string): Promise<void>
    restoreBackup(backup: string, scope?: 'market'): Promise<void>
}
