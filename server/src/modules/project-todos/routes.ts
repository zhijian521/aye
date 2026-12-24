import { contentHash, download, ensureStream, latest, mergeFields, once, track, trackHistory } from './changes.js'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import type { AccessControl } from '../account/access.js'
import { rows, transaction } from '../../db.js'
import { ApiError } from '../../security.js'

const id = z.uuid()
const title = z.string().trim().min(1).max(80)
const offset = z.union([z.literal(-1), z.literal(1)])
const inboxProjectId = '00000000-0000-4000-8000-000000000001'
const inboxTitle = '收件箱'
const taskPlan = z.strictObject({
    checklist: z
        .array(z.strictObject({ id, title, completed: z.boolean() }))
        .max(30)
        .refine(uniqueIds),
    link: z
        .string()
        .max(1000)
        .refine((value) => {
            const url = URL.parse(value)
            return /^https?:\/\/\S+$/i.test(value) && !!url?.hostname && !url.username && !url.password
        })
        .nullable(),
})
const taskSnapshot = z
    .strictObject({
        id,
        title,
        description: z.string().max(1500),
        dueDate: z.iso.date().nullable(),
        completed: z.boolean(),
        completedOn: z.iso.date().optional(),
        plan: taskPlan.optional(),
    })
    .refine((task) => task.completed || task.completedOn === undefined, { path: ['completedOn'] })
const projectDetails = {
    description: z.string().trim().max(1500).optional(),
    dueDate: z.iso.date().nullable().optional(),
}
const projectSnapshot = z
    .strictObject({
        id,
        title,
        archived: z.boolean(),
        tasks: z.array(taskSnapshot).refine(uniqueIds),
        ...projectDetails,
    })
    .refine(
        (project) =>
            project.id !== inboxProjectId ||
            (project.title === inboxTitle &&
                !project.archived &&
                project.tasks.length > 0 &&
                project.description === undefined &&
                project.dueDate === undefined),
    )

function uniqueIds(items: { id: string }[]) {
    return new Set(items.map((item) => item.id)).size === items.length
}

const command = z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('board.replace'), projects: z.array(projectSnapshot).refine(uniqueIds) }),
    z.strictObject({ type: z.literal('project.create'), id, title, ...projectDetails }),
    z.strictObject({ type: z.literal('project.edit'), id, title, ...projectDetails }),
    z.strictObject({ type: z.literal('project.reorder'), id, index: z.number().int().nonnegative() }),
    z.strictObject({ type: z.literal('project.delete'), id }),
    z.strictObject({ type: z.literal('project.archive'), id, archived: z.boolean() }),
    z.strictObject({
        type: z.literal('task.create'),
        projectId: id,
        id,
        title,
        description: taskSnapshot.shape.description.optional(),
        dueDate: z.iso.date().optional(),
        plan: taskPlan.optional(),
    }),
    z.strictObject({
        type: z.literal('task.edit'),
        projectId: id,
        id,
        title,
        description: taskSnapshot.shape.description,
        dueDate: z.iso.date().nullable(),
        plan: taskPlan.nullish(),
        destinationProjectId: id.optional(),
    }),
    z.strictObject({
        type: z.literal('task.complete'),
        projectId: id,
        id,
        completed: z.boolean(),
        completedOn: z.iso.date().optional(),
    }),
    z.strictObject({
        type: z.literal('task.reorder'),
        projectId: id,
        id,
        index: z.number().int().nonnegative(),
    }),
    z.strictObject({ type: z.literal('task.move'), projectId: id, id, offset }),
    z.strictObject({ type: z.literal('task.delete'), projectId: id, id }),
    z
        .strictObject({
            type: z.literal('task.restore'),
            projectId: id,
            id,
            task: taskSnapshot,
            index: z.number().int().nonnegative(),
        })
        .refine((input) => input.task.id === input.id),
])
const mutation = z.strictObject({ revision: z.number().int().min(0).max(0xffffffff), command })
// 给原生传输的 256 KiB 响应上限留出 JSON 包装的空间。
const maxResponseBytes = 240 * 1024
const maxMutationBytes = 256 * 1024

type Project = z.infer<typeof projectSnapshot>
interface BoardRow extends RowDataPacket {
    revision: number
    projects: Project[] | string
}

interface ArchiveRow extends RowDataPacket {
    id: string
    project_id: string
    project_title: string
    title: string
    completed_on: string | null
    archived_at: Date | string
}

interface ArchiveDetailRow extends RowDataPacket {
    project_id: string
    snapshot: z.infer<typeof taskSnapshot> | string
}

