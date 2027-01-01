import { t } from '../../localization'
import type {
    ProjectBoard,
    ProjectDetails,
    ProjectTodoCommand,
    ProjectTodosApi,
    TodoProject,
} from '../../contracts/project-todos'
import { withLocalTodoData } from './local-todo-storage'
import { inboxProjectId, inboxStoredTitle, localDate, sameTaskPlan } from './task-planning'

export const projectBoardLimit = 240 * 1024
const encoder = new TextEncoder()

export interface LocalProjectBoard extends ProjectBoard {
    lastSync?: { owner: string; cloudRevision: number; localRevision: number; fingerprint?: string }
}

export function projectBoardBytes({ revision, projects }: ProjectBoard) {
    return encoder.encode(JSON.stringify({ revision, projects })).byteLength
}

/** 生成线上和本机清单通用的项目或任务 ID。 */
export function createProjectTodoId() {
    if (crypto.randomUUID) return crypto.randomUUID()
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function findProject(projects: TodoProject[], id: string, createInbox = false) {
    const existing = projects.find((project) => project.id === id)
    if (existing) return existing
    if (id !== inboxProjectId || !createInbox) throw new Error(t('errors.project_not_found'))
    const inbox: TodoProject = { id, title: inboxStoredTitle, archived: false, tasks: [] }
    projects.push(inbox)
    return inbox
}

function replayedCreation(projects: TodoProject[], command: ProjectTodoCommand) {
    if (command.type === 'project.create') {
        const project = projects.find((item) => item.id === command.id)
        return (
            !!project &&
            project.title === command.title &&
            (project.description ?? '') === (command.description ?? '') &&
            (project.dueDate ?? null) === (command.dueDate ?? null)
        )
    }
    if (command.type !== 'task.create') return false
    const project = projects.find((item) => item.id === command.projectId)
    const task = project?.tasks.find((item) => item.id === command.id)
    return (
        !!task &&
        task.title === command.title &&
        task.description === (command.description ?? '') &&
        task.dueDate === (command.dueDate ?? null) &&
        sameTaskPlan(task.plan, command.plan)
    )
}

function appendCreatedTask(projects: TodoProject[], command: Extract<ProjectTodoCommand, { type: 'task.create' }>) {
    const project = findProject(projects, command.projectId, true)
    if (project.archived) throw new Error(t('errors.project_archived_tasks'))
    if (project.tasks.some((task) => task.id === command.id)) throw new Error(t('errors.task_already_added'))
    project.tasks.push({
        id: command.id,
        title: command.title,
        description: command.description ?? '',
        dueDate: command.dueDate ?? null,
        completed: false,
        ...(command.plan && { plan: command.plan }),
    })
    return true
}

type Completion = Extract<ProjectTodoCommand, { type: 'task.complete' }>

function completionDay(command: Completion) {
    return command.completed ? (command.completedOn ?? localDate()) : undefined
}

/** 在异步读写前固定完成日，预览、持久化和补传复用同一命令。 */
export function withCompletionDate(command: ProjectTodoCommand): ProjectTodoCommand {
    if (command.type !== 'task.complete') return command
    const completedOn = completionDay(command)
    if (completedOn === command.completedOn) return command
    const { type, projectId, id, completed } = command
    return { type, projectId, id, completed, ...(completed && { completedOn }) }
}

function changeTask(
    projects: TodoProject[],
    command: Exclude<Extract<ProjectTodoCommand, { projectId: string }>, { type: 'task.create' }>,
) {
    const project = findProject(projects, command.projectId, command.type === 'task.restore')
    if (project.archived) throw new Error(t('errors.project_archived_tasks'))
    const { tasks } = project
    const task = tasks.find(({ id }) => id === command.id)
    if (command.type === 'task.restore') {
        if (task) throw new Error(t('errors.task_already_exists'))
        tasks.splice(command.index, 0, command.task)
        return true
    }
    if (!task) throw new Error(t('errors.task_not_found'))
    switch (command.type) {
        case 'task.delete':
            tasks.splice(tasks.indexOf(task), 1)
            if (project.id === inboxProjectId && !tasks.length) projects.splice(projects.indexOf(project), 1)
            return true
        case 'task.edit': {
            const { title, description, dueDate } = command
            const plan = command.plan === undefined ? task.plan : (command.plan ?? undefined)
            const destination = command.destinationProjectId ?? project.id
            if (
                title === task.title &&
                description === task.description &&
                dueDate === task.dueDate &&
                destination === project.id &&
                sameTaskPlan(task.plan, plan)
            )
                return false
            if (destination !== project.id) {
                const target = findProject(projects, destination, true)
                if (target.archived) throw new Error(t('errors.project_archived_target'))
                if (target.tasks.some((item) => item.id === task.id))
                    throw new Error(t('errors.task_already_in_project'))
                tasks.splice(tasks.indexOf(task), 1)
                target.tasks.push(task)
                if (project.id === inboxProjectId && !tasks.length) projects.splice(projects.indexOf(project), 1)
            }
            Object.assign(task, { title, description, dueDate })
            if (plan) task.plan = plan
            else delete task.plan
            return true
        }
        case 'task.complete':
            if (task.completed === command.completed) return false
            task.completed = command.completed
            if (command.completed) task.completedOn = completionDay(command)
            else delete task.completedOn
            return true
        case 'task.reorder': {
            const slots = tasks.flatMap((item, index) => (item.completed === task.completed ? [index] : []))
            if (!Number.isInteger(command.index) || command.index < 0 || command.index >= slots.length)
                throw new Error(t('errors.task_position_invalid'))
            const from = slots.indexOf(tasks.indexOf(task))
            if (from === command.index) return false
            const ordered = slots.map((index) => tasks[index])
            ordered.splice(from, 1)
            ordered.splice(command.index, 0, task)
            slots.forEach((slot, index) => {
                tasks[slot] = ordered[index]
            })
            return true
        }
        case 'task.move': {
            const group = tasks.filter((candidate) => candidate.completed === task.completed)
            const neighbor = group[group.indexOf(task) + command.offset]
            if (!neighbor) return false
            const from = tasks.indexOf(task)
            const to = tasks.indexOf(neighbor)
            tasks[from] = neighbor
            tasks[to] = task
            return true
        }
    }
}

function applyProjectDetails(project: TodoProject, details: ProjectDetails) {
    if (details.description !== undefined) {
        if (details.description) project.description = details.description
        else delete project.description
    }
    if (details.dueDate !== undefined) {
        if (details.dueDate) project.dueDate = details.dueDate
        else delete project.dueDate
    }
}

// 预览和容量检查都在副本上操作。移动会改两个项目的数组，编辑只替换目标任务的字段。
export function previewProjectTodoCommand(base: TodoProject[], command: ProjectTodoCommand) {
    const projects = base.map((project) => {
        if (!('projectId' in command)) return project.id === command.id ? { ...project } : project
        if (project.id === command.projectId) {
            const tasks = project.tasks.map((task) => (task.id === command.id ? { ...task } : task))
            return { ...project, tasks }
        }
        if (command.type === 'task.edit' && project.id === command.destinationProjectId)
            return { ...project, tasks: [...project.tasks] }
        return project
    })
    if (applyProjectTodoCommand(projects, command)) return projects
}

function applyProjectTodoCommand(projects: TodoProject[], command: ProjectTodoCommand) {
    if (replayedCreation(projects, command)) return false
    if (command.type === 'task.create') return appendCreatedTask(projects, command)
    if ('projectId' in command) return changeTask(projects, command)
    if (command.id === inboxProjectId) throw new Error(t('errors.inbox_managed'))
    const project = projects.find(({ id }) => id === command.id)
    if (command.type === 'project.create') {
        if (project) throw new Error(t('errors.project_already_exists'))
        const created = { id: command.id, title: command.title, archived: false, tasks: [] }
        applyProjectDetails(created, command)
        projects.push(created)
        return true
    }
    if (!project) throw new Error(t('errors.project_not_found'))
    switch (command.type) {
        case 'project.edit':
            if (project.archived) throw new Error(t('errors.project_archived_edit'))
            if (
                project.title === command.title &&
                (command.description ?? project.description ?? '') === (project.description ?? '') &&
                (command.dueDate === undefined || command.dueDate === (project.dueDate ?? null))
            )
                return false
            project.title = command.title
            applyProjectDetails(project, command)
            return true
        case 'project.delete':
            projects.splice(projects.indexOf(project), 1)
            return true
        case 'project.archive':
            if (project.archived === command.archived) return false
            project.archived = command.archived
            return true
        case 'project.reorder': {
            if (project.archived) throw new Error(t('errors.project_archived_reorder'))
            const positions = projects.flatMap((candidate, index) =>
                candidate.archived || candidate.id === inboxProjectId ? [] : [index],
            )
            if (!Number.isInteger(command.index) || command.index < 0 || command.index >= positions.length) {
                throw new Error(t('errors.project_position_invalid'))
            }
            const ordered = positions.map((index) => projects[index])
            const from = ordered.indexOf(project)
            if (from === command.index) return false
            ordered.splice(from, 1)
            ordered.splice(command.index, 0, project)
            positions.forEach((position, index) => {
                projects[position] = ordered[index]
            })
            return true
        }
    }
}

export function validateWebBoard(value: LocalProjectBoard) {
    if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.projects))
        throw new Error('invalid_board')
    const ids = new Set<string>()
    for (const project of value.projects) {
        if (!project?.id || !project.title || ids.has(project.id) || !Array.isArray(project.tasks))
            throw new Error('invalid_project')
        ids.add(project.id)
        const seen = new Set<string>()
        for (const task of project.tasks) {
            if (!task?.id || !task.title || seen.has(task.id) || typeof task.completed !== 'boolean')
                throw new Error('invalid_task')
            seen.add(task.id)
        }
    }
}

