export interface DesktopAssistantBackup {
  exportBackup(): Promise<string>
  restoreBackup(backup: string): Promise<void>
}
