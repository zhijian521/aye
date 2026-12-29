import { getCurrentWebview } from '@tauri-apps/api/webview'

export function setWindowZoom(factor: number) {
    return getCurrentWebview().setZoom(factor)
}
