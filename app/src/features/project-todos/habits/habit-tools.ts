import type { HabitGoal } from '../../../contracts/habits'
import type { WorkItem } from '../../../contracts/workbench-tools'
import { t } from '../../../localization'
import { validPlan, weekOrder, type PlanLibrary } from './habit-plan'
import type { HabitSync } from './habit-sync'
import { goalLabel, planMarkdown, planSchedule } from './plan-template'

export type HabitTools = {
    sync: HabitSync
    library: () => PlanLibrary
    noteExists: (id: string) => Promise<boolean>
    link: (id: string, time: string, allowed: () => boolean) => Promise<'saved' | 'failed' | 'uncertain'>
    remindersEnabled: () => boolean
}

function proposal(args: Record<string, unknown>) {
    const { title, period, unit, target, start, weeks, weekdays, activities, time, markdown } = args
    if (
        Object.keys(args).length !== 10 ||
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 80 ||
        /[\r\n]/.test(title) ||
        (period !== 'day' && period !== 'week' && period !== 'month') ||
        (unit !== 'times' && unit !== 'minutes') ||
        typeof target !== 'number' ||
        !Number.isInteger(target) ||
        target < 1 ||
        target > 9999 ||
        typeof start !== 'string' ||
        typeof weeks !== 'number' ||
        !Array.isArray(weekdays) ||
        !Array.isArray(activities) ||
        activities.some((a) => typeof a !== 'string' || /[,，、]/.test(a)) ||
        (time !== null && (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) ||
        (markdown !== null && (typeof markdown !== 'string' || !markdown.trim() || markdown.length > 16000))
    )
        throw new Error()
    const goal: HabitGoal = {
        title: title.trim(),
        period,
        unit,
        target,
        paused: false,
        plan: {
            start,
            weeks,
            weekdays,
            activities: [...activities],
            noteId: crypto.randomUUID(),
            sections: Array(7).fill(''),
            pinned: false,
            archived: false,
        },
    }
    if (!validPlan(goal.plan)) throw new Error()
    goal.plan.weekdays = weekOrder.filter((day) => weekdays.includes(day))
    const detail = [
        [goalLabel(goal), planSchedule(goal), time && t('agent.tool.habitReminder', { time })]
            .filter(Boolean)
            .join('　'),
        activities.length ? t('habits.activities') + ' · ' + activities.join(' / ') : '',
    ]
        .filter(Boolean)
        .join('\n')
    return { goal, detail, time, body: markdown ?? planMarkdown(goal) }
}

export function prepareHabit(tools: HabitTools, args: Record<string, unknown>, allowed: () => boolean) {
    const { sync } = tools
    const { goal, detail, time, body } = proposal(args)
    const session = sync.session.value
    const valid = () => allowed() && session === sync.session.value
    const id = crypto.randomUUID()
    const noteId = goal.plan.noteId
    const item: WorkItem = {
        id,
        operation: id,
        title: goal.title,
        kind: 'habit',
        date: goal.plan.start,
        habitWeeks: goal.plan.weeks,
        projectId: '',
        detail,
        markdown: body,
        remindersEnabled: time ? tools.remindersEnabled() : undefined,
        included: true,
        status: 'preview',
        habit: { note: 'notStarted', plan: 'notStarted', ...(time ? { reminder: 'notStarted' } : {}) },
    }
    return {
        items: [item],
        projects: [],
        async save(row: WorkItem) {
            const progress = row.habit!
            if (!valid()) {
                row.status = 'cancelled'
                return
            }
            const existing = (await sync.snapshot()).find((h) => h.title === goal.title || h.id === id)
            if (!valid()) {
                row.status = 'cancelled'
                return
            }
            if (existing && existing.id !== id) {
                row.status = progress.note === 'saved' ? 'conflict' : 'exists'
                return
            }
            if (
                progress.plan === 'saved' &&
                (!existing ||
                    existing.plan.noteId !== noteId ||
                    existing.title !== goal.title ||
                    existing.paused ||
                    existing.plan.archived)
            ) {
                row.status = 'conflict'
                return
            }
            // 重试只补未完成的部分，遇到回执丢失先从本机核对同一个 ID。
            if (progress.note !== 'saved') {
                try {
                    await tools.library().create(goal.title, body, valid, noteId)
                    progress.note = 'saved'
                } catch {
                    progress.note = 'uncertain'
                    if (valid()) progress.note = (await tools.noteExists(noteId)) ? 'saved' : 'failed'
                    if (progress.note !== 'saved') {
                        row.status = progress.note
                        return
                    }
                }
            } else if (!(await tools.noteExists(noteId))) {
                row.status = 'conflict'
                return
            }
            if (progress.plan !== 'saved') {
                if (!valid()) {
                    row.status = 'conflict'
                    return
                }
                try {
                    const result = await sync.change({ type: 'create', id, goal, uniqueTitle: true }, valid)
                    if (result.conflict) {
                        row.status = 'conflict'
                        return
                    }
                    progress.plan = 'saved'
                } catch {
                    progress.plan = 'uncertain'
                    if (valid())
                        progress.plan = (await sync.snapshot()).some((h) => h.id === id && h.plan.noteId === noteId)
                            ? 'saved'
                            : 'failed'
                    if (progress.plan !== 'saved') {
                        row.status = progress.plan
                        return
                    }
                }
            }
            if (time && progress.reminder !== 'saved') {
                if (!valid()) {
                    row.status = 'conflict'
                    return
                }
                progress.reminder = 'uncertain'
                progress.reminder = await tools.link(id, time, valid)
                row.remindersEnabled = tools.remindersEnabled()
                if (progress.reminder !== 'saved') {
                    row.status = progress.reminder
                    return
                }
            }
            row.status = 'saved'
        },
    }
}

export async function prepareHabitCheckIn(
    tools: HabitTools,
    args: Record<string, unknown>,
    allowed: () => boolean,
    today: string,
) {
    const title = args.title
    const amount = args.amount
    const activity = args.activity
    const reflection = args.reflection
    if (
        Object.keys(args).length !== 4 ||
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 80 ||
        typeof amount !== 'number' ||
        !Number.isSafeInteger(amount) ||
        amount < 1 ||
        amount > 1440 ||
        (activity !== null && (typeof activity !== 'string' || !activity.trim() || activity.length > 20)) ||
        typeof reflection !== 'string' ||
        !reflection.trim() ||
        reflection.length > 1000
    )
        throw new Error()
    const session = tools.sync.session.value
    const valid = () => allowed() && session === tools.sync.session.value
    const query = title.trim().toLowerCase()
    const snapshot = await tools.sync.snapshot()
    if (!valid()) return { error: 'revoked' as const }
    const exact = snapshot.filter((habit) => habit.title.trim().toLowerCase() === query)
    const matches = exact.length ? exact : snapshot.filter((habit) => habit.title.toLowerCase().includes(query))
    if (!matches.length) return { error: 'habitNotFound' as const }
    if (matches.length !== 1) return { error: 'ambiguousHabit' as const }
    const habit = matches[0]
    if (habit.paused || habit.plan.archived) return { error: 'habitUnavailable' as const }
    if ((habit.unit === 'times' && amount !== 1) || (activity !== null && !habit.plan.activities?.includes(activity)))
        throw new Error()

    const operation = crypto.randomUUID()
    const detail = [
        t('agent.tool.habitCheckInAmount', {
            amount,
            unit: t(habit.unit === 'times' ? 'agent.tool.habitUnit.times' : 'agent.tool.habitUnit.minutes'),
        }),
        activity ? t('agent.tool.habitCheckInActivity', { activity }) : '',
    ]
        .filter(Boolean)
        .join(' · ')
    const item: WorkItem = {
        kind: 'habitCheckIn',
        id: habit.id,
        operation,
        title: habit.title,
        date: today,
        projectId: '',
        detail,
        markdown: reflection,
        included: true,
        status: 'preview',
    }
    const sameRecord = (record: (typeof habit.records)[number]) =>
        record.date === today &&
        record.amount === amount &&
        record.activity === (activity || undefined) &&
        record.reflection === (reflection || undefined)
    return {
        items: [item],
        projects: [],
        async save(row: WorkItem) {
            if (!valid()) {
                row.status = 'cancelled'
                return
            }
            try {
                const current = await tools.sync.snapshot()
                if (!valid()) {
                    row.status = 'cancelled'
                    return
                }
                const latest = current.find((entry) => entry.id === habit.id)
                if (
                    !latest ||
                    latest.title !== habit.title ||
                    latest.unit !== habit.unit ||
                    latest.paused ||
                    latest.plan.archived ||
                    (activity !== null && !latest.plan.activities?.includes(activity))
                ) {
                    row.status = 'conflict'
                    return
                }
                const saved = latest.records.find((record) => record.id === operation)
                if (saved) {
                    row.status = sameRecord(saved) ? 'saved' : 'conflict'
                    return
                }
                const result = await tools.sync.change(
                    {
                        type: 'record',
                        id: habit.id,
                        recordId: operation,
                        date: today,
                        amount,
                        activity: activity || undefined,
                        reflection,
                        expected: { title: habit.title, unit: habit.unit },
                    },
                    valid,
                )
                row.status = result.conflict ? 'conflict' : 'saved'
            } catch {
                if (!valid()) {
                    row.status = 'uncertain'
                    return
                }
                try {
                    const current = await tools.sync.snapshot()
                    const saved = current
                        .find((entry) => entry.id === habit.id)
                        ?.records.find((record) => record.id === operation)
                    row.status = saved ? (sameRecord(saved) ? 'saved' : 'conflict') : 'failed'
                } catch {
                    row.status = 'uncertain'
                }
            }
        },
    }
}