function withBoard<T>(
    mode: 'readonly' | 'readwrite',
    useBoard: (board: LocalProjectBoard, persist: (board: LocalProjectBoard) => void) => T,
) {
    return withLocalTodoData<LocalProjectBoard, T>('local', { revision: 0, projects: [] }, mode, useBoard)
}

export function saveLocalProjectBoard(
    board: LocalProjectBoard,
    revision: number,
    command: ProjectTodoCommand,
    enforceLimit = true,
) {
    if (revision !== board.revision) {
        return { status: replayedCreation(board.projects, command) ? ('saved' as const) : ('conflict' as const), board }
    }
    const projects = previewProjectTodoCommand(board.projects, command)
    if (projects) {
        const next = { revision: revision + 1, projects }
        if (enforceLimit) {
            const size = projectBoardBytes(next)
            if (size > projectBoardLimit && size > projectBoardBytes(board)) throw new Error(t('todos.localCapacity'))
        }
        Object.assign(board, next)
    }
    return { status: 'saved' as const, board }
}

export const localProjectTodos: ProjectTodosApi = {
    load: () => withBoard('readonly', (board) => board),
    save: (revision, command) =>
        withBoard('readwrite', (board, persist) => {
            // 在同一事务中读取版本并写入，避免多个窗口覆盖彼此的修改。
            const previousRevision = board.revision
            const result = saveLocalProjectBoard(board, revision, command)
            if (board.revision !== previousRevision) persist(board)
            return result
        }),
}

