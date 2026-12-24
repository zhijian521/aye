import { invoke } from '@tauri-apps/api/core'

export function openDesktopMaintenanceNotices() {
    return invoke<void>('open_maintenance_notices')
}
