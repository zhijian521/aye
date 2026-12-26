import type { HabitPlan } from '../../../contracts/habits'

export const weekOrder = [1, 2, 3, 4, 5, 6, 0]
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
export const reflectionLimit = 1000
export const validReflection = (text: unknown) =>
    typeof text === 'string' && text.length <= reflectionLimit && !!text.trim()
export const validActivity = (value: unknown) =>
    typeof value === 'string' &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= 20 &&
    !/[\r\n]/.test(value)
export function validActivities(list: string[]) {
    return Array.isArray(list) && list.length <= 12 && new Set(list).size === list.length && list.every(validActivity)
}

export function validPlan(p: HabitPlan) {
    return (
        !!p &&
        typeof p.start === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(p.start) &&
        !p.start.startsWith('0000') &&
        Number.isFinite(Date.parse(p.start)) &&
        new Date(p.start).toISOString().slice(0, 10) === p.start &&
        Number.isInteger(p.weeks) &&
        p.weeks >= 0 &&
        p.weeks <= 520 &&
        Array.isArray(p.weekdays) &&
        p.weekdays.length > 0 &&
        new Set(p.weekdays).size === p.weekdays.length &&
        p.weekdays.every((day) => weekOrder.includes(day)) &&
        typeof p.noteId === 'string' &&
        (!p.noteId || uuid.test(p.noteId)) &&
        Array.isArray(p.sections) &&
        p.sections.length === 7 &&
        p.sections.every((key) => typeof key === 'string' && /^(?:[a-f0-9]{64})?$/.test(key)) &&
        (p.activities === undefined || validActivities(p.activities)) &&
        typeof p.pinned === 'boolean' &&
        typeof p.archived === 'boolean'
    )
}

// MySQL JSON 读回时字段顺序可能不同。
export function samePlan(a?: HabitPlan, b?: HabitPlan) {
    return (
        a === b ||
        (!!a &&
            !!b &&
            a.start === b.start &&
            a.weeks === b.weeks &&
            a.noteId === b.noteId &&
            a.archived === b.archived &&
            a.pinned === b.pinned &&
            (['weekdays', 'sections', 'activities'] as const).every(
                (key) =>
                    (a[key] ?? []).length === (b[key] ?? []).length &&
                    (a[key] ?? []).every((v, i) => v === b[key]?.[i]),
            ))
    )
}

export function planWeek(p: HabitPlan, day: string) {
    return Math.floor((Date.parse(day) - Date.parse(p.start)) / 604800000) + 1
}
export function planned(p: HabitPlan, day: string) {
    return (
        !p.archived &&
        day >= p.start &&
        (!p.weeks || planWeek(p, day) <= p.weeks) &&
        p.weekdays.includes(new Date(day).getUTCDay())
    )
}
export interface PlanNote {
    id: string
    title: string
    hash: string
}
export interface PlanLibrary {
    notes: PlanNote[]
    create: (title: string, markdown: string, valid: () => boolean, id?: string) => Promise<string>
    read: (note: PlanNote) => Promise<string | undefined>
    open: (id: string, planId: string) => void
}