const archivePageSize = 25
const archiveScope = z.enum(['all', 'olderThanWeek', 'olderThanMonth'])
const archiveRequest = z.strictObject({
    revision: z.number().int().min(0).max(0xffffffff),
    scope: archiveScope,
})
const restoreRequest = z.strictObject({ revision: z.number().int().min(0).max(0xffffffff), archiveId: id })

function archiveTimestamp(value: Date | string) {
    return typeof value === 'string' ? `${value.replace(' ', 'T')}Z` : value.toISOString()
}

function dateBeforeMonths(months: number, now = new Date()) {
    const date = new Date(now)
    const day = date.getUTCDate()
    const endOfMonth = new Date(now)
    endOfMonth.setUTCDate(day + 1)
    date.setUTCDate(1)
    date.setUTCMonth(date.getUTCMonth() - months)
    date.setUTCMonth(date.getUTCMonth() + 1, 0)
    // At month end, include anniversaries that were clamped to today's date.
    if (endOfMonth.getUTCDate() !== 1) date.setUTCDate(Math.min(day, date.getUTCDate()))
    return date.toISOString().slice(0, 10)
}

function dateBeforeDays(days: number, now = new Date()) {
    const date = new Date(now)
    date.setUTCDate(date.getUTCDate() - days)
    return date.toISOString().slice(0, 10)
}

type ArchiveCandidate = { project: Project; task: z.infer<typeof taskSnapshot> }

function archiveCandidates(projects: Project[], scope: 'automatic' | z.infer<typeof archiveScope>, now: Date) {
    const cutoff =
        scope === 'automatic'
            ? dateBeforeMonths(3, now)
            : scope === 'olderThanMonth'
              ? dateBeforeMonths(1, now)
              : dateBeforeDays(7, now)
    return projects.flatMap((project) =>
        project.tasks
            .filter((task) => task.completed && (scope === 'all' || (task.completedOn && task.completedOn <= cutoff)))
            .map((task) => ({ project, task })),
    )
}

async function withoutRecentRestores(
    db: Pool | PoolConnection,
    ownerId: string,
    candidates: ArchiveCandidate[],
    now: Date,
) {
    if (!candidates.length) return candidates
    const ids = [...new Set(candidates.map(({ task }) => task.id))]
    // 恢复时间是 UTC 时间戳。截止日当天恢复的任务已满三个月，从次日零点起才需要保护。
    const restored = await rows<RowDataPacket & { task_id: string }>(
        db,
        `SELECT task_id FROM aye_project_todo_archive WHERE owner_id=? AND restored_at>=DATE_ADD(?, INTERVAL 1 DAY) AND task_id IN (${ids.map(() => '?').join(',')})`,
        [ownerId, dateBeforeMonths(3, now), ...ids],
    )
    const protectedIds = new Set(restored.map((item) => item.task_id))
    return candidates.filter(({ task }) => !protectedIds.has(task.id))
}

// The session lookup can precede a wait for the owner lock. Read the latest stream
// and operation receipts after acquiring that lock, even on MySQL's default isolation.
function writeTransaction<T>(db: Pool, apply: (connection: PoolConnection) => Promise<T>) {
    return transaction(db, apply, 'READ COMMITTED')
}

async function saveBoard(
    connection: PoolConnection,
    ownerId: string,
    board: { revision: number; projects: Project[] },
) {
    if (await ensureStream(connection, ownerId, false)) {
        const previous = await readBoard(connection, ownerId, true)
        await track(connection, ownerId, previous.projects, board.projects, board.revision)
    }
    const projects = JSON.stringify(board.projects)
    await connection.execute(
        `INSERT INTO aye_project_todos(owner_id,revision,projects) VALUES(?,?,?)
     ON DUPLICATE KEY UPDATE revision=?,projects=?`,
        [ownerId, board.revision, projects, board.revision, projects],
    )
}

