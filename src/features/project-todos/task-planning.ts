import { t } from '../../localization'
import { onMounted, onUnmounted, shallowRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TaskPlan, TodoProject } from '../../contracts/project-todos'

// 未归类任务保留在现有项目快照内，继续使用原有同步协议。
export const inboxProjectId = '00000000-0000-4000-8000-000000000001'
export const inboxStoredTitle = '收件箱' // 账号服务按保留 ID 与标题校验，不参与界面显示。
export const taskCaptureTitleKeys = { today: 'todos.addTask', upcoming: 'todos.addPlan', inbox: 'todos.addTask' } as const
export const checklistLimit = 30
export const taskLinkLimit = 1000

export function projectDisplayName(project: Pick<TodoProject, 'id' | 'title'>) {
  return project.id === inboxProjectId ? t('todos.inbox') : project.title
}

// 待办视图与首页共用归类规则。已过截止日的未完成任务优先归入逾期。
export function todayTaskSection(task: ProjectTask, today: string) {
  if (task.completed) return
  if (task.dueDate && task.dueDate < today) return 'overdue'
  if (task.dueDate === today || (task.plan?.date && task.plan.date <= today)) return 'scheduled'
}

export function useTaskClock() {
  const now = shallowRef(new Date())
  const update = () => { now.value = new Date() }
  let timer: ReturnType<typeof setInterval>
  onMounted(() => {
    timer = setInterval(update, 30_000)
    window.addEventListener('focus', update)
  })
  onUnmounted(() => {
    clearInterval(timer)
    window.removeEventListener('focus', update)
  })
  return now
}

export function taskLink(value: string | null | undefined) {
  if (!value || value.length > taskLinkLimit || !/^https?:\/\/\S+$/i.test(value)) return
  const url = URL.parse(value)
  if (url?.hostname && !url.username && !url.password && (url.protocol === 'https:' || url.protocol === 'http:')) return value
}

export function localDate(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function localDateAfter(days: number, from = new Date()) {
  const date = new Date(from)
  date.setDate(date.getDate() + days)
  return localDate(date)
}

export function taskPlan(date: TaskPlan['date'], checklist: TaskPlan['checklist'], link: TaskPlan['link']) {
  if (!date && !checklist.length && !link) return null
  return { date, checklist: checklist.map(({ id, title, completed }) => ({ id, title, completed })), link }
}

export function editTaskCommand(projectId: string, task: ProjectTask, changes: Partial<Pick<ProjectTask, 'title' | 'description' | 'dueDate'>> = {}) {
  const { id, title, description, dueDate } = { ...task, ...changes }
  return { type: 'task.edit', projectId, id, title, description, dueDate } satisfies ProjectTodoCommand
}

/** 按日历显示日期改期：有计划日时只改计划日；否则改截止日，命令不带 plan，服务端会保留原有检查清单和链接。 */
export function rescheduleTaskCommand(projectId: string, task: ProjectTask, date: string) {
  if (task.plan?.date) {
    return { ...editTaskCommand(projectId, task), plan: { ...task.plan, date } } satisfies ProjectTodoCommand
  }
  return editTaskCommand(projectId, task, { dueDate: date })
}

export function taskPlanContent(plan: TaskPlan | undefined) {
  return plan && [plan.date, plan.checklist.map(item => [item.id, item.title, item.completed]), plan.link]
}

export function needsPlanning(projects: TodoProject[]) {
  return projects.some(project => project.id === inboxProjectId || project.tasks.some(task => task.plan))
}

export function planProgress(task: ProjectTask) {
  const checklist = task.plan?.checklist
  if (checklist?.length) return `${checklist.filter(item => item.completed).length}/${checklist.length}`
}
