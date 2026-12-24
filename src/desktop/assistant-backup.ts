import { invoke } from '@tauri-apps/api/core'

import type { DesktopAssistantBackup } from '../contracts/assistant-backup'

export const desktopAssistantBackup: DesktopAssistantBackup = {
    exportBackup: (scope) => invoke('export_assistant_backup', { scope }),
    clearData: (scope, before) => invoke('clear_assistant_data', { scope, before }),
    restoreBackup: (backup, scope) => invoke('restore_assistant_backup', { backup, scope }),
}
