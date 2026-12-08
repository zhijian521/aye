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
  load: () => Promise<HabitBoard>
  save: (revision: number, habits: Habit[]) => Promise<{ status: 'saved' | 'conflict'; board: HabitBoard }>
}
