export interface DesktopAssistantBackup {
  exportBackup(scope?: 'market'): Promise<string>
  restoreBackup(backup: string, scope?: 'market'): Promise<void>
}
