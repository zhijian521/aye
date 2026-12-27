import { invoke } from '@tauri-apps/api/core'

export function openDesktopTaskLink(url: string) {
    return invoke<void>('open_project_task_link', { url })
}
