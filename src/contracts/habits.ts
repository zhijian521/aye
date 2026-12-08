export type HabitPeriod = 'day' | 'week' | 'month'
export type HabitUnit = 'times' | 'minutes'
export interface HabitGoal {
  title: string
  period: HabitPeriod
  unit: HabitUnit
  target: number
  paused: boolean
}
export interface HabitRecord { id: string; date: string; amount: number }
export interface Habit extends HabitGoal { id: string; records: HabitRecord[] }

export interface HabitBoard { revision: number; habits: Habit[] }
export interface HabitsCloudApi {
  delta: HabitDeltaApi
  load: () => Promise<HabitBoard>
  save: (revision: number, habits: Habit[]) => Promise<{ status: 'saved' | 'conflict'; board: HabitBoard }>
}

export type HabitCloudChange =
  | { type: 'goal'; habitId: string; value: (HabitGoal & { position: number }) | null }
  | { type: 'record'; habitId: string; recordId: string; value: Omit<HabitRecord, 'id'> | null }
export interface HabitChangeQuery { since?: number; through?: number; offset?: number }
export type HabitChangePage = { status: 'conflict' } | {
  status: 'ready'; revision: number; reset: boolean; changes: HabitCloudChange[]; nextOffset: number | null
}
export interface HabitDeltaApi {
  read: (query: HabitChangeQuery) => Promise<HabitChangePage>
  write: (revision: number, changes: HabitCloudChange[]) => Promise<{ status: 'saved' | 'conflict'; revision: number }>
}