async function archiveBoardTasks(
    connection: PoolConnection,
    ownerId: string,
    board: { revision: number; projects: Project[] },
    candidates: ArchiveCandidate[],
    archiveId?: string,
) {
    if (!candidates.length) return { board, archived: 0 }
    const values = candidates.map(({ project, task }) => [
        ownerId,
        archiveId ?? randomUUID(),
        task.id,
        task.completedOn ?? null,
        project.id,
        project.title,
        task.title,
        task.description,
        JSON.stringify(task),
    ])
    const placeholders = values.map(() => '(?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())').join(',')
    // MySQL 5.7 不支持在 VALUES 后声明行别名。
    await connection.execute(
        `INSERT INTO aye_project_todo_archive(owner_id,id,task_id,completed_on,project_id,project_title,title,description,snapshot,archived_at)
     VALUES ${placeholders} ON DUPLICATE KEY UPDATE
     project_title=VALUES(project_title),title=VALUES(title),description=VALUES(description),
     completed_on=VALUES(completed_on),snapshot=VALUES(snapshot),archived_at=VALUES(archived_at),restored_at=NULL`,
        values.flat(),
    )
    if (await latest(connection, ownerId))
        await trackHistory(connection, ownerId, { tasks: candidates.map(({ task }) => task.id) })
    const archivedTasks = new Set(candidates.map(({ task }) => task))
    for (const project of board.projects) project.tasks = project.tasks.filter((task) => !archivedTasks.has(task))
    board.projects = board.projects.filter((project) => project.id !== inboxProjectId || project.tasks.length > 0)
    board.revision++
    await saveBoard(connection, ownerId, board)
    return { board, archived: candidates.length }
}

async function checkArchiveCollision(
    connection: PoolConnection,
    ownerId: string,
    items: { projectId: string; id: string }[],
) {
    const ids = [...new Set(items.map((item) => item.id))]
    if (!ids.length) return
    const archived = await rows<RowDataPacket & { task_id: string; project_id: string }>(
        connection,
        `SELECT task_id,project_id FROM aye_project_todo_archive WHERE owner_id=? AND restored_at IS NULL AND task_id IN (${ids.map(() => '?').join(',')})`,
        [ownerId, ...ids],
    )
    const occupied = new Set(archived.map((item) => `${item.project_id}:${item.task_id}`))
    if (items.some((item) => occupied.has(`${item.projectId}:${item.id}`)))
        throw new ApiError(409, '清单包含已归档的待办。请在归档中恢复后再修改。', 'archived_task_in_board')
}

type Command = z.infer<typeof command>

async function readBoard(db: Pool | PoolConnection, ownerId: string, forUpdate = false) {
    const [board] = await rows<BoardRow>(
        db,
        `SELECT revision,projects FROM aye_project_todos WHERE owner_id=?${forUpdate ? ' FOR UPDATE' : ''}`,
        [ownerId],
    )
    if (!board) return { revision: 0, projects: [] as Project[] }
    const projects = typeof board.projects === 'string' ? (JSON.parse(board.projects) as Project[]) : board.projects
    return { revision: board.revision, projects }
}

function move<T>(items: T[], item: T, by: -1 | 1, sameGroup: (candidate: T) => boolean) {
    const group = items.filter(sameGroup)
    const neighbor = group[group.indexOf(item) + by]
    if (neighbor === undefined) return false
    const from = items.indexOf(item)
    const to = items.indexOf(neighbor)
    items[from] = neighbor
    items[to] = item
    return true
}

function replayedCreation(projects: Project[], input: Command) {
    if (input.type === 'project.create')
        return projects.some(
            (project) =>
                project.id === input.id &&
                project.title === input.title &&
                (project.description ?? '') === (input.description ?? '') &&
                (project.dueDate ?? null) === (input.dueDate ?? null),
        )
    if (input.type !== 'task.create') return false
    const project = projects.find(({ id }) => id === input.projectId)
    const task = project?.tasks.find(({ id }) => id === input.id)
    return (
        !!task &&
        task.title === input.title &&
        task.description === (input.description ?? '') &&
        task.dueDate === (input.dueDate ?? null) &&
        isDeepStrictEqual(task.plan, input.plan)
    )
}

function findProject(projects: Project[], id: string, createInbox = false) {
    const existing = projects.find((project) => project.id === id)
    if (existing) return existing
    if (id !== inboxProjectId || !createInbox) throw new ApiError(404, '项目不存在。', 'project_not_found')
    const inbox: Project = { id, title: inboxTitle, archived: false, tasks: [] }
    projects.push(inbox)
    return inbox
}

