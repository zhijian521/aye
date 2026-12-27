export type HabitPeriod = 'day' | 'week' | 'month'
export type HabitUnit = 'times' | 'minutes'
export interface HabitPlan {
    start: string
    weeks: number
    weekdays: number[]
    noteId: string
    sections: string[]
    activities?: string[]
    pinned: boolean
    archived: boolean
}
export interface HabitGoal {
    plan: HabitPlan
    title: string
    period: HabitPeriod
    unit: HabitUnit
    target: number
    paused: boolean
}
export interface HabitRecord {
    id: string
    date: string
    amount: number
    activity?: string
    reflection?: string
}
export interface Habit extends HabitGoal {
    id: string
    records: HabitRecord[]
}

export type HabitCloudChange =
    | { type: 'goal'; habitId: string; value: (HabitGoal & { position: number }) | null }
    | { type: 'record'; habitId: string; recordId: string; value: Omit<HabitRecord, 'id'> | null }
export interface HabitChangeQuery {
    since?: number
    through?: number
    offset?: number
}
export type HabitChangePage =
    | { status: 'conflict' }
    | {
          status: 'ready'
          revision: number
          reset: boolean
          changes: HabitCloudChange[]
          nextOffset: number | null
      }
export interface HabitDeltaApi {
    read: (query: HabitChangeQuery) => Promise<HabitChangePage>
    write: (
        revision: number,
        changes: HabitCloudChange[],
    ) => Promise<{ status: 'saved' | 'conflict'; revision: number }>
}
