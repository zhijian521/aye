import type { ProjectBoard, ProjectTodoCommand, ProjectTodosApi, TodoProject } from '../../contracts/project-todos'

const databaseName = 'aye.project-todos'
const boardStore = 'boards'
const localBoard = 'local'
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
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => { request.result.createObjectStore(boardStore) }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('无法打开本机清单，请检查应用存储后重试。'))
  })
}

async function withBoard<T>(mode: 'readonly' | 'readwrite', useBoard: (board: LocalProjectBoard, store: IDBObjectStore) => T): Promise<T> {
  const database = await openDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(boardStore, mode)
      const store = transaction.objectStore(boardStore)
      const request = store.get(localBoard)
      let result: T
      request.onsuccess = () => {
        try { result = useBoard(request.result ?? { revision: 0, projects: [] }, store) }
        catch (error) {
          reject(error)
          transaction.abort()
        }
      }
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(new Error(mode === 'readonly' ? '读取本机清单失败，请重试。' : '保存本机清单失败，请重试。'))
    })
  } finally {
    database.close()
  }
}

function changeTask(project: TodoProject, command: Extract<ProjectTodoCommand, { projectId: string }>) {
  if (project.archived) throw new Error('请先恢复项目，再编辑其中的任务。')
  const { tasks } = project
  const task = tasks.find(({ id }) => id === command.id)
  if (command.type === 'task.create') {
    if (task) return false
    tasks.push({ id: command.id, title: command.title, description: '', dueDate: null, completed: false })
    return true
  }
  if (!task) throw new Error('任务不存在。')
  switch (command.type) {
    case 'task.edit':
      if (task.title === command.title && task.description === command.description && task.dueDate === command.dueDate) return false
      Object.assign(task, { title: command.title, description: command.description, dueDate: command.dueDate })
      return true
    case 'task.complete':
      if (task.completed === command.completed) return false
      task.completed = command.completed
      return true
    case 'task.move': {
      const group = tasks.filter(candidate => candidate.completed === task.completed)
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

function changeProject(projects: TodoProject[], command: ProjectTodoCommand) {
  const project = projects.find(({ id }) => id === ('projectId' in command ? command.projectId : command.id))
  if (command.type === 'project.create') {
    if (project) return false
    projects.push({ id: command.id, title: command.title, archived: false, tasks: [] })
    return true
  }
  if (!project) throw new Error('项目不存在。')
  if ('projectId' in command) return changeTask(project, command)
  switch (command.type) {
    case 'project.rename':
      if (project.title === command.title) return false
      project.title = command.title
      return true
    case 'project.archive':
      if (project.archived === command.archived) return false
      project.archived = command.archived
      return true
    case 'project.reorder': {
      if (project.archived) throw new Error('请先恢复项目，再调整顺序。')
      const positions = projects.flatMap((candidate, index) => candidate.archived ? [] : [index])
      if (!Number.isInteger(command.index) || command.index < 0 || command.index >= positions.length) {
        throw new Error('项目位置超出范围。')
      }
      const ordered = positions.map(index => projects[index])
      const from = ordered.indexOf(project)
      if (from === command.index) return false
      ordered.splice(from, 1)
      ordered.splice(command.index, 0, project)
      positions.forEach((position, index) => { projects[position] = ordered[index] })
      return true
    }
  }
}

export const localProjectTodos: ProjectTodosApi = {
  load: () => withBoard('readonly', board => board),
  save: (revision, command) => withBoard('readwrite', (board, store) => {
    // 在同一事务中读取版本并写入，避免多个窗口覆盖彼此的修改。
    if (revision !== board.revision) return { status: 'conflict', board }
    const previousSize = projectBoardBytes(board)
    if (changeProject(board.projects, command)) {
      board.revision++
      if (projectBoardBytes(board) > Math.max(previousSize, projectBoardLimit)) {
        throw new Error('清单超过 240 KiB，缩短任务说明后可继续保存。')
      }
      store.put(board, localBoard)
    }
    return { status: 'saved', board }
  }),
}

export const readLocalProjectBoard = () => withBoard('readonly', board => board)

/** 在同一事务中验证版本并更新本机清单及其云端同步记录。 */
export function mirrorProjectBoard(
  expectedRevision: number,
  cloud: ProjectBoard,
  owner: string,
  fingerprint: string | undefined,
  isCurrent: () => boolean,
) {
  return withBoard('readwrite', (board, store) => {
    if (!isCurrent() || board.revision !== expectedRevision) return
    const revision = board.revision + 1
    const next: LocalProjectBoard = {
      revision, projects: cloud.projects,
      lastSync: { owner, cloudRevision: cloud.revision, localRevision: revision, fingerprint },
    }
    store.put(next, localBoard)
    return next
  })
}