function changeTask(projects: Project[], input: Extract<Command, { projectId: string }>) {
    const project = findProject(
        projects,
        input.projectId,
        input.type === 'task.create' || input.type === 'task.restore',
    )
    if (project.archived) throw new ApiError(409, '请先恢复项目，再编辑其中的任务。', 'project_archived_tasks')
    const task = project.tasks.find(({ id }) => id === input.id)
    if (input.type === 'task.create') {
        if (task) throw new ApiError(409, '任务已添加，可打开任务详情编辑。', 'task_already_added')
        project.tasks.push({
            id: input.id,
            title: input.title,
            description: input.description ?? '',
            dueDate: input.dueDate ?? null,
            completed: false,
            ...(input.plan && { plan: input.plan }),
        })
        return true
    }
    if (input.type === 'task.restore') {
        if (task) throw new ApiError(409, '任务已存在，无需恢复。', 'task_already_exists')
        project.tasks.splice(input.index, 0, input.task)
        return true
    }
    if (!task) throw new ApiError(404, '任务不存在。', 'task_not_found')
    switch (input.type) {
        case 'task.delete':
            project.tasks.splice(project.tasks.indexOf(task), 1)
            if (project.id === inboxProjectId && !project.tasks.length) projects.splice(projects.indexOf(project), 1)
            return true
        case 'task.edit': {
            const { title, description, dueDate } = input
            const plan = input.plan === undefined ? task.plan : (input.plan ?? undefined)
            const destination = input.destinationProjectId ?? project.id
            if (
                title === task.title &&
                description === task.description &&
                dueDate === task.dueDate &&
                destination === project.id &&
                isDeepStrictEqual(plan, task.plan)
            )
                return false
            if (destination !== project.id) {
                const target = findProject(projects, destination, true)
                if (target.archived) throw new ApiError(409, '不能将任务移入已归档项目。', 'project_archived_target')
                if (target.tasks.some((item) => item.id === task.id))
                    throw new ApiError(409, '目标项目中已有同一任务。', 'task_already_in_project')
                project.tasks.splice(project.tasks.indexOf(task), 1)
                target.tasks.push(task)
                if (project.id === inboxProjectId && !project.tasks.length)
                    projects.splice(projects.indexOf(project), 1)
            }
            Object.assign(task, { title, description, dueDate })
            if (plan) task.plan = plan
            else delete task.plan
            return true
        }
        case 'task.complete':
            if (task.completed === input.completed) return false
            task.completed = input.completed
            if (input.completed) task.completedOn = input.completedOn ?? new Date().toISOString().slice(0, 10)
            else delete task.completedOn
            return true
        case 'task.reorder': {
            const { tasks } = project
            const slots = tasks.flatMap((item, index) => (item.completed === task.completed ? [index] : []))
            if (input.index >= slots.length) throw new ApiError(400, '待办位置超出范围。', 'task_position_invalid')
            const from = slots.indexOf(tasks.indexOf(task))
            if (from === input.index) return false
            const ordered = slots.map((index) => tasks[index])
            ordered.splice(from, 1)
            ordered.splice(input.index, 0, task)
            slots.forEach((slot, index) => {
                tasks[slot] = ordered[index]
            })
            return true
        }
        case 'task.move':
            return move(project.tasks, task, input.offset, (other) => other.completed === task.completed)
    }
}

function applyProjectDetails(project: Project, details: Pick<Project, 'description' | 'dueDate'>) {
    if (details.description !== undefined) {
        if (details.description) project.description = details.description
        else delete project.description
    }
    if (details.dueDate !== undefined) {
        if (details.dueDate) project.dueDate = details.dueDate
        else delete project.dueDate
    }
}

function applyCommand(projects: Project[], input: Exclude<Command, { type: 'board.replace' }>) {
    if ('projectId' in input) return changeTask(projects, input)
    if (input.id === inboxProjectId) throw new ApiError(400, '收件箱由清单管理。', 'inbox_managed')
    const project = projects.find(({ id }) => id === input.id)
    if (input.type === 'project.create') {
        if (project) throw new ApiError(409, '项目已创建，可打开项目设置编辑。', 'project_already_exists')
        const created = { id: input.id, title: input.title, archived: false, tasks: [] }
        applyProjectDetails(created, input)
        projects.push(created)
        return true
    }
    if (!project) throw new ApiError(404, '项目不存在。', 'project_not_found')
    switch (input.type) {
        case 'project.edit':
            if (project.archived) throw new ApiError(409, '请先恢复项目，再编辑项目。', 'project_archived_edit')
            if (
                project.title === input.title &&
                (input.description ?? project.description ?? '') === (project.description ?? '') &&
                (input.dueDate === undefined || input.dueDate === (project.dueDate ?? null))
            )
                return false
            project.title = input.title
            applyProjectDetails(project, input)
            return true
        case 'project.delete':
            projects.splice(projects.indexOf(project), 1)
            return true
        case 'project.archive':
            if (project.archived === input.archived) return false
            project.archived = input.archived
            return true
        case 'project.reorder': {
            if (project.archived) throw new ApiError(409, '请先恢复项目，再调整顺序。', 'project_archived_reorder')
            const slots = projects.flatMap((item, index) =>
                item.archived || item.id === inboxProjectId ? [] : [index],
            )
            if (input.index >= slots.length) throw new ApiError(400, '项目位置超出范围。', 'project_position_invalid')
            const ordered = slots.map((index) => projects[index])
            const from = ordered.indexOf(project)
            if (from === input.index) return false
            ordered.splice(from, 1)
            ordered.splice(input.index, 0, project)
            slots.forEach((slot, index) => {
                projects[slot] = ordered[index]
            })
            return true
        }
    }
}

