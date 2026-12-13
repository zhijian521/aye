import { invoke } from '@tauri-apps/api/core'

import type { DesktopAssistantBackup } from '../contracts/assistant-backup'

export const desktopAssistantBackup: DesktopAssistantBackup = {
  exportBackup: () => invoke('export_assistant_backup'),
  restoreBackup: (backup) => invoke('restore_assistant_backup', { backup }),
}
