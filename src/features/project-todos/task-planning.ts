import { t } from '../../localization'
import { onMounted, onUnmounted, shallowRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TaskPlan, TodoProject } from '../../contracts/project-todos'

// 未归类任务保留在现有项目快照内，继续使用原有同步协议。
export const inboxProjectId = '00000000-0000-4000-8000-000000000001'
export const inboxStoredTitle = '收件箱' // 账号服务按保留 ID 与标题校验，不参与界面显示。
export const taskCaptureTitleKeys = {
    today: 'todos.addTask',
    upcoming: 'todos.addTask',
    inbox: 'todos.addTask',
} as const
export const checklistLimit = 30
export const taskLinkLimit = 1000

export function projectDisplayName(project: Pick<TodoProject, 'id' | 'title'>) {
    return project.id === inboxProjectId ? t('todos.inbox') : project.title
}

export function todayTaskSection(task: ProjectTask, today: string) {
    if (task.completed) return
    const date = task.dueDate
    if (date && date < today) return 'overdue'
    if (date === today) return 'scheduled'
}

export function useTaskClock() {
    const now = shallowRef(new Date())
    const update = () => {
        now.value = new Date()
    }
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
    if (url?.hostname && !url.username && !url.password && (url.protocol === 'https:' || url.protocol === 'http:'))
        return value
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

export function taskPlan(checklist: TaskPlan['checklist'], link: TaskPlan['link']) {
    if (!checklist.length && !link) return null
    return { checklist: checklist.map(({ id, title, completed }) => ({ id, title, completed })), link }
}

export function editTaskCommand(
    projectId: string,
    task: ProjectTask,
    date: string | null,
    checklist = task.plan?.checklist ?? [],
    link = task.plan?.link ?? null,
) {
    const plan = taskPlan(checklist, link)
    const planChanged =
        JSON.stringify(taskPlanContent(plan ?? undefined)) !== JSON.stringify(taskPlanContent(task.plan))
    return {
        type: 'task.edit',
        projectId,
        id: task.id,
        title: task.title,
        description: task.description,
        dueDate: date,
        ...(planChanged && { plan }),
    } satisfies ProjectTodoCommand
}

export function rescheduleTaskCommand(projectId: string, task: ProjectTask, date: string) {
    return editTaskCommand(projectId, task, date)
}

export function taskPlanContent(plan: TaskPlan | undefined) {
    return plan && [plan.checklist.map((item) => [item.id, item.title, item.completed]), plan.link]
}

export function planProgress(task: ProjectTask) {
    const checklist = task.plan?.checklist
    if (checklist?.length) return `${checklist.filter((item) => item.completed).length}/${checklist.length}`
}
