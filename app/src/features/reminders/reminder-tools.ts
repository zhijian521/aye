import type { ReminderRule } from '../../contracts/reminders'
import type { WorkItem } from '../../contracts/workbench-tools'
import { t, activeLocale } from '../../localization'
import type { Reminders } from './reminders'
import { clock, dateOf, occurrence, reminderDate, shift, validDay, validRule, validTime } from './schedule'
import { sameRule } from './storage'

export function reminderCatalog(store: Reminders, kind: unknown) {
    if (!store.storage.ready.value || !['all', 'alarm', 'task', 'habit', 'game'].some((value) => value === kind))
        throw new Error()
    return store.entries.value.flatMap(({ rule, source, game, name, at, later }) => {
        const type = game ? 'game' : rule.kind
        if (kind !== 'all' && kind !== type) return []
        return [
            {
                kind: type,
                title: name,
                enabled: rule.enabled,
                date: reminderDate(rule, source) ?? (rule.date || null),
                time: rule.time,
                zone: rule.zone,
                repeat: source?.plan ? 'weekly' : rule.repeat,
                weekdays: source?.plan?.weekdays ?? rule.weekdays,
                leadMinutes: rule.lead,
                snoozed: !!later,
                nextLocal: at ? dateOf(at) + ' ' + clock(at) : null,
            },
        ]
    })
}

type CalendarTask = {
    id: string
    title: string
    dueDate: string | null
    completed: boolean
    projectTitle: string
    projectId: string
}

export function calendarRows(store: Reminders, tasks: CalendarTask[], from: string, to: string) {
    if (
        !store.storage.ready.value ||
        !validDay(from) ||
        !validDay(to) ||
        from > to ||
        Date.parse(to) - Date.parse(from) > 30 * 86400000
    )
        throw new Error()
    const rows = tasks.map((task) => {
        const time = !task.completed && store.commands.time('task', task.id)
        return {
            ...task,
            kind: 'task',
            date: task.dueDate!,
            reminder: time ? (store.commands.date('task', task.id) || task.dueDate) + ' ' + time : null,
        }
    })
    // A task can have a separate reminder day, including when the task itself is unscheduled.
    const alarms = store.entries.value.flatMap(({ rule, source, name, at }) => {
        if (
            rule.kind !== 'task' ||
            !at ||
            !rule.date ||
            rule.date === source?.date ||
            rule.date < from ||
            rule.date > to
        )
            return []
        return [{ kind: 'taskReminder', title: name, date: rule.date, time: rule.time }]
    })
    for (let date = from; ; date = shift(date, 1)) {
        for (const item of store.commands.daily(date))
            alarms.push({ kind: item.open ? 'habitPlan' : 'reminder', title: item.name, date, time: item.time })
        if (date === to) break
    }
    return [...rows, ...alarms].sort((a, b) => a.date.localeCompare(b.date))
}

function scheduleLabel(rule: ReminderRule) {
    if (rule.repeat === 'once') return rule.date + ' ' + rule.time
    if (rule.repeat === 'hourly') return t('agent.tool.hourlyMinute', { minute: rule.time.slice(3) })
    if (rule.repeat === 'daily') return t('fantasy.alarms.daily') + ' ' + rule.time
    if (rule.weekdays.join() === '1,2,3,4,5') return t('reminders.weekdays') + ' ' + rule.time
    const weekdays = rule.weekdays.map((day) =>
        new Date(2023, 0, day + 1).toLocaleDateString(activeLocale.value, { weekday: 'short' }),
    )
    return new Intl.ListFormat(activeLocale.value).format(weekdays) + ' ' + rule.time
}

