import type { ProjectBoard, ProjectTask, TodoProject } from '../../contracts/project-todos'
import type { Workspace } from '../../shared/workspace'
import { localDate, projectDisplayName, todayTaskSection } from './task-planning'

const sectionOrder = { overdue: 0, scheduled: 1, completed: 2 } as const
const resultLimit = 50

export function todayTaskRows(projects: readonly TodoProject[], today: string) {
    return projects
        .filter((project) => !project.archived)
        .flatMap((project) =>
            project.tasks.flatMap((task) => {
                const section: keyof typeof sectionOrder | undefined =
                    task.completed && task.completedOn === today ? 'completed' : todayTaskSection(task, today)
                return section
                    ? [{ projectId: project.id, projectTitle: projectDisplayName(project), task, section }]
                    : []
            }),
        )
        .sort(
            (a, b) =>
                sectionOrder[a.section] - sectionOrder[b.section] ||
                (a.section === 'overdue' ? (a.task.dueDate ?? '').localeCompare(b.task.dueDate ?? '') : 0),
        )
}

export function validDate(value: string) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false
    const day = Date.parse(value)
    return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value
}

function taskSummary({ id, title, dueDate, completed }: ProjectTask) {
    return { id, title, dueDate, completed }
}

function limited<T>(items: T[]) {
    return { items: items.slice(0, resultLimit), truncated: items.length > resultLimit }
}

// 每轮绑定一个已打开的空间。直接读取快照，避免普通页面加载时的自动归档与备份。
export function createTodoQueries(workspace: Workspace, authorized: () => boolean) {
    const space = workspace.current.value
    const current = () => !!space && space === workspace.current.value && authorized()
    async function read<T>(select: (projects: TodoProject[]) => T) {
        if (!space || !current()) return { error: 'revoked' } as const
        try {
            const board = await workspace.run<ProjectBoard>('board', {}, space)
            if (!current()) return { error: 'revoked' } as const
            return { data: select(board.projects) } as const
        } catch {
            return { error: current() ? 'unavailable' : 'revoked' } as const
        }
    }

    return {
        projects: () =>
            read((projects) =>
                limited(
                    projects
                        .filter((project) => !project.archived)
                        .map((project) => ({ id: project.id, title: projectDisplayName(project) })),
                ),
            ),
        counts: () =>
            read((projects) => {
                const rows = todayTaskRows(projects, localDate())
                const completed = rows.filter((row) => row.task.completed).length
                return { pending: rows.length - completed, completed }
            }),
        today: () =>
            read((projects) => {
                const date = localDate()
                const rows = todayTaskRows(projects, date).map(({ projectId, projectTitle, task, section }) => ({
                    projectId,
                    projectTitle,
                    ...taskSummary(task),
                    section,
                }))
                return { date, ...limited(rows) }
            }),
        tasks({ from, to, projectId, query, status }: Record<string, unknown>) {
            if (
                (from !== null && (typeof from !== 'string' || !validDate(from))) ||
                (to !== null && (typeof to !== 'string' || !validDate(to))) ||
                (from && to && from > to) ||
                (projectId !== null && typeof projectId !== 'string') ||
                (query !== null && typeof query !== 'string') ||
                (status !== 'all' && status !== 'open' && status !== 'completed')
            )
                throw new Error()
            const term = query?.trim().toLowerCase()
            return read((projects) =>
                projects
                    .filter((p) => !p.archived && (projectId === null || p.id === projectId))
                    .flatMap((p) =>
                        p.tasks
                            .filter((task) => {
                                if (status !== 'all' && task.completed !== (status === 'completed')) return false
                                if (term && !task.title.toLowerCase().includes(term)) return false
                                const date = task.dueDate
                                return !(from && (!date || date < from)) && !(to && (!date || date > to))
                            })
                            .map((task) => ({
                                projectId: p.id,
                                projectTitle: projectDisplayName(p),
                                ...taskSummary(task),
                            })),
                    )
                    .sort((a, b) => (a.dueDate ?? '~').localeCompare(b.dueDate ?? '~')),
            )
        },
        range(from: string, to: string) {
            if (!validDate(from) || !validDate(to) || from > to)
                return Promise.resolve({ error: 'invalidRange' } as const)
            return read((projects) => {
                const rows = projects
                    .filter((project) => !project.archived)
                    .flatMap((project) =>
                        project.tasks.flatMap((task) => {
                            const date = task.dueDate
                            if (!date || date < from || date > to) return []
                            return [
                                {
                                    projectId: project.id,
                                    projectTitle: projectDisplayName(project),
                                    ...taskSummary(task),
                                    dueDate: date,
                                },
                            ]
                        }),
                    )
                return limited(rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate)))
            })
        },
    }
}
