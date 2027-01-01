import { expect, test } from '@playwright/test'

import type { ReminderRule } from '../../app/src/contracts/reminders'
import type { ProjectTask, TodoProject } from '../../app/src/contracts/project-todos'
import { calendarLabels } from '../../app/src/features/project-todos/calendar/calendar-labels'
import {
    calendarEntries,
    dayLabel,
    daysInView,
    offsetDay,
    offsetMonth,
    weekdayIndex,
    weekdayLabel,
} from '../../app/src/features/project-todos/calendar/calendar-model'
import { planWeek, planned, validPlan } from '../../app/src/features/project-todos/habits/habit-plan'
import { cycleFor, weeklyTotals } from '../../app/src/features/project-todos/habits/habits'
import { editableTaskFields, mergeTaskFields } from '../../app/src/features/project-todos/task-editor'
import {
    editTaskCommand,
    localDate,
    localDateAfter,
    rescheduleTaskCommand,
    todayTaskSection,
} from '../../app/src/features/project-todos/task-planning'
import { validDate } from '../../app/src/features/project-todos/todo-queries'
import { clock, dateOf, occurrence, reminderTime, shift, validDay } from '../../app/src/features/reminders/schedule'
import { i18n } from '../../app/src/localization'

function inZone(zone: string, check: () => void) {
    const previous = process.env.TZ
    const originalZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    try {
        process.env.TZ = zone
        check()
    } finally {
        // On Windows deleting TZ alone can leave Node using the last explicit time zone.
        process.env.TZ = previous ?? originalZone
        if (previous === undefined) delete process.env.TZ
    }
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(originalZone)
}

const plan = {
    start: '2028-03-06',
    weeks: 2,
    weekdays: [1],
    noteId: '',
    sections: Array(7).fill(''),
    pinned: false,
    archived: false,
}

test(
    'calendar keys keep all four year digits and reject normalized dates across consumers',
    { tag: ['@calendar.dates', '@logic'] },
    () => {
        expect(offsetDay('0099-12-31', 1)).toBe('0100-01-01')
        expect(offsetMonth('0100-03-31', -1)).toBe('0100-02-28')
        expect(offsetMonth('2000-01-31', 1)).toBe('2000-02-29')
        for (const start of ['0001-01-01', '2028-02-29', '9999-12-31']) {
            expect(validDate(start) && validDay(start) && validPlan({ ...plan, start })).toBe(true)
            expect(localDate(new Date(start + 'T12:00'))).toBe(start)
        }
        for (const start of ['1900-02-29', '2028-02-30', '2028-2-01', '2028-01-01T00:00Z', '2028-13-01']) {
            expect(validDate(start) || validDay(start) || validPlan({ ...plan, start })).toBe(false)
        }
        expect(validDay('0000-01-01')).toBe(true)
        expect(validDate('0000-01-01') || validPlan({ ...plan, start: '0000-01-01' })).toBe(false)
    },
)

test(
    'the local day follows the device while week boundaries survive both daylight saving transitions',
    { tag: ['@calendar.dates', '@logic'] },
    () => {
        const instant = Date.parse('2027-12-31T11:30Z')
        for (const [zone, day] of [
            ['Pacific/Kiritimati', '2028-01-01'],
            ['Pacific/Pago_Pago', '2027-12-31'],
        ]) {
            inZone(zone, () => {
                expect(localDate(new Date(instant))).toBe(day)
                expect(dateOf(instant)).toBe(day)
                expect(shift(day, 1)).toBe(localDateAfter(1, new Date(instant)))
            })
        }
        inZone('America/New_York', () => {
            expect(reminderTime('2028-03-12', '02:30', 'local')).toBe(Date.parse('2028-03-12T07:30Z'))
            expect(reminderTime('2028-11-05', '01:30', 'local')).toBe(Date.parse('2028-11-05T05:30Z'))
            const beijing = Date.parse('2028-02-29T16:05Z')
            expect(dateOf(beijing, 'beijing')).toBe('2028-03-01')
            expect(clock(beijing, 'beijing')).toBe('00:05')
            expect(cycleFor('month', new Date(beijing))).toEqual({ start: '2028-02-01', end: '2028-03-01' })
            const original = i18n.global.locale.value
            try {
                i18n.global.locale.value = 'en-US'
                expect(weekdayLabel('2028-03-01')).toBe('Wed')
                expect(dayLabel('2028-03-01')).toBe('Wednesday, March 1, 2028')
            } finally {
                i18n.global.locale.value = original
            }
            for (const [start, end] of [
                ['2028-03-06', '2028-03-13'],
                ['2028-10-30', '2028-11-06'],
            ]) {
                const now = new Date(end + 'T00:05')
                expect(cycleFor('week', new Date(start + 'T23:55'))).toEqual({ start, end })
                expect(planWeek({ ...plan, start }, end)).toBe(2)
                expect(planned({ ...plan, start }, end)).toBe(true)
                expect(weeklyTotals([{ id: 'a', date: end, amount: 1 }], now).at(-1)).toMatchObject({
                    start: end,
                    amount: 1,
                })
            }
        })
    },
)

