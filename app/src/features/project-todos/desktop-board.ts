import { shallowRef } from 'vue'
import type { Workspace, Space } from '../../shared/workspace'
import type {
    ProjectBoard,
    ProjectTodoCommand,
    ProjectTodosApi,
    ProjectTask,
    TodoArchivePage,
    TodoArchiveQuery,
    TodoArchiveScope,
    TodoArchiveStats,
} from '../../contracts/project-todos'
import { t } from '../../localization'
import { saveLocalProjectBoard, withCompletionDate } from './local-project-todos'

type TaskChange = Extract<ProjectTodoCommand, { type: 'task.complete' | 'task.edit' }>

export function isSingleTaskChange(command: ProjectTodoCommand): command is TaskChange {
    return (
        command.type === 'task.complete' ||
        (command.type === 'task.edit' && (command.destinationProjectId ?? command.projectId) === command.projectId)
    )
}

// Both commands replace fields on one task. A changed plan is replaced as a whole.
function copyForTask(base: ProjectBoard, command: TaskChange) {
    const projects = base.projects.map((project) =>
        project.id === command.projectId
            ? { ...project, tasks: project.tasks.map((task) => (task.id === command.id ? { ...task } : task)) }
            : project,
    )
    return { ...base, projects }
}

export function createDesktopBoard(workspace: Workspace) {
    const { ready } = workspace
    const completed = shallowRef<{ id: string }>()
    async function signIn(owner: string, isCurrent: () => boolean) {
        const [origin, user] = JSON.parse(owner) as [string, string]
        const selected = await workspace.ready().catch(() => undefined)
        if (!isCurrent() || selected?.owner === owner) return
        // Native selection verifies the session and creates an isolated space on first login.
        await workspace.select('account', { origin, user })
    }
    function modified() {
        workspace.changed.value++
        workspace.edited.value++
    }
    let checked = ''
    async function archive(scope: TodoArchiveScope | 'automatic', selected?: Space) {
        const space = selected ?? (await ready())
        const archived = await workspace.run<number>('archive', { scope, operation: crypto.randomUUID() }, space)
        if (archived) modified()
        return archived
    }
    async function checkDate(force = false) {
        const space = await ready()
        const key = space.lease + new Date().toISOString().slice(0, 10)
        if (!force && checked === key) return
        while ((await archive('automatic', space)) === 100) {
            /* Commit large backlogs in batches. */
        }
        checked = key
        if (space.settings.automaticBackup) {
            try {
                await workspace.run('maintain', {}, space)
            } catch (cause) {
                if (space === workspace.current.value)
                    workspace.problem.value = cause instanceof Error ? cause.message : t('todos.localWriteFailed')
            }
        }
    }
    async function restore(id: string) {
        await workspace.run('restore', { id, operation: crypto.randomUUID() }, await ready())
        modified()
    }
    const list = async (query: TodoArchiveQuery) => workspace.run<TodoArchivePage>('history', { query }, await ready())
    const stats = async () => workspace.run<TodoArchiveStats>('stats', {}, await ready())
    const detail = async (id: string) => workspace.run<ProjectTask>('detail', { id }, await ready())
    async function saveInSpace(
        space: Space,
        revision: number,
        command: ProjectTodoCommand,
        operation: string,
        valid: () => boolean,
        view?: { base: ProjectBoard; preview?: (projects: ProjectBoard['projects']) => void },
    ): ReturnType<ProjectTodosApi['save']> {
        const change = withCompletionDate(command)
        const single = isSingleTaskChange(change)
        const board =
            view && single ? copyForTask(view.base, change) : await workspace.run<ProjectBoard>('board', {}, space)
        const previous = board.revision
        const result = saveLocalProjectBoard(board, revision, change, false)
        if (!valid() || space !== workspace.current.value) throw new Error(t('todos.sessionChanged'))
        if (previous === board.revision) {
            // An unchanged edit has no write to check the approved version against.
            if (view && single && change.type === 'task.edit') {
                const current = await workspace.run<ProjectBoard>('board', {}, space)
                if (!valid()) throw new Error(t('todos.sessionChanged'))
                if (current.revision !== revision) return { status: 'conflict', board: current }
            }
            return result
        }
        view?.preview?.(board.projects)
        const fields = { expected: previous, command: change, operation }
        try {
            await workspace.run('save', single ? fields : { ...fields, board }, space)
            modified()
            if (space === workspace.current.value && change.type === 'task.complete' && change.completed)
                completed.value = { id: change.id }
        } catch (error) {
            if ((error as { code?: string })?.code !== 'conflict') throw error
            return { status: 'conflict', board: await workspace.run<ProjectBoard>('board', {}, space) }
        }
        return result
    }
    const api: ProjectTodosApi = {
        async load() {
            const space = await ready()
            await checkDate()
            return workspace.run<ProjectBoard>('board', {}, space)
        },
        async save(revision, command) {
            return saveInSpace(await ready(), revision, command, crypto.randomUUID(), () => true)
        },
    }
    return { api, saveInSpace, completed, signIn, ready, list, stats, detail, archive, restore, checkDate }
}
