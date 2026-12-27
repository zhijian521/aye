import { t } from '../../../localization'
import type { Habit, HabitCloudChange, HabitDeltaApi, HabitGoal } from '../../../contracts/habits'
import { samePlan, validActivity, validPlan, validReflection } from './habit-plan'
import { sameHabits } from './habit-merge'

export interface HabitDeltaBoard {
    revision: number
    habits: Habit[]
    positions: Record<string, number>
}
export const habitBatchSize = 256

/** 保留修订号和 JSON 外层开销，兼容服务端 256 KiB 的请求上限。 */
export function* habitBatches(changes: HabitCloudChange[]) {
    const encoder = new TextEncoder()
    let batch: HabitCloudChange[] = []
    let bytes = 0
    for (const change of changes) {
        const size = encoder.encode(JSON.stringify(change)).length + 1
        if (batch.length && (batch.length === habitBatchSize || bytes + size > 255 * 1024)) {
            yield batch
            batch = []
            bytes = 0
        }
        batch.push(change)
        bytes += size
    }
    if (batch.length) yield batch
}
const goalFields = ['title', 'period', 'unit', 'target', 'paused'] as const
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uint = (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff
const invalid = () => new Error(t('habits.invalidDelta'))

function validChange(change: HabitCloudChange) {
    if (!change || typeof change.habitId !== 'string' || !uuid.test(change.habitId)) return false
    if (change.type === 'goal') {
        const v = change.value
        return (
            v === null ||
            (!!v &&
                typeof v.title === 'string' &&
                !!v.title.trim() &&
                v.title.length <= 80 &&
                ['day', 'week', 'month'].includes(v.period) &&
                ['times', 'minutes'].includes(v.unit) &&
                uint(v.position) &&
                Number.isInteger(v.target) &&
                v.target > 0 &&
                v.target <= 9999 &&
                typeof v.paused === 'boolean' &&
                validPlan(v.plan))
        )
    }
    if (change.type !== 'record' || typeof change.recordId !== 'string' || !uuid.test(change.recordId)) return false
    const v = change.value
    return (
        v === null ||
        (!!v &&
            typeof v.date === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(v.date) &&
            Number.isInteger(v.amount) &&
            v.amount >= 1 &&
            v.amount <= 1440 &&
            (v.activity === undefined || validActivity(v.activity)) &&
            (v.reflection === undefined || validReflection(v.reflection)))
    )
}

export function applyHabitDelta(base: HabitDeltaBoard, changes: HabitCloudChange[], revision: number): HabitDeltaBoard {
    const goals = new Map(base.habits.map((habit) => [habit.id, { ...habit }]))
    const positions = { ...base.positions }
    const records = new Map<string, Map<string, Habit['records'][number]>>()
    // Goal and record rows can straddle pages or appear in revision order; apply all goals first.
    for (const change of changes) {
        if (change.type !== 'goal') continue
        const { habitId, value } = change
        if (!value) {
            goals.delete(habitId)
            delete positions[habitId]
        } else {
            const { position, title, period, unit, target, paused } = value
            positions[habitId] = position
            goals.set(habitId, {
                id: habitId,
                plan: value.plan,
                title,
                period,
                unit,
                target,
                paused,
                records: goals.get(habitId)?.records ?? [],
            })
        }
    }
    for (const change of changes) {
        if (change.type !== 'record') continue
        const { habitId, recordId, value } = change
        const goal = goals.get(habitId)
        if (!goal) {
            if (value) throw invalid()
            continue
        }
        let byId = records.get(habitId)
        if (!byId) {
            byId = new Map(goal.records.map((record) => [record.id, record]))
            records.set(habitId, byId)
        }
        if (value)
            byId.set(recordId, {
                id: recordId,
                date: value.date,
                amount: value.amount,
                ...(value.activity ? { activity: value.activity } : {}),
                ...(value.reflection ? { reflection: value.reflection } : {}),
            })
        else byId.delete(recordId)
    }
    for (const [id, entries] of records) {
        goals.get(id)!.records = [...entries.values()].sort(
            (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
        )
    }
    const habits = [...goals.values()].sort((a, b) => positions[a.id] - positions[b.id] || a.id.localeCompare(b.id))
    return { revision, habits, positions }
}

export async function loadHabitDelta(api: HabitDeltaApi, base: HabitDeltaBoard | undefined, isCurrent: () => boolean) {
    let through: number | undefined
    let reset: boolean | undefined
    let offset = 0
    const changes: HabitCloudChange[] = []
    const keys = new Set<string>()
    while (isCurrent()) {
        const page = await api.read({ since: base?.revision, through, offset: offset || undefined })
        if (!isCurrent() || page?.status === 'conflict') return
        if (
            page?.status !== 'ready' ||
            !uint(page.revision) ||
            typeof page.reset !== 'boolean' ||
            (through !== undefined && (through !== page.revision || reset !== page.reset)) ||
            (!base && !page.reset) ||
            (!page.reset && page.revision < base!.revision) ||
            !Array.isArray(page.changes) ||
            page.changes.length > 200 ||
            (page.nextOffset !== null &&
                (!uint(page.nextOffset) ||
                    page.changes.length !== 200 ||
                    page.nextOffset !== offset + page.changes.length))
        )
            throw invalid()
        for (const change of page.changes) {
            if (!validChange(change)) throw invalid()
            const key = change.type === 'goal' ? change.habitId : `${change.habitId}/${change.recordId}`
            if (keys.has(key)) throw invalid()
            keys.add(key)
            changes.push(change)
        }
        through = page.revision
        reset = page.reset
        if (page.nextOffset === null) {
            const board =
                base && !reset && through === base.revision && !changes.length
                    ? base
                    : applyHabitDelta(reset ? { revision: 0, habits: [], positions: {} } : base!, changes, through)
            const removedGoals = changes
                .filter((change) => change.type === 'goal' && !change.value)
                .map((change) => change.habitId)
            const removedCheckIns = changes.flatMap((change) =>
                change.type === 'record' && !change.value ? [`${change.habitId}/${change.recordId}`] : [],
            )
            return { board, removedGoals, removedCheckIns }
        }
        offset = page.nextOffset
    }
}

/** Goal order is server-owned for shared goals. The UI only appends new goals. */
export function diffHabitDelta(cloud: HabitDeltaBoard, desired: Habit[]): HabitCloudChange[] {
    if (sameHabits(cloud.habits, desired)) return []
    const previous = new Map(cloud.habits.map((habit) => [habit.id, habit]))
    let nextPosition = Object.values(cloud.positions).reduce((next, position) => Math.max(next, position + 1), 0)
    const output: HabitCloudChange[] = []
    for (const { id, records, title, period, unit, target, paused, plan } of desired) {
        const old = previous.get(id)
        const goal: HabitGoal = { title, period, unit, target, paused, plan }
        if (!old || !samePlan(old.plan, plan) || goalFields.some((field) => old[field] !== goal[field]))
            output.push({
                type: 'goal',
                habitId: id,
                value: { ...goal, position: old ? cloud.positions[id] : Math.min(0xffffffff, nextPosition++) },
            })
        previous.delete(id)
        const oldRecords = new Map(old?.records.map((record) => [record.id, record]))
        for (const { id: recordId, date, amount, activity, reflection } of records) {
            const prior = oldRecords.get(recordId)
            if (
                prior?.date !== date ||
                prior.amount !== amount ||
                prior.activity !== activity ||
                prior.reflection !== reflection
            )
                output.push({
                    type: 'record',
                    habitId: id,
                    recordId,
                    value: { date, amount, ...(activity ? { activity } : {}), ...(reflection ? { reflection } : {}) },
                })
            oldRecords.delete(recordId)
        }
        for (const recordId of oldRecords.keys()) output.push({ type: 'record', habitId: id, recordId, value: null })
    }
    for (const habitId of previous.keys()) output.push({ type: 'goal', habitId, value: null })
    return output
}