test(
    'a skipped local day remains a unique calendar date without delivering its alarm on the wrong day',
    { tag: ['@calendar.dates', '@logic'] },
    () => {
        inZone('Pacific/Apia', () => {
            const now = new Date('2011-12-29T13:00')
            const day = '2011-12-30'
            const days = daysInView(day, 'month')
            expect(days.filter((d) => d === day)).toHaveLength(1)
            expect(new Set(days).size).toBe(days.length)
            expect(weekdayIndex(day)).toBe(4)
            expect(localDateAfter(1, now)).toBe(day)
            expect(cycleFor('day', now).end).toBe(day)
            const rule: ReminderRule = {
                id: 'friday',
                kind: 'alarm',
                target: '',
                name: '',
                enabled: true,
                start: 0,
                zone: 'local',
                time: '10:00',
                repeat: 'once',
                date: day,
                weekdays: [],
                lead: 0,
            }
            expect(occurrence(rule, +now)).toBeUndefined()
            expect(occurrence({ ...rule, zone: 'beijing' }, +now)).toBe(Date.parse(day + 'T10:00+08:00'))
            expect(occurrence({ ...rule, date: '', repeat: 'weekly', weekdays: [5] }, +now)).toBe(
                Date.parse('2012-01-06T10:00'),
            )
        })
    },
)

test(
    'calendar dates keep Monday-first boundaries and clamp month navigation',
    { tag: ['@calendar', '@calendar.dates', '@logic'] },
    () => {
        expect(offsetMonth('2028-01-31', 1)).toBe('2028-02-29')
        expect(offsetMonth('2027-01-31', -1)).toBe('2026-12-31')
        expect(daysInView('2026-12-31', 'week')).toEqual([
            '2026-12-28',
            '2026-12-29',
            '2026-12-30',
            '2026-12-31',
            '2027-01-01',
            '2027-01-02',
            '2027-01-03',
        ])
        const days = daysInView('2026-08-08', 'month')
        expect(days).toHaveLength(42)
        expect(days[0]).toBe('2026-07-27')
        expect(days.at(-1)).toBe('2026-09-06')
        expect(weekdayIndex('2026-05-09')).toBe(5)
    },
)

test(
    'calendar projects one entry per dated task in active projects',
    { tag: ['@calendar', '@calendar.dates', '@logic'] },
    () => {
        const task = (id: string, dueDate: string | null, completed = false): ProjectTask => ({
            id,
            title: id,
            description: '',
            dueDate,
            completed,
        })
        const tasks = [
            task('first', '2026-12-09'),
            task('second', '2026-12-09'),
            task('later', '2026-12-11'),
            task('unscheduled', null),
            task('done', '2026-12-09', true),
        ]
        const projects: TodoProject[] = [
            { id: 'active', title: 'Active', archived: false, tasks },
            { id: 'archive', title: 'Archive', archived: true, tasks: [task('hidden', '2026-12-09')] },
        ]
        const entries = calendarEntries(projects)
        expect(entries.get('2026-12-09')?.map((entry) => entry.task.id)).toEqual(['first', 'second', 'done'])
        expect(entries.get('2026-12-11')?.map((entry) => entry.task.id)).toEqual(['later'])
        expect(entries.size).toBe(2)
    },
)

