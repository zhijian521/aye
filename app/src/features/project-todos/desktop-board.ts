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
    async function writeHistory(fields: { scope: TodoArchiveScope } | { id: string }, expected: number | undefined) {
        if (expected === undefined) throw new Error(t('syncSettings.listChanged'))
        const space = await ready()
        const op = 'id' in fields ? 'restore' : 'archive'
        const request = { ...fields, expected, operation: crypto.randomUUID() }
        for (let attempt = 0; ; attempt++) {
            try {
                const result = await workspace.run<number | { archiveId: string }>(op, request, space)
                const count = typeof result === 'number' ? result : 1
                if (count) modified()
                return count
            } catch (error) {
                if (space !== workspace.current.value) throw error
                const code = (error as { code?: unknown })?.code
                const uncertain = typeof code !== 'string' || code === 'unavailable'
                // Replay the original receipt, never a new operation against a newer list.
                if (uncertain && attempt === 0) continue
                if (uncertain || code === 'conflict') workspace.changed.value++
                throw error
            }
        }
    }
    const archive = (scope: TodoArchiveScope, expected: number | undefined) => writeHistory({ scope }, expected)
    const restore = (id: string, expected: number | undefined) => writeHistory({ id }, expected)
    async function archiveDue(space: Space) {
        const archived = await workspace.run<number>(
            'archive',
            { scope: 'automatic', operation: crypto.randomUUID() },
            space,
        )
        if (archived) modified()
        return archived
    }
    let daily: { space: Space; day: string; task: Promise<void> } | undefined
    function invalidateDate() {
        daily = undefined
    }
    function checkDate(space: Space) {
        const day = new Date().toISOString().slice(0, 10)
        if (daily?.space === space && daily.day === day) return daily.task
        const task = maintain(space).catch((error) => {
            if (daily?.task === task) invalidateDate()
            throw error
        })
        daily = { space, day, task }
        return task
    }
    async function maintain(space: Space) {
        while ((await archiveDue(space)) === 100) {
            /* Commit large backlogs in batches. */
        }
        if (space.settings.automaticBackup) {
            try {
                await workspace.run('maintain', {}, space)
            } catch (cause) {
                if (space === workspace.current.value) {
                    invalidateDate()
                    workspace.problem.value = cause instanceof Error ? cause.message : t('todos.localWriteFailed')
                }
            }
        }
    }
    const list = async (query: TodoArchiveQuery) =>
        workspace.run<TodoArchivePage & { revision: number }>('history', { query }, await ready())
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
    let reading: { space: Space; change: number; task: Promise<ProjectBoard> } | undefined
    const api: ProjectTodosApi = {
        async load() {
            const space = await ready()
            await checkDate(space)
            const change = workspace.changed.value
            if (reading?.space === space && reading.change === change) return reading.task
            const task = workspace.run<ProjectBoard>('board', {}, space)
            reading = { space, change, task }
            try {
                return await task
            } finally {
                if (reading?.task === task) reading = undefined
            }
        },
        async save(revision, command) {
            return saveInSpace(await ready(), revision, command, crypto.randomUUID(), () => true)
        },
    }
    return {
        api,
        saveInSpace,
        completed,
        signIn,
        ready,
        list,
        stats,
        detail,
        archive,
        restore,
        checkDate,
        invalidateDate,
    }
}