function compatible<T extends { projects: Project[] }>(board: T) {
    if (Buffer.byteLength(JSON.stringify(board)) > maxResponseBytes)
        throw new ApiError(409, '此清单需要新版同步。', 'upgrade_required')
    return board
}
const incoming = z.strictObject({
    command: z.union([
        command,
        z.strictObject({
            type: z.literal('history.archive'),
            projectId: id,
            id,
            archiveId: id,
            automatic: z.boolean(),
        }),
        z.strictObject({ type: z.literal('history.restore'), archiveId: id }),
    ]),
    base: z.record(z.string(), z.unknown()).nullable(),
    order: z.union([z.array(id), z.string().regex(/^[a-f0-9]{64}$/)]).optional(),
})
const exchange = z.union([
    z.strictObject({ inspect: z.literal(true) }),
    z.strictObject({ pull: z.record(z.string(), z.unknown()) }),
    z.strictObject({
        send: z.strictObject({ operation: id, revision: z.int().nonnegative(), body: incoming }),
    }),
])

async function upload(db: PoolConnection, owner: string, { command: cmd, base, order }: z.infer<typeof incoming>) {
    const board = await readBoard(db, owner, true)
    const projects = board.projects
    const saved = { status: 'saved' }
    const conflict = (current: unknown = null) => ({ status: 'conflict', current })
    if (cmd.type === 'board.replace') throw new ApiError(400, '仅支持单条修改。', 'invalid_command')
    if (cmd.type === 'history.restore') {
        const [entry] = await rows(
            db,
            'SELECT project_id,snapshot,restored_at FROM aye_project_todo_archive WHERE owner_id=? AND id=? FOR UPDATE',
            [owner, cmd.archiveId],
        )
        if (!entry) return conflict()
        const task = taskSnapshot.parse(
            typeof entry.snapshot === 'string' ? JSON.parse(entry.snapshot) : entry.snapshot,
        )
        if (!isDeepStrictEqual(task, base)) return conflict(task)
        if (entry.restored_at) return saved
        const project =
            projects.find((p) => p.id === entry.project_id && !p.archived) ??
            findProject(projects, inboxProjectId, true)
        if (project.tasks.some((t) => t.id === task.id)) return conflict(task)
        if (project.id !== entry.project_id)
            await checkArchiveCollision(db, owner, [{ projectId: project.id, id: task.id }])
        project.tasks.push(task)
        await db.execute('UPDATE aye_project_todo_archive SET restored_at=UTC_TIMESTAMP() WHERE owner_id=? AND id=?', [
            owner,
            cmd.archiveId,
        ])
        await trackHistory(db, owner, { id: cmd.archiveId })
    } else {
        const project = projects.find((p) => p.id === ('projectId' in cmd ? cmd.projectId : cmd.id))
        const task = project?.tasks.find((t) => t.id === cmd.id)
        if (cmd.type === 'history.archive') {
            const [prior] = await rows(
                db,
                'SELECT id,restored_at,snapshot FROM aye_project_todo_archive WHERE owner_id=? AND project_id=? AND task_id=? FOR UPDATE',
                [owner, cmd.projectId, cmd.id],
            )
            if (prior && !prior.restored_at) {
                const snapshot = typeof prior.snapshot === 'string' ? JSON.parse(prior.snapshot) : prior.snapshot
                return isDeepStrictEqual(snapshot, base) ? { ...saved, archiveId: prior.id } : conflict(snapshot)
            }
            if (!project || !task?.completed || !isDeepStrictEqual(task, base)) return conflict(task)
            if (
                !prior &&
                (
                    await rows(db, 'SELECT id FROM aye_project_todo_archive WHERE owner_id=? AND id=?', [
                        owner,
                        cmd.archiveId,
                    ])
                ).length
            )
                return conflict()
            const now = new Date()
            if (
                cmd.automatic &&
                (!task.completedOn ||
                    task.completedOn > dateBeforeMonths(3, now) ||
                    !(await withoutRecentRestores(db, owner, [{ task, project }], now)).length)
            )
                return conflict(task)
            const archiveId = prior?.id ?? cmd.archiveId
            await archiveBoardTasks(db, owner, board, [{ task, project }], archiveId)
            return { ...saved, archiveId }
        }
        const current: Record<string, unknown> | undefined = 'projectId' in cmd ? task : project && { ...project }
        if (current && cmd.type === 'project.delete') current.taskDigest = contentHash(current.tasks)
        if (current) delete current.tasks
        if (cmd.type === 'task.create' || cmd.type === 'project.create' || cmd.type === 'task.restore') {
            if (current) return conflict(current)
        } else {
            if (!current || !base || base.id !== cmd.id) return conflict(current)
            if (
                cmd.type === 'task.edit' ||
                cmd.type === 'project.edit' ||
                cmd.type === 'task.complete' ||
                cmd.type === 'project.archive'
            ) {
                const merged = mergeFields(base, current, cmd)
                if (!merged) return conflict(current)
                Object.assign(cmd, merged)
                command.parse(cmd)
            } else if (!isDeepStrictEqual(current, base)) return conflict(current)
            if (cmd.type === 'project.reorder' || cmd.type === 'task.reorder' || cmd.type === 'task.move') {
                const ids = cmd.type === 'project.reorder' ? projects.map((p) => p.id) : project?.tasks.map((t) => t.id)
                if (typeof order === 'string' ? contentHash(ids) !== order : !isDeepStrictEqual(order, ids))
                    return conflict(current)
            }
        }
        try {
            if (cmd.type === 'task.create' || cmd.type === 'task.restore') await checkArchiveCollision(db, owner, [cmd])
            if (cmd.type === 'task.edit' && cmd.destinationProjectId && cmd.destinationProjectId !== cmd.projectId)
                await checkArchiveCollision(db, owner, [{ projectId: cmd.destinationProjectId, id: cmd.id }])
            if (!applyCommand(projects, cmd)) return saved
        } catch (error) {
            if (error instanceof ApiError && [404, 409].includes(error.status)) return conflict(current)
            throw error
        }
    }
    board.revision++
    await saveBoard(db, owner, board)
    return saved
}

