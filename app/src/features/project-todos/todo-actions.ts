import type { ProjectBoard, ProjectTask, ProjectTodoCommand } from '../../contracts/project-todos'
import type { WorkItem, ToolCall } from '../../contracts/workbench-tools'
import type { Space } from '../../shared/workspace'
import type { ProjectTodosSync } from './project-todos-sync'
import { withCompletionDate } from './local-project-todos'
import { inboxProjectId, projectDisplayName, editTaskCommand, sameTaskPlan } from './task-planning'
import { validDate } from '../../shared/calendar-date'

function checkDate(value: unknown) {
    if (value === null) return ''
    if (!validDate(value)) throw new Error()
    return value
}

function row(kind: WorkItem['kind'], projectId: string, id: string, title: string, date: string): WorkItem {
    return { kind, projectId, id, title, date, operation: crypto.randomUUID(), included: true, status: 'preview' }
}

export async function prepareTodoActions(
    sync: Pick<ProjectTodosSync, 'workspace' | 'desktopBoard'>,
    space: Space,
    call: ToolCall,
    valid: () => boolean,
) {
    const { workspace, desktopBoard } = sync
    if (!workspace || !desktopBoard || !valid()) throw new Error()
    const board = await workspace.run<ProjectBoard>('board', {}, space)
    if (!valid()) throw new Error()
    const active = board.projects.filter((p) => !p.archived)
    const projects = [
        { value: inboxProjectId, label: projectDisplayName({ id: inboxProjectId, title: '' }) },
        ...active.filter((p) => p.id !== inboxProjectId).map((p) => ({ value: p.id, label: projectDisplayName(p) })),
    ]
    const { name, args } = call
    let items: WorkItem[]
    let command: (item: WorkItem) => ProjectTodoCommand
    let approved: ProjectTask | undefined
    if (name === 'create_tasks') {
        if (!Array.isArray(args.tasks) || !args.tasks.length || args.tasks.length > 10) throw new Error()
        items = args.tasks.map((value) => {
            const { title, projectId, dueDate } = value
            const project = projectId === null ? inboxProjectId : projectId
            if (
                typeof title !== 'string' ||
                !title.trim() ||
                title.length > 80 ||
                !projects.some((p) => p.value === project)
            )
                throw new Error()
            return row('create', project, crypto.randomUUID(), title.trim(), checkDate(dueDate))
        })
        command = (item) => ({
            type: 'task.create',
            projectId: item.projectId,
            id: item.id,
            title: item.title.trim(),
            dueDate: item.date || undefined,
        })
    } else {
        const project = active.find((p) => p.id === args.projectId)
        const task = project?.tasks.find((t) => t.id === args.taskId)
        if (!project || !task || task.completed) throw new Error()
        approved = task
        const projectId = project.id
        if (name === 'complete_task') {
            items = [row('complete', projectId, task.id, task.title, task.dueDate ?? '')]
            // 审批可能跨日。首次提交时确定日期，重试沿用同一操作的内容。
            let completion: ProjectTodoCommand | undefined
            command = () =>
                (completion ??= withCompletionDate({ type: 'task.complete', id: task.id, projectId, completed: true }))
        } else if (name === 'reschedule_task') {
            items = [row('reschedule', projectId, task.id, task.title, checkDate(args.dueDate))]
            command = (item) => editTaskCommand(projectId, task, item.date || null)
        } else throw new Error()
    }
    let revision = board.revision
    async function save(item: WorkItem) {
        if (
            !valid() ||
            !item.title.trim() ||
            item.title.length > 80 ||
            (item.date && !validDate(item.date)) ||
            !projects.some((p) => p.value === item.projectId)
        )
            throw new Error()
        const change = command(item)
        try {
            // 完成和改期复用审批快照。批量新建仍逐项读取最新清单。
            const result = await desktopBoard!.saveInSpace(
                space,
                revision,
                change,
                item.operation,
                valid,
                change.type === 'task.create' ? undefined : { base: board },
            )
            if (result.status === 'conflict') {
                item.status = 'conflict'
                return
            }
            const changed = result.board.revision !== revision
            revision = result.board.revision
            item.status = changed && space.owner && space.settings.todos ? 'pending' : 'saved'
        } catch {
            const fresh = valid()
                ? await workspace!.run<ProjectBoard>('board', {}, space).catch(() => undefined)
                : undefined
            if (!fresh || !valid()) {
                item.status = 'uncertain'
                return
            }
            const task = fresh.projects.find((p) => p.id === item.projectId)?.tasks.find((t) => t.id === item.id)
            const next = fresh.revision === revision + 1
            let saved = false
            if (task && change.type === 'task.create') {
                saved = task.title === item.title.trim() && task.dueDate === (item.date || null)
            } else if (task && next && change.type === 'task.complete') {
                saved = task.completed && task.completedOn === change.completedOn
            } else if (task && next && change.type === 'task.edit' && approved) {
                saved =
                    !task.completed &&
                    task.title === change.title &&
                    task.description === change.description &&
                    task.dueDate === change.dueDate &&
                    sameTaskPlan(task.plan, approved.plan)
            }
            if (saved) {
                workspace!.changed.value++
                workspace!.edited.value++
                item.status = space.owner && space.settings.todos ? 'pending' : 'saved'
                if (next) revision = fresh.revision
            } else item.status = fresh.revision === revision ? 'failed' : 'conflict'
        }
    }
    return { items, projects, save }
}
