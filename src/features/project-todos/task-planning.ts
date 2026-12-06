import type { ProjectTask, ProjectTodoCommand, TaskPlan, TodoProject } from '../../contracts/project-todos'

// 保留在现有项目快照内，避免收件箱在同步时成为独立的数据副本。
export const inboxProjectId = '00000000-0000-4000-8000-000000000001'
export const inboxTitle = '收件箱'
export const checklistLimit = 30
export const taskLinkLimit = 1000

export function taskLink(value: string | null | undefined) {
  if (!value || value.length > taskLinkLimit || !/^https?:\/\/\S+$/i.test(value)) return
  const url = URL.parse(value)
  if (url?.hostname && !url.username && !url.password && (url.protocol === 'https:' || url.protocol === 'http:')) return value
}

export function localDate(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function taskPlan(date: TaskPlan['date'], checklist: TaskPlan['checklist'], link: TaskPlan['link']) {
  if (!date && !checklist.length && !link) return null
  return { date, checklist: checklist.map(({ id, title, completed }) => ({ id, title, completed })), link }
}

export function editTaskCommand(projectId: string, task: ProjectTask, changes: Partial<Pick<ProjectTask, 'title' | 'description' | 'dueDate'>> = {}) {
  const { id, title, description, dueDate } = { ...task, ...changes }
  return { type: 'task.edit', projectId, id, title, description, dueDate } satisfies ProjectTodoCommand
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
