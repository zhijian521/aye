import type { InjectionKey } from 'vue'

export interface ReminderSource {
    kind: 'task' | 'habit'
    id: string
    name: string
    date?: string | null
    inactive: boolean
    minutes?: number
    complete: () => Promise<string>
    move?: (date: string) => Promise<string>
}

/** 业务入口共用命令，调用者不持有存储或账号凭据。 */
export interface ReminderCommands {
    time(kind: ReminderSource['kind'], id: string): string
    link(kind: ReminderSource['kind'], id: string, time: string, prior?: string): Promise<void>
    create(date?: string): void
    daily(date: string): { id: string; name: string; time: string }[]
    manage(id?: string): void
    reportFailure(): void
    upcoming(): { name: string; time: string } | undefined
}

export const reminderKey: InjectionKey<ReminderCommands> = Symbol('reminderCommands')
