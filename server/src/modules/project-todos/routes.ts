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
  date: z.iso.date().nullable(),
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
  z.strictObject({ type: z.literal('project.rename'), id, title }),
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
const boardCapabilities = {
  supportsPlanning: true,
  supportsTaskCreateDetails: true,
  supportsTaskRemoval: true,
  supportsProjectRemoval: true,
  supportsTaskReordering: true,
  supportsProjectDetails: true,
  supportsTaskCompletionDate: true,
} as const

type Project = z.infer<typeof projectSnapshot>
interface BoardRow extends RowDataPacket {
  revision: number
  projects: Project[] | string
}

type Command = z.infer<typeof command>

async function readBoard(db: Pool | PoolConnection, ownerId: string, forUpdate = false) {
  const [board] = await rows<BoardRow>(
    db,
    `SELECT revision,projects FROM aye_project_todos WHERE owner_id=?${forUpdate ? ' FOR UPDATE' : ''}`,
    [ownerId],
  )
  if (!board) return { revision: 0, projects: [] as Project[] }
  const projects =
    typeof board.projects === 'string' ? (JSON.parse(board.projects) as Project[]) : board.projects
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
      if (project.id === inboxProjectId && !project.tasks.length)
        projects.splice(projects.indexOf(project), 1)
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
    case 'project.rename':
      if (project.archived) throw new ApiError(409, '请先恢复项目，再编辑项目。', 'project_archived_edit')
      if (project.title === input.title) return false
      project.title = input.title
      return true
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
      if (input.index >= slots.length)
        throw new ApiError(400, '项目位置超出范围。', 'project_position_invalid')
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

export const projectTodoRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (
  app,
  { db, access },
) => {
  const { actor: readOwner, writeActor: writeOwner } = access
  const path = '/project-todos'
  app.get(path, async (req) => ({
    ...(await readBoard(db, (await readOwner(req)).id)),
    ...boardCapabilities,
  }))
  app.post(path, { bodyLimit: maxMutationBytes }, async (req) => {
    // 复用用户锁串行化写入。锁定读确保看到等待期间提交的最新版本。
    return transaction(db, async (connection) => {
      const owner = await writeOwner(connection, req)
      const { revision, command } = mutation.parse(req.body)
      const board = {
        ...(await readBoard(connection, owner.id, true)),
        ...boardCapabilities,
      }
      if (replayedCreation(board.projects, command)) return { status: 'saved', board }
      if (board.revision !== revision) return { status: 'conflict', board }
      if (command.type === 'board.replace') {
        if (isDeepStrictEqual(board.projects, command.projects)) return { status: 'saved', board }
        board.projects = command.projects
      } else if (!applyCommand(board.projects, command)) return { status: 'saved', board }
      board.revision++
      if (
        Buffer.byteLength(JSON.stringify({ revision: board.revision, projects: board.projects })) >
        maxResponseBytes
      )
        throw new ApiError(409, '项目板容量已满，可缩短已有任务说明后重试。', 'task_list_full')
      const projects = JSON.stringify(board.projects)
      await connection.execute(
        `INSERT INTO aye_project_todos(owner_id,revision,projects) VALUES(?,?,?)
         ON DUPLICATE KEY UPDATE revision=?,projects=?`,
        [owner.id, board.revision, projects, board.revision, projects],
      )
      return { status: 'saved', board }
    })
  })
}
