import { invoke } from '@tauri-apps/api/core'

export function showReminderNotification(message: string) {
    return invoke<boolean>('show_reminder_notification', { message: Array.from(message).slice(0, 160).join('') })
}