test(
    'moving and clearing the date leave task details alone',
    { tag: ['@calendar', '@todos', '@calendar.dates', '@logic'] },
    () => {
        const task: ProjectTask = {
            id: 'planned',
            title: '计划任务',
            description: '保留说明',
            dueDate: '2026-12-08',
            completed: false,
            plan: { checklist: [{ id: 'step', title: '保留清单', completed: false }], link: 'https://example.com' },
        }
        const moved = rescheduleTaskCommand('project', task, '2026-12-10')
        expect(moved).toMatchObject({ type: 'task.edit', dueDate: '2026-12-10', description: '保留说明' })
        expect(moved).not.toHaveProperty('plan')
        const cleared = editTaskCommand('project', task, null)
        expect(cleared.dueDate).toBeNull()
        expect(cleared).not.toHaveProperty('plan')
        expect(editTaskCommand('project', task, task.dueDate, [], null)).toMatchObject({
            dueDate: task.dueDate,
            plan: null,
        })
    },
)

test(
    'concurrent edits merge one visible date and report one conflict for competing moves',
    { tag: ['@calendar.dates', '@todos.editor', '@logic'] },
    () => {
        const task: ProjectTask = {
            id: 'current',
            title: '整理需求',
            description: '',
            completed: false,
            dueDate: '2026-12-08',
        }
        const base = editableTaskFields(task)
        expect(base.date).toBe('2026-12-08')
        const moved = editableTaskFields({ ...task, plan: undefined, dueDate: '2026-12-10' })
        const renamed = { ...base, title: '核对需求' }
        expect(mergeTaskFields(base, renamed, moved)).toEqual({
            merged: { ...renamed, date: moved.date },
            conflicts: [],
        })
        expect(mergeTaskFields(base, moved, moved).conflicts).toEqual([])
        expect(mergeTaskFields(base, { ...base, date: '2026-12-09' }, moved).conflicts).toEqual(['todos.taskDate'])
        expect(mergeTaskFields(base, { ...base, date: '' }, moved).conflicts).toEqual(['todos.taskDate'])
    },
)

test(
    'calendar labels match published dates and never infer holidays from weekends',
    { tag: ['@calendar', '@calendar.dates', '@logic'] },
    () => {
        expect(calendarLabels('2025-02-01').holiday).toEqual({ name: '春节', kind: 'off' })
        expect(calendarLabels('2026-05-09').holiday).toEqual({ name: '劳动节', kind: 'work' })
        expect(calendarLabels('2027-01-31').holiday).toEqual({ name: '春节', kind: 'work' })
        expect(calendarLabels('2026-05-10').holiday).toBeUndefined()
        expect(calendarLabels('2028-10-01').holiday).toBeUndefined()
        expect(calendarLabels('2026-04-05').term).toBeUndefined()
        expect(calendarLabels('2028-04-19').term).toBe('谷雨')
    },
)

test(
    'today tasks use one date for overdue, scheduled and future tasks',
    { tag: ['@todos', '@todo-agenda', '@home-tasks', '@calendar.dates', '@logic'] },
    () => {
        const today = '2026-12-10'
        const task: ProjectTask = {
            id: 'task',
            title: '计划任务',
            description: '',
            dueDate: '2026-12-11',
            completed: false,
            plan: { checklist: [], link: 'https://example.com' },
        }

        expect(todayTaskSection(task, today)).toBeUndefined()
        expect(todayTaskSection({ ...task, dueDate: today }, today)).toBe('scheduled')
        expect(todayTaskSection({ ...task, dueDate: '2026-12-08' }, today)).toBe('overdue')
        expect(todayTaskSection({ ...task, dueDate: null }, today)).toBeUndefined()
        expect(todayTaskSection({ ...task, completed: true }, today)).toBeUndefined()
    },
)