/** The local revision and sync baseline also record unsent changes across restarts. */
export function saveOwnedProjectCommand(
    owner: string,
    revision: number,
    command: ProjectTodoCommand,
    isCurrent: () => boolean,
) {
    return withBoard('readwrite', (board, persist) => {
        if (!isCurrent() || board.lastSync?.owner !== owner || board.revision !== revision) return
        const result = saveLocalProjectBoard(board, revision, command)
        if (board.revision !== revision) persist(board)
        return { ...result, pendingSync: true as const }
    })
}

export const readLocalProjectBoard = () => withBoard('readonly', (board) => board)

export function recordProjectUpload(
    uploaded: LocalProjectBoard,
    cloud: ProjectBoard,
    owner: string,
    fingerprint: string | undefined,
    isCurrent: () => boolean,
) {
    return withBoard('readwrite', (board, persist) => {
        const previous = uploaded.lastSync
        const baseline = board.lastSync
        // Advance the baseline while retaining local writes made during the request.
        if (
            !isCurrent() ||
            board.revision <= uploaded.revision ||
            !previous ||
            !baseline ||
            baseline.owner !== owner ||
            baseline.cloudRevision !== previous.cloudRevision ||
            baseline.localRevision !== previous.localRevision
        )
            return
        persist({
            ...board,
            lastSync: { owner, cloudRevision: cloud.revision, localRevision: uploaded.revision, fingerprint },
        })
        return true
    })
}

/** 在同一事务中验证版本并更新本机清单及其云端同步记录。 */
export function mirrorProjectBoard(
    expectedRevision: number,
    cloud: ProjectBoard,
    owner: string,
    fingerprint: string | undefined,
    isCurrent: () => boolean,
) {
    return withBoard('readwrite', (board, persist) => {
        if (!isCurrent() || board.revision !== expectedRevision) return
        const revision = board.revision + 1
        const next: LocalProjectBoard = {
            revision,
            projects: cloud.projects,
            lastSync: { owner, cloudRevision: cloud.revision, localRevision: revision, fingerprint },
        }
        persist(next)
        return next
    })
}
