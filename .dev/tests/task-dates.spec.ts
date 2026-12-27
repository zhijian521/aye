import { expect, test } from '@playwright/test'

import type { ProjectTask, TodoProject } from '../../app/src/contracts/project-todos'
import { calendarLabels } from '../../app/src/features/project-todos/calendar/calendar-labels'
import {
    calendarEntries,
    daysInView,
    offsetMonth,
    weekdayIndex,
} from '../../app/src/features/project-todos/calendar/calendar-model'
import { editableTaskFields, mergeTaskFields } from '../../app/src/features/project-todos/task-editor'
import {
    editTaskCommand,
    rescheduleTaskCommand,
    todayTaskSection,
} from '../../app/src/features/project-todos/task-planning'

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
