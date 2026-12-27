import type { FantasyRequest } from './fantasy-space'

import type { DesktopAssistantBackup } from '../contracts/assistant-backup'

export function desktopAssistantBackup(invoke: FantasyRequest, spaceId?: string): DesktopAssistantBackup {
    return {
        spaceId,
        exportBackup: (scope) => invoke('export_assistant_backup', { scope }),
        clearData: (scope, before) => invoke('clear_assistant_data', { scope, before }),
        restoreBackup: (backup, scope) => invoke('restore_assistant_backup', { backup, scope }),
    }
}
