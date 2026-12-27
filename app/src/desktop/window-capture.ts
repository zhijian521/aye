import { invoke } from '@tauri-apps/api/core'
import type { WindowCapture } from '../contracts/window-capture'

export const desktopWindowCapture: WindowCapture = {
    list: () => invoke('list_capture_windows'),
    start: (offer) => invoke('start_window_capture', { offer }),
    read: (session, mode) => invoke('read_window_capture', { session, mode }),
    stop: (session) => invoke('stop_window_capture', { session }),
}
