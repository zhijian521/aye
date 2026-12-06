import { isDeepStrictEqual } from 'node:util'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { rows, transaction } from './db.js'
import { ApiError } from './security.js'

const id = z.uuid()
const title = z.string().trim().min(1).max(80)
const offset = z.union([z.literal(-1), z.literal(1)])
const taskSnapshot = z.strictObject({
  id,
  title,
  description: z.string().max(1500),
  dueDate: z.iso.date().nullable(),
  completed: z.boolean(),
})
const projectSnapshot = z.strictObject({
  id,
  title,
  archived: z.boolean(),
  tasks: z.array(taskSnapshot).refine(uniqueIds),
})

function uniqueIds(items: { id: string }[]) {
  return new Set(items.map((item) => item.id)).size === items.length
}

const command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('board.replace'), projects: z.array(projectSnapshot).refine(uniqueIds) }),
  z.strictObject({ type: z.literal('project.create'), id, title }),
  z.strictObject({ type: z.literal('project.rename'), id, title }),
  z.strictObject({ type: z.literal('project.move'), id, offset }),
  z.strictObject({ type: z.literal('project.reorder'), id, index: z.number().int().nonnegative() }),
  z.strictObject({ type: z.literal('project.archive'), id, archived: z.boolean() }),
  z.strictObject({ type: z.literal('task.create'), projectId: id, id, title }),
  taskSnapshot.pick({ id: true, title: true, description: true, dueDate: true }).extend({
    type: z.literal('task.edit'),
    projectId: id,
  }),
  z.strictObject({ type: z.literal('task.complete'), projectId: id, id, completed: z.boolean() }),
  z.strictObject({ type: z.literal('task.move'), projectId: id, id, offset }),
])
const mutation = z.strictObject({ revision: z.number().int().min(0).max(0xffffffff), command })
// 给原生传输的 256 KiB 响应上限留出 JSON 包装的空间。
const maxResponseBytes = 240 * 1024
const maxMutationBytes = 256 * 1024

interface Task {
  id: string
  title: string
  description: string
  dueDate: string | null
  completed: boolean
}
interface Project {
  id: string
  title: string
  archived: boolean
  tasks: Task[]
}
interface BoardRow extends RowDataPacket {
  revision: number
  projects: Project[] | string
}

type Command = z.infer<typeof command>
type ReadOwner = (req: FastifyRequest) => Promise<{ id: string }>
type WriteOwner = (connection: PoolConnection, req: FastifyRequest) => Promise<{ id: string }>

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
    return projects.some((project) => project.id === input.id && project.title === input.title)
  if (input.type !== 'task.create') return false
  const project = projects.find(({ id }) => id === input.projectId)
  return project?.tasks.some((task) => task.id === input.id && task.title === input.title) ?? false
}

function changeTask(project: Project, input: Extract<Command, { projectId: string }>) {
  if (project.archived) throw new ApiError(409, '请先恢复项目，再编辑其中的任务。')
  const task = project.tasks.find(({ id }) => id === input.id)
  if (input.type === 'task.create') {
    if (task) throw new ApiError(409, '任务已添加，可打开任务详情编辑。')
    project.tasks.push({ id: input.id, title: input.title, description: '', dueDate: null, completed: false })
    return true
  }
  if (!task) throw new ApiError(404, '任务不存在。')
  switch (input.type) {
    case 'task.edit':
      if (
        task.title === input.title &&
        task.description === input.description &&
        task.dueDate === input.dueDate
      )
        return false
      Object.assign(task, { title: input.title, description: input.description, dueDate: input.dueDate })
      return true
    case 'task.complete':
      if (task.completed === input.completed) return false
      task.completed = input.completed
      return true
    case 'task.move':
      return move(project.tasks, task, input.offset, (other) => other.completed === task.completed)
  }
}

function applyCommand(projects: Project[], input: Exclude<Command, { type: 'board.replace' }>) {
  const project = projects.find(({ id }) => id === ('projectId' in input ? input.projectId : input.id))
  if (input.type === 'project.create') {
    if (project) throw new ApiError(409, '项目已创建，可打开项目设置编辑。')
    projects.push({ id: input.id, title: input.title, archived: false, tasks: [] })
    return true
  }
  if (!project) throw new ApiError(404, '项目不存在。')
  if ('projectId' in input) return changeTask(project, input)
  switch (input.type) {
    case 'project.rename':
      if (project.title === input.title) return false
      project.title = input.title
      return true
    case 'project.archive':
      if (project.archived === input.archived) return false
      project.archived = input.archived
      return true
    case 'project.move':
      return move(projects, project, input.offset, (other) => other.archived === project.archived)
    case 'project.reorder': {
      if (project.archived) throw new ApiError(409, '请先恢复项目，再调整顺序。')
      const slots = projects.flatMap((item, index) => (item.archived ? [] : [index]))
      if (input.index >= slots.length) throw new ApiError(400, '项目位置超出范围。')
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

export function registerProjectTodoRoutes(
  app: FastifyInstance,
  db: Pool,
  prefix: string,
  readOwner: ReadOwner,
  writeOwner: WriteOwner,
) {
  const path = `${prefix}/project-todos`
  app.get(path, async (req) => readBoard(db, (await readOwner(req)).id))
  app.post(path, { bodyLimit: maxMutationBytes }, async (req) => {
    // 复用用户锁串行化写入。锁定读确保看到等待期间提交的最新版本。
    return transaction(db, async (connection) => {
      const owner = await writeOwner(connection, req)
      const { revision, command } = mutation.parse(req.body)
      const board = await readBoard(connection, owner.id, true)
      if (replayedCreation(board.projects, command)) return { status: 'saved', board }
      if (board.revision !== revision) return { status: 'conflict', board }
      if (command.type === 'board.replace') {
        if (isDeepStrictEqual(board.projects, command.projects)) return { status: 'saved', board }
        board.projects = command.projects
      } else if (!applyCommand(board.projects, command)) return { status: 'saved', board }
      board.revision++
      if (Buffer.byteLength(JSON.stringify(board)) > maxResponseBytes)
        throw new ApiError(409, '项目板容量已满，可缩短已有任务说明后重试。')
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
