import { invoke } from '@tauri-apps/api/core'

export const openMaintenanceNotices = () => invoke<void>('open_maintenance_notices')