export const projectTodoRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (
    app,
    { db, access },
) => {
    const { actor: readOwner, writeActor: writeOwner } = access
    const path = '/project-todos'
    app.post(`${path}/changes`, { bodyLimit: maxMutationBytes }, async (req) =>
        writeTransaction(db, async (connection) => {
            const owner = (await writeOwner(connection, req)).id
            const input = exchange.parse(req.body)
            if ('inspect' in input) {
                const board = await readBoard(connection, owner, true)
                const [count] = await rows(
                    connection,
                    'SELECT COUNT(*) AS total, COALESCE(SUM(OCTET_LENGTH(snapshot)),0) AS bytes FROM aye_project_todo_archive WHERE owner_id=? AND restored_at IS NULL',
                    [owner],
                )
                return {
                    version: 1,
                    limit: 100,
                    bytes: 230 * 1024,
                    tasks: board.projects.reduce((n, p) => n + p.tasks.length, 0),
                    archives: Number(count?.total ?? 0),
                    historyBytes: Number(count?.bytes ?? 0),
                }
            }
            await ensureStream(connection, owner)
            if ('pull' in input) return download(connection, owner, input.pull)
            const item = input.send
            return once(connection, owner, item.operation, item, () => upload(connection, owner, item.body))
        }),
    )
    app.get(path, async (req) => {
        const owner = await readOwner(req)
        const board = compatible(await readBoard(db, owner.id))
        const now = new Date()
        const candidates = archiveCandidates(board.projects, 'automatic', now)
        if (!(await withoutRecentRestores(db, owner.id, candidates, now)).length) return board
        return writeTransaction(db, async (connection) => {
            const lockedOwner = await writeOwner(connection, req)
            const current = await readBoard(connection, lockedOwner.id, true)
            const eligible = await withoutRecentRestores(
                connection,
                lockedOwner.id,
                archiveCandidates(current.projects, 'automatic', now),
                now,
            )
            const result = await archiveBoardTasks(connection, lockedOwner.id, current, eligible)
            return result.board
        })
    })
    app.get(`${path}/archive`, async (req) => {
        const owner = await readOwner(req)
        const query = z
            .strictObject({
                page: z.coerce.number().int().min(0).max(100_000).default(0),
                limit: z.coerce.number().int().min(1).max(archivePageSize).default(archivePageSize),
                search: z.string().trim().max(100).default(''),
                month: z
                    .string()
                    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
                    .optional(),
                projectId: id.optional(),
            })
            .parse(req.query)
        let filter = 'owner_id=? AND restored_at IS NULL'
        const parameters = [owner.id]
        if (query.search) {
            filter +=
                " AND (title LIKE ? ESCAPE '!' OR description LIKE ? ESCAPE '!' OR project_title LIKE ? ESCAPE '!')"
            const search = `%${query.search.replace(/[!%_]/g, '!$&')}%`
            parameters.push(search, search, search)
        }
        if (query.month) {
            filter += ' AND completed_on BETWEEN ? AND ?'
            const first = `${query.month}-01`
            const last = new Date(`${first}T00:00:00Z`)
            last.setUTCMonth(last.getUTCMonth() + 1, 0)
            parameters.push(first, last.toISOString().slice(0, 10))
        }
        if (query.projectId) {
            filter += ' AND project_id=?'
            parameters.push(query.projectId)
        }
        return transaction(
            db,
            async (connection) => {
                const [count] = await rows<RowDataPacket & { total: number }>(
                    connection,
                    `SELECT COUNT(*) AS total FROM aye_project_todo_archive WHERE ${filter}`,
                    parameters,
                )
                const total = Number(count?.total ?? 0)
                const page = Math.min(query.page, Math.max(0, Math.ceil(total / query.limit) - 1))
                const items = total
                    ? await rows<ArchiveRow>(
                          connection,
                          `SELECT id,project_id,project_title,title,completed_on,archived_at
         FROM aye_project_todo_archive WHERE ${filter}
         ORDER BY completed_on DESC,archived_at DESC,id LIMIT ? OFFSET ?`,
                          [...parameters, query.limit, page * query.limit],
                      )
                    : []
                return {
                    page,
                    pageSize: query.limit,
                    total,
                    items: items.map((item) => ({
                        id: item.id,
                        projectId: item.project_id,
                        projectTitle: item.project_title,
                        title: item.title,
                        completedOn: item.completed_on ?? undefined,
                        archivedAt: archiveTimestamp(item.archived_at),
                    })),
                }
            },
            'REPEATABLE READ',
        )
    })
    app.get(`${path}/archive/detail`, async (req) => {
        const owner = await readOwner(req)
        const { archiveId } = z.strictObject({ archiveId: id }).parse(req.query)
        const [entry] = await rows<ArchiveDetailRow>(
            db,
            'SELECT project_id,snapshot FROM aye_project_todo_archive WHERE owner_id=? AND id=? AND restored_at IS NULL',
            [owner.id, archiveId],
        )
        if (!entry) throw new ApiError(404, '已归档待办不存在。', 'archived_task_not_found')
        return { task: typeof entry.snapshot === 'string' ? JSON.parse(entry.snapshot) : entry.snapshot }
    })
    app.get(`${path}/archive/stats`, async (req) => {
        const owner = await readOwner(req)
        return transaction(
            db,
            async (connection) => {
                const [total] = await rows<RowDataPacket & { total: number }>(
                    connection,
                    'SELECT COUNT(*) AS total FROM aye_project_todo_archive WHERE owner_id=? AND restored_at IS NULL',
                    [owner.id],
                )
                const months = await rows<RowDataPacket & { month: string; count: number }>(
                    connection,
                    `SELECT DATE_FORMAT(completed_on,'%Y-%m') AS month,COUNT(*) AS count
           FROM aye_project_todo_archive WHERE owner_id=? AND restored_at IS NULL AND completed_on IS NOT NULL
           GROUP BY month ORDER BY month DESC LIMIT 12`,
                    [owner.id],
                )
                const projects = await rows<RowDataPacket & { id: string; title: string; count: number }>(
                    connection,
                    `SELECT project_id AS id,MAX(project_title) AS title,COUNT(*) AS count
           FROM aye_project_todo_archive WHERE owner_id=? AND restored_at IS NULL GROUP BY project_id
           ORDER BY count DESC,title,id LIMIT 8`,
                    [owner.id],
                )
                return {
                    total: Number(total?.total ?? 0),
                    months: months.map((item) => ({ month: item.month, count: Number(item.count) })),
                    projects: projects.map((item) => ({ id: item.id, title: item.title, count: Number(item.count) })),
                }
            },
            'REPEATABLE READ',
        )
    })
    app.post(`${path}/archive`, { bodyLimit: maxMutationBytes }, async (req) =>
        writeTransaction(db, async (connection) => {
            const owner = await writeOwner(connection, req)
            const { revision, scope } = archiveRequest.parse(req.body)
            const board = compatible(await readBoard(connection, owner.id, true))
            if (board.revision !== revision) return { status: 'conflict', board, archived: 0 }
            const result = await archiveBoardTasks(
                connection,
                owner.id,
                board,
                archiveCandidates(board.projects, scope, new Date()),
            )
            return { status: 'saved', board: result.board, archived: result.archived }
        }),
    )
    app.post(`${path}/archive/restore`, { bodyLimit: maxMutationBytes }, async (req) =>
        writeTransaction(db, async (connection) => {
            const owner = await writeOwner(connection, req)
            const { revision, archiveId } = restoreRequest.parse(req.body)
            const board = compatible(await readBoard(connection, owner.id, true))
            if (board.revision !== revision) return { status: 'conflict', board }
            const [entry] = await rows<ArchiveDetailRow>(
                connection,
                'SELECT project_id,snapshot FROM aye_project_todo_archive WHERE owner_id=? AND id=? AND restored_at IS NULL FOR UPDATE',
                [owner.id, archiveId],
            )
            if (!entry) throw new ApiError(404, '已归档待办不存在。', 'archived_task_not_found')
            const snapshot = typeof entry.snapshot === 'string' ? JSON.parse(entry.snapshot) : entry.snapshot
            const task = taskSnapshot.parse(snapshot)
            const project =
                board.projects.find((item) => item.id === entry.project_id && !item.archived) ??
                findProject(board.projects, inboxProjectId, true)
            if (project.tasks.some((item) => item.id === task.id))
                throw new ApiError(409, '待办已存在于活动清单。', 'archived_task_already_active')
            if (project.id !== entry.project_id)
                await checkArchiveCollision(connection, owner.id, [{ projectId: project.id, id: task.id }])
            project.tasks.push(task)
            board.revision++
            if (
                Buffer.byteLength(JSON.stringify({ revision: board.revision, projects: board.projects })) >
                maxResponseBytes
            )
                throw new ApiError(409, '恢复后清单超过容量，请先整理活动待办。', 'task_list_full')
            await saveBoard(connection, owner.id, board)
            await connection.execute(
                'UPDATE aye_project_todo_archive SET restored_at=UTC_TIMESTAMP() WHERE owner_id=? AND id=?',
                [owner.id, archiveId],
            )
            if (await latest(connection, owner.id)) await trackHistory(connection, owner.id, { id: archiveId })
            return { status: 'saved', board }
        }),
    )
    app.post(path, { bodyLimit: maxMutationBytes }, async (req) => {
        // 复用用户锁串行化写入。锁定读确保看到等待期间提交的最新版本。
        return writeTransaction(db, async (connection) => {
            const owner = await writeOwner(connection, req)
            const { revision, command } = mutation.parse(req.body)
            const board = compatible(await readBoard(connection, owner.id, true))
            if (replayedCreation(board.projects, command)) return { status: 'saved', board }
            if (board.revision !== revision) return { status: 'conflict', board }
            if (command.type === 'board.replace') {
                if (isDeepStrictEqual(board.projects, command.projects)) return { status: 'saved', board }
                await checkArchiveCollision(
                    connection,
                    owner.id,
                    command.projects.flatMap((project) =>
                        project.tasks.map((task) => ({ projectId: project.id, id: task.id })),
                    ),
                )
                board.projects = command.projects
            } else {
                if (command.type === 'task.create' || command.type === 'task.restore')
                    await checkArchiveCollision(connection, owner.id, [command])
                if (
                    command.type === 'task.edit' &&
                    command.destinationProjectId &&
                    command.destinationProjectId !== command.projectId
                )
                    await checkArchiveCollision(connection, owner.id, [
                        { projectId: command.destinationProjectId, id: command.id },
                    ])
                if (!applyCommand(board.projects, command)) return { status: 'saved', board }
            }
            board.revision++
            if (
                Buffer.byteLength(JSON.stringify({ revision: board.revision, projects: board.projects })) >
                maxResponseBytes
            )
                throw new ApiError(409, '项目板容量已满，可缩短已有任务说明后重试。', 'task_list_full')
            await saveBoard(connection, owner.id, board)
            return { status: 'saved', board }
        })
    })
}
