import { t } from '../../localization'
import { inject, onScopeDispose, provide, shallowRef, watch, type InjectionKey, type Ref } from 'vue'
import { localDate, offsetDay } from '../../shared/calendar-date'

import type { ProjectTask, ProjectTodoCommand, TaskPlan, TodoProject } from '../../contracts/project-todos'

// 未归类任务保留在现有项目快照内，继续使用原有同步协议。
export const inboxProjectId = '00000000-0000-4000-8000-000000000001'
export const inboxStoredTitle = '收件箱' // 账号服务按保留 ID 与标题校验，不参与界面显示。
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

const taskClock: InjectionKey<Ref<Date>> = Symbol('taskClock')

export function provideTaskClock(time: Readonly<Ref<number>>) {
    const now = shallowRef(new Date())
    let timer: ReturnType<typeof setTimeout>
    function update() {
        clearTimeout(timer)
        const date = new Date()
        now.value = date
        const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
        timer = setTimeout(update, midnight.getTime() - date.getTime() + 50)
    }
    // Update habit progress before the reminder scheduler checks which sources are still due.
    watch(
        () => {
            const date = new Date(time.value)
            return localDate(date) + '/' + date.getHours() + '/' + date.getTimezoneOffset()
        },
        update,
        { immediate: true, flush: 'sync' },
    )
    onScopeDispose(() => clearTimeout(timer))
    provide(taskClock, now)
    return now
}

export function useTaskClock() {
    const now = inject(taskClock)!
    now.value = new Date()
    return now
}

export function taskLink(value: string | null | undefined) {
    if (!value || value.length > taskLinkLimit || !/^https?:\/\/\S+$/i.test(value)) return
    const url = URL.parse(value)
    if (url?.hostname && !url.username && !url.password && (url.protocol === 'https:' || url.protocol === 'http:'))
        return value
}

export { localDate }

export function localDateAfter(days: number, from = new Date()) {
    return offsetDay(localDate(from), days)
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
    const planChanged = !sameTaskPlan(plan ?? undefined, task.plan)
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

export function sameTaskPlan(left?: TaskPlan, right?: TaskPlan) {
    return left === right || JSON.stringify(taskPlanContent(left)) === JSON.stringify(taskPlanContent(right))
}

export function planProgress(task: ProjectTask) {
    const checklist = task.plan?.checklist
    if (checklist?.length) return `${checklist.filter((item) => item.completed).length}/${checklist.length}`
}
