import { expect, test } from '@playwright/test'

import type { ProjectTask, TodoProject } from '../src/contracts/project-todos'
import { calendarLabels } from '../src/features/project-todos/calendar/calendar-labels'
import { calendarEntries, daysInView, offsetMonth, weekdayIndex } from '../src/features/project-todos/calendar/calendar-model'
import { editableTaskFields, mergeTaskFields } from '../src/features/project-todos/task-editor'
import { editTaskCommand, rescheduleTaskCommand, todayTaskSection } from '../src/features/project-todos/task-planning'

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

test('calendar projects one actionable entry per task using the legacy plan date first', { tag: ['@calendar', '@calendar.dates'] }, () => {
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
  expect(entries.get('2026-12-11')?.map(entry => entry.task.id)).toEqual(['deadline'])
  expect(entries.size).toBe(2)
})

test('rescheduling merges legacy dates while preserving task details', { tag: ['@calendar', '@todos', '@calendar.dates'] }, () => {
  const planned: ProjectTask = {
    id: 'planned', title: '计划任务', description: '保留说明', dueDate: '2026-12-11', completed: false,
    plan: { date: '2026-12-08', checklist: [{ id: 'step', title: '保留清单', completed: false }], link: 'https://example.com' },
  }
  expect(rescheduleTaskCommand('project', planned, '2026-12-10')).toMatchObject({
    type: 'task.edit', projectId: 'project', id: 'planned', description: '保留说明', dueDate: '2026-12-10',
    plan: { date: null, checklist: [{ id: 'step', title: '保留清单', completed: false }], link: 'https://example.com' },
  })

  const unchanged = editTaskCommand('project', planned, '2026-12-08')
  expect(unchanged.dueDate).toBe('2026-12-11')
  expect(unchanged).not.toHaveProperty('plan')
  expect(editTaskCommand('project', planned, null)).toMatchObject({
    dueDate: null, plan: { date: null, checklist: planned.plan?.checklist, link: planned.plan?.link },
  })
  const planOnly = { ...planned, dueDate: null, plan: { date: '2026-12-08', checklist: [], link: null } }
  expect(rescheduleTaskCommand('project', planOnly, '2026-12-10')).toMatchObject({ dueDate: '2026-12-10', plan: null })
  expect(editTaskCommand('project', planOnly, null)).toMatchObject({ dueDate: null, plan: null })

  const deadlineOnly: ProjectTask = { id: 'deadline', title: '截止任务', description: '', dueDate: '2026-12-08', completed: false }
  expect(rescheduleTaskCommand('project', deadlineOnly, '2026-12-10')).toMatchObject({
    type: 'task.edit', dueDate: '2026-12-10',
  })
})

test('concurrent edits merge one visible date and report one conflict for competing moves', { tag: ['@calendar.dates', '@todos.editor'] }, () => {
  const task: ProjectTask = {
    id: 'legacy', title: '整理需求', description: '', completed: false, dueDate: '2026-12-11',
    plan: { date: '2026-12-08', checklist: [], link: null },
  }
  const base = editableTaskFields(task)
  expect(base.date).toBe('2026-12-08')
  const moved = editableTaskFields({ ...task, plan: undefined, dueDate: '2026-12-10' })
  const renamed = { ...base, title: '核对需求' }
  expect(mergeTaskFields(base, renamed, moved)).toEqual({ merged: { ...renamed, date: moved.date }, conflicts: [] })
  expect(mergeTaskFields(base, moved, moved).conflicts).toEqual([])
  expect(mergeTaskFields(base, { ...base, date: '2026-12-09' }, moved).conflicts).toEqual(['todos.taskDate'])
  expect(mergeTaskFields(base, { ...base, date: '' }, moved).conflicts).toEqual(['todos.taskDate'])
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

test('today tasks use one date for overdue, scheduled and future tasks', { tag: ['@todos', '@todo-agenda', '@home-tasks', '@calendar.dates'] }, () => {
  const today = '2026-12-10'
  const task: ProjectTask = {
    id: 'task', title: '计划任务', description: '', dueDate: '2026-12-11', completed: false,
    plan: { date: '2026-12-09', checklist: [], link: null },
  }

  expect(todayTaskSection(task, today)).toBe('overdue')
  const future = { date: '2026-12-11', checklist: [], link: null }
  expect(todayTaskSection({ ...task, dueDate: today, plan: future }, today)).toBeUndefined()
  expect(todayTaskSection({ ...task, dueDate: '2026-12-08', plan: future }, today)).toBeUndefined()
  expect(todayTaskSection({ ...task, dueDate: '2026-12-08', plan: { ...future, date: today } }, today)).toBe('scheduled')
  expect(todayTaskSection({ ...task, dueDate: '2026-12-08' }, today)).toBe('overdue')
  expect(todayTaskSection({ ...task, plan: undefined, dueDate: today }, today)).toBe('scheduled')
  expect(todayTaskSection({ ...task, plan: undefined }, today)).toBeUndefined()
  expect(todayTaskSection({ ...task, dueDate: null, plan: undefined }, today)).toBeUndefined()
  expect(todayTaskSection({ ...task, completed: true }, today)).toBeUndefined()
})
