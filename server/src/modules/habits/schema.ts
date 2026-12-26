import { z } from 'zod'

const activity = z
    .string()
    .min(1)
    .max(20)
    .refine((value) => value.trim() === value && !/[\r\n]/.test(value))
const recordValue = z.strictObject({
    date: z.iso.date(),
    amount: z.number().int().min(1).max(1440),
    activity: activity.optional(),
    reflection: z
        .string()
        .max(1000)
        .refine((text) => !!text.trim())
        .optional(),
})
const plan = z.strictObject({
    start: z.iso.date().refine((date) => !date.startsWith('0000')),
    weeks: z.number().int().min(0).max(520),
    weekdays: z
        .array(z.number().int().min(0).max(6))
        .min(1)
        .max(7)
        .refine((days) => new Set(days).size === days.length),
    noteId: z.union([z.literal(''), z.uuid()]),
    sections: z.array(z.string().regex(/^(?:[a-f0-9]{64})?$/)).length(7),
    activities: z
        .array(activity)
        .max(12)
        .refine((list) => new Set(list).size === list.length)
        .optional(),
    pinned: z.boolean(),
    archived: z.boolean(),
})
const goal = z.strictObject({
    plan,
    title: z.string().trim().min(1).max(80),
    period: z.enum(['day', 'week', 'month']),
    unit: z.enum(['times', 'minutes']),
    target: z.number().int().min(1).max(9999),
    paused: z.boolean(),
})
const revision = z.number().int().min(0).max(0xffffffff)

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
