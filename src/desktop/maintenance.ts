import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { MaintenanceViewer } from '../contracts/maintenance'

function pickBounds({ x, y, width, height }: Parameters<MaintenanceViewer['show']>[0]) {
  return { x, y, width, height }
}

export const desktopMaintenanceViewer: MaintenanceViewer = {
  show: (bounds, close) => invoke('set_maintenance_view', {
    action: { type: 'show', bounds: pickBounds(bounds), close: pickBounds(close) },
  }),
  hide: () => invoke('set_maintenance_view', { action: { type: 'hide' } }),
  focus: () => invoke('set_maintenance_view', { action: { type: 'focus' } }),
  onKeyboard: (handler) => listen<'dismiss' | 'return-focus'>('maintenance-view-keyboard', ({ payload }) => handler(payload)),
  openExternal: () => invoke('open_maintenance_notices'),
}
