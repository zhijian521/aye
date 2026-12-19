import { expect, test } from '@playwright/test'

import type { ProjectTask, TodoProject } from '../src/contracts/project-todos'
import { calendarLabels } from '../src/features/project-todos/calendar/calendar-labels'
import { calendarEntries, daysInView, offsetMonth, weekdayIndex } from '../src/features/project-todos/calendar/calendar-model'
import { rescheduleTaskCommand, todayTaskSection } from '../src/features/project-todos/task-planning'

test('calendar dates keep Monday-first boundaries and clamp month navigation', { tag: ['@calendar', '@calendar.dates'] }, () => {
  expect(offsetMonth('2028-01-31', 1)).toBe('2028-02-29')
  expect(offsetMonth('2027-01-31', -1)).toBe('2026-12-31')
  expect(daysInView('2026-12-31', 'week')).toEqual([
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
  ])
  const days = daysInView('2026-08-08', 'month')
  expect(days).toHaveLength(42)
  expect(days[0]).toBe('2026-07-27')
  expect(days.at(-1)).toBe('2026-09-06')
  expect(weekdayIndex('2026-05-09')).toBe(5)
})

test('calendar projects one actionable entry per task and keeps deadlines separate', { tag: ['@calendar', '@calendar.dates'] }, () => {
  const task = (id: string, dueDate: string | null, date: string | null, completed = false): ProjectTask => ({
    id, title: id, description: '', dueDate, plan: { date, checklist: [], link: null }, completed,
  })
  const tasks = [task('plan', '2026-12-11', '2026-12-09'), task('both', '2026-12-09', '2026-12-09'),
    task('deadline', '2026-12-11', null), task('unscheduled', null, null), task('done', null, '2026-12-09', true)]
  const projects: TodoProject[] = [
    { id: 'active', title: 'Active', archived: false, tasks },
    { id: 'archive', title: 'Archive', archived: true, tasks: [task('hidden', null, '2026-12-09')] },
  ]
  const entries = calendarEntries(projects)
  expect(entries.get('2026-12-09')?.map(entry => entry.task.id)).toEqual(['plan', 'both', 'done'])
  expect(entries.get('2026-12-11')?.map(entry => [entry.kind, entry.task.id])).toEqual([['task', 'deadline'], ['deadline', 'plan']])
})

test('rescheduling preserves a separate deadline and task plan details', { tag: ['@calendar', '@todos', '@calendar.dates'] }, () => {
  const planned: ProjectTask = {
    id: 'planned', title: '计划任务', description: '保留说明', dueDate: '2026-12-11', completed: false,
    plan: { date: '2026-12-08', checklist: [{ id: 'step', title: '保留清单', completed: false }], link: 'https://example.com' },
  }
  expect(rescheduleTaskCommand('project', planned, '2026-12-10')).toMatchObject({
    type: 'task.edit', projectId: 'project', id: 'planned', description: '保留说明', dueDate: '2026-12-11',
    plan: { date: '2026-12-10', checklist: [{ id: 'step', title: '保留清单', completed: false }], link: 'https://example.com' },
  })

  const deadlineOnly: ProjectTask = { id: 'deadline', title: '截止任务', description: '', dueDate: '2026-12-08', completed: false }
  expect(rescheduleTaskCommand('project', deadlineOnly, '2026-12-10')).toMatchObject({
    type: 'task.edit', dueDate: '2026-12-10',
  })
})

test('rescheduling an undated plan moves the deadline and leaves the plan untouched', { tag: ['@calendar', '@todos', '@calendar.dates'] }, () => {
  const undated: ProjectTask = {
    id: 'undated', title: '清单任务', description: '', dueDate: '2026-12-08', completed: false,
    plan: { date: null, checklist: [{ id: 'step', title: '保留清单', completed: false }], link: null },
  }
  const command = rescheduleTaskCommand('project', undated, '2026-12-10')
  expect(command).toMatchObject({ type: 'task.edit', id: 'undated', dueDate: '2026-12-10' })
  expect(command).not.toHaveProperty('plan')
})

test('calendar labels match published dates and never infer holidays from weekends', { tag: ['@calendar', '@calendar.dates'] }, () => {
  expect(calendarLabels('2025-02-01').holiday).toEqual({ name: '春节', kind: 'off' })
  expect(calendarLabels('2026-05-09').holiday).toEqual({ name: '劳动节', kind: 'work' })
  expect(calendarLabels('2027-01-31').holiday).toEqual({ name: '春节', kind: 'work' })
  expect(calendarLabels('2026-05-10').holiday).toBeUndefined()
  expect(calendarLabels('2028-10-01').holiday).toBeUndefined()
  expect(calendarLabels('2026-04-05').term).toBeUndefined()
  expect(calendarLabels('2028-04-19').term).toBe('谷雨')
})

test('today tasks prioritize overdue deadlines and exclude future or completed tasks', { tag: ['@todos', '@todo-agenda', '@home-tasks', '@calendar.dates'] }, () => {
  const today = '2026-12-10'
  const task: ProjectTask = {
    id: 'task', title: '计划任务', description: '', dueDate: '2026-12-11', completed: false,
    plan: { date: '2026-12-09', checklist: [], link: null },
  }

  expect(todayTaskSection(task, today)).toBe('scheduled')
  expect(todayTaskSection({ ...task, dueDate: '2026-12-08' }, today)).toBe('overdue')
  expect(todayTaskSection({ ...task, plan: undefined, dueDate: today }, today)).toBe('scheduled')
  expect(todayTaskSection({ ...task, plan: undefined }, today)).toBeUndefined()
  expect(todayTaskSection({ ...task, dueDate: null, plan: undefined }, today)).toBeUndefined()
  expect(todayTaskSection({ ...task, completed: true }, today)).toBeUndefined()
})
