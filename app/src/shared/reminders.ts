import type { InjectionKey } from 'vue'

/** 活动日历的一次性提醒。来源是场次 ID，调度按北京时间。 */
export interface ActivityReminder {
    id: string
    source: string
    name: string
    at: number
    time: string
    date: string
    repeat: 'once'
    weekdays: []
    enabled: boolean
    lead?: number
    later?: number
}

export interface ReminderSource {
    kind: 'task' | 'habit'
    id: string
    name: string
    date?: string | null
    inactive: boolean
    minutes?: number
    plan?: { start: string; weekdays: number[]; includes: (day: string) => boolean; open: (day: string) => void }
    complete: () => Promise<string>
    move?: (date: string) => Promise<string>
}

/** 业务入口共用命令，调用者不持有存储或账号凭据。 */
export interface ReminderCommands {
    time(kind: ReminderSource['kind'], id: string): string
    /** 待办提醒单独设置的日期；为空表示跟随待办日期。习惯没有日期。 */
    date(kind: ReminderSource['kind'], id: string): string
    link(
        kind: ReminderSource['kind'],
        id: string,
        time: string,
        prior?: string,
        date?: string,
        priorDate?: string,
    ): Promise<void>
    create(date?: string): void
    daily(date: string): { id: string; name: string; time: string; open?: () => void }[]
    manage(id?: string): void
    reportFailure(): void
    upcoming(): { name: string; time: string } | undefined
}

export const reminderKey: InjectionKey<ReminderCommands> = Symbol('reminderCommands')