function personalAlarm(args: Record<string, unknown>, now: number): ReminderRule {
    const { title, time, date, weekdays, repeat } = args
    if (
        typeof title !== 'string' ||
        !title.trim() ||
        typeof time !== 'string' ||
        !Array.isArray(weekdays) ||
        (repeat !== 'daily' && repeat !== 'once' && repeat !== 'weekly' && repeat !== 'hourly') ||
        (repeat === 'once' ? typeof date !== 'string' : date !== null) ||
        (repeat === 'hourly' && !time.startsWith('00:'))
    )
        throw new Error()
    const rule: ReminderRule = {
        id: crypto.randomUUID(),
        name: title.trim(),
        time,
        date: typeof date === 'string' ? date : '',
        repeat,
        weekdays: [...weekdays],
        enabled: true,
        start: now,
        lead: 0,
        zone: 'local',
        kind: 'alarm',
        target: '',
    }
    if (!validRule(rule) || !occurrence(rule, now)) throw new Error()
    rule.weekdays.sort((a, b) => (a || 7) - (b || 7))
    return rule
}

export function prepareAlarm(store: Reminders, args: Record<string, unknown>, valid: () => boolean) {
    if (!store.storage.ready.value) throw new Error()
    const rule = personalAlarm(args, Date.now())
    const item: WorkItem = {
        kind: 'alarm',
        id: rule.id,
        operation: rule.id,
        title: rule.name,
        date: '',
        detail: scheduleLabel(rule),
        projectId: '',
        included: true,
        status: 'preview',
        remindersEnabled: store.prefs.value.enabled,
    }
    return {
        items: [item],
        projects: [],
        async save(row: WorkItem) {
            await store.save(rule, undefined, (rules) => {
                if (!valid() || !occurrence(rule, Date.now())) {
                    row.status = 'conflict'
                    return false
                }
                const exists = rules.some((r) =>
                    sameRule(
                        {
                            ...r,
                            id: rule.id,
                            start: rule.start,
                            weekdays: [...r.weekdays].sort((a, b) => (a || 7) - (b || 7)),
                        },
                        rule,
                    ),
                )
                if (exists) row.status = 'exists'
                return !exists
            })
            if (row.status === 'saving') row.status = 'saved'
            row.remindersEnabled = store.prefs.value.enabled
        },
    }
}

export async function prepareTaskReminder(
    store: Reminders,
    args: Record<string, unknown>,
    valid: () => boolean,
    lookup: () => Promise<
        { id: string; projectId: string; projectTitle: string; title: string; dueDate: string | null } | undefined
    >,
) {
    const { date, time } = args
    const task = await lookup()
    if (
        !task ||
        !valid() ||
        !store.storage.ready.value ||
        typeof time !== 'string' ||
        !validTime(time) ||
        (date !== null && (typeof date !== 'string' || !validDay(date)))
    )
        throw new Error()
    const day = date ?? task.dueDate
    if (!day || !(Date.parse(day + 'T' + time) > Date.now())) throw new Error()
    const current = () => store.storage.data.value.rules.find((r) => r.kind === 'task' && r.target === task.id)
    const prior = current()
    const item: WorkItem = {
        kind: 'taskReminder',
        id: task.id,
        operation: crypto.randomUUID(),
        title: task.title,
        projectId: task.projectId,
        date: day,
        detail: time,
        included: true,
        status: 'preview',
        remindersEnabled: store.prefs.value.enabled,
    }
    return {
        items: [item],
        projects: [{ value: task.projectId, label: task.projectTitle }],
        async save(row: WorkItem) {
            const fresh = await lookup()
            const check = () => valid() && sameRule(current(), prior) && Date.parse(day + 'T' + time) > Date.now()
            if (
                !fresh ||
                fresh.title !== task.title ||
                fresh.projectTitle !== task.projectTitle ||
                fresh.dueDate !== task.dueDate ||
                !check()
            ) {
                row.status = 'conflict'
                return
            }
            await store.link(
                'task',
                task.id,
                time,
                prior?.enabled ? prior.time : '',
                date ?? '',
                prior?.enabled ? prior.date : '',
                () => {
                    if (check()) return true
                    row.status = 'conflict'
                    return false
                },
            )
            if (row.status === 'saving') row.status = 'saved'
            row.remindersEnabled = store.prefs.value.enabled
        },
    }
}
