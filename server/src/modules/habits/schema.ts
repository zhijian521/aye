import { z } from 'zod'

const recordValue = z.strictObject({ date: z.iso.date(), amount: z.number().int().min(1).max(1440) })
const record = recordValue.extend({ id: z.uuid() })
const distinctIds = (items: { id: string }[]) => new Set(items.map(({ id }) => id)).size === items.length
const goal = z.strictObject({
  title: z.string().trim().min(1).max(80),
  period: z.enum(['day', 'week', 'month']),
  unit: z.enum(['times', 'minutes']),
  target: z.number().int().min(1).max(9999),
  paused: z.boolean(),
})
export const habit = goal
  .extend({ id: z.uuid(), records: z.array(record).refine(distinctIds) })
  .refine(({ unit, records }) => unit !== 'times' || records.every(({ amount }) => amount === 1))
export const revision = z.number().int().min(0).max(0xffffffff)
export const mutation = z.strictObject({
  revision,
  habits: z.array(habit).refine(distinctIds),
})
export type Habit = z.infer<typeof habit>

const goalChange = z.strictObject({
  type: z.literal('goal'),
  habitId: z.uuid(),
  value: goal.extend({ position: z.number().int().min(0).max(0xffffffff) }).nullable(),
})
const recordChange = z.strictObject({
  type: z.literal('record'),
  habitId: z.uuid(),
  recordId: z.uuid(),
  value: recordValue.nullable(),
})
const change = z.discriminatedUnion('type', [goalChange, recordChange])
export const changeBatch = z.strictObject({ revision, changes: z.array(change).min(1).max(256) })
export const changeQuery = z
  .strictObject({
    since: z.coerce.number<string>().pipe(revision).optional(),
    through: z.coerce.number<string>().pipe(revision).optional(),
    offset: z.coerce.number<string>().int().min(0).max(0xffffffff).default(0),
  })
  .refine(({ offset, through }) => !offset || through !== undefined)
export type HabitChange = z.infer<typeof change>
export type GoalValue = z.infer<typeof goalChange>['value']
export type RecordValue = z.infer<typeof recordChange>['value']
export type HabitBoard = { revision: number; habits: Habit[] }
