export type ReminderKind = 'alarm' | 'task' | 'habit'
export type Repeat = 'once' | 'daily' | 'weekly' | 'hourly'

/** 关联提醒只引用业务记录，名称和日期由当前空间实时提供。 */
export interface ReminderRule {
    id: string
    kind: ReminderKind
    target: string
    name: string
    time: string
    date: string
    repeat: Repeat
    weekdays: number[]
    lead: number
    zone: 'local' | 'beijing'
    enabled: boolean
    start: number
}

export interface ReminderSnapshot {
    revision: number
    rules: ReminderRule[]
}
export interface ReminderApi {
    load(): Promise<ReminderSnapshot>
    save(snapshot: ReminderSnapshot): Promise<ReminderSnapshot & { conflict: boolean }>
}
