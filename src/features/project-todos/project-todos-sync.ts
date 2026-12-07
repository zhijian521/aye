import { readonly, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type { ProjectBoard, ProjectTodoCommand, ProjectTodosApi, ProjectTodosCloudApi, TodoProject } from '../../contracts/project-todos'
import { appendCreatedTask, mirrorProjectBoard, projectBoardBytes, projectBoardLimit, readLocalProjectBoard } from './local-project-todos'
import type { LocalProjectBoard } from './local-project-todos'
import { inboxProjectId, needsPlanning, taskPlanContent } from './task-planning'

interface Connection {
  owner: string
  session: number
}

type SyncState =
  | { kind: 'local' }
  | { kind: 'checking' }
  | { kind: 'capacity' }
  | { kind: 'offline'; message: string }
  | { kind: 'ready'; cloud: ProjectBoard; localRevision: number }
  | { kind: 'conflict'; local: LocalProjectBoard; cloud: ProjectBoard; differentOwner: boolean; message?: string }
  | { kind: 'error'; message: string }

type DataSource = 'local' | 'cloud'
const changedNotice = '清单在确认期间有更新，请重新比较后选择。'
export const projectCapacityNotice = '本机清单超过云端 240 KiB 容量。可以继续在本机编辑，缩短任务说明后重试同步。'
const planningUpgradeNotice = '当前账号服务需要更新后才能同步任务计划或未移入项目的任务。'
const encoder = new TextEncoder()

function contentOf(projects: TodoProject[]) {
  // MySQL 和 IndexedDB 返回的对象属性顺序可能不同。只比较清单内容及项目、任务的顺序。
  return JSON.stringify(projects.map(project => [
    project.id, project.title, project.archived,
    project.tasks.map(task => {
      const fields = [task.id, task.title, task.description, task.dueDate, task.completed]
      const plan = taskPlanContent(task.plan)
      return plan ? [...fields, plan] : fields
    }),
  ]))
}

async function fingerprint(content: string) {
  if (!crypto.subtle) return
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(content))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function syncDirection(local: LocalProjectBoard, cloud: ProjectBoard, owner: string): Promise<DataSource | 'same' | 'conflict'> {
  const localContent = contentOf(local.projects)
  const cloudContent = contentOf(cloud.projects)
  if (localContent === cloudContent) return 'same'
  if (local.lastSync && local.lastSync.owner !== owner) {
    return local.projects.length ? 'conflict' : 'cloud'
  }
  if (local.lastSync?.localRevision === local.revision) return 'cloud'
  if (local.lastSync?.cloudRevision === cloud.revision) return 'local'
  // 版本号会随保存递增，即使内容后来恢复到了上次同步的状态。
  if (local.lastSync?.fingerprint) {
    const [localFingerprint, cloudFingerprint] = await Promise.all([fingerprint(localContent), fingerprint(cloudContent)])
    if (localFingerprint === local.lastSync.fingerprint) return 'cloud'
    if (cloudFingerprint === local.lastSync.fingerprint) return 'local'
  }
  // Only bootstrap from the non-empty side if the boards have never been synchronized.
  if (!local.lastSync && !local.projects.length) return 'cloud'
  if (!local.lastSync && !cloud.projects.length) return 'local'
  return 'conflict'
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '清单同步失败，请重试。'
}

/** 在账号会话期间核对清单，并在云端写入后更新本机副本。 */
export function createProjectTodosSync(connection: Readonly<Ref<Connection | undefined>>, cloudApi: ProjectTodosCloudApi) {
  const state = shallowRef<SyncState>({ kind: 'local' })
  const choosing = ref(false)
  let pending: { connection: Connection; task: Promise<void> } | undefined

  const isCurrent = (current: Connection) => connection.value === current
  const readBoth = () => Promise.all([readLocalProjectBoard(), cloudApi.load()])

  function showConflict(local: LocalProjectBoard, cloud: ProjectBoard, current: Connection, message?: string) {
    if (!isCurrent(current)) return
    state.value = { kind: 'conflict', local, cloud, differentOwner: !!local.lastSync && local.lastSync.owner !== current.owner, message }
  }

  async function mirror(current: Connection, localRevision: number, cloud: ProjectBoard) {
    if (!isCurrent(current)) return false
    const baseline = await fingerprint(contentOf(cloud.projects))
    if (!isCurrent(current)) return false
    const written = await mirrorProjectBoard(localRevision, cloud, current.owner, baseline, () => isCurrent(current))
    if (!isCurrent(current) || !written) return false
    state.value = { kind: 'ready', cloud, localRevision: written.revision }
    return true
  }

  function canUpload(local: LocalProjectBoard, cloud: ProjectBoard) {
    if (projectBoardBytes({ revision: cloud.revision + 1, projects: local.projects }) <= projectBoardLimit) return true
    state.value = { kind: 'capacity' }
    return false
  }

  async function reconcile(current: Connection) {
    for (let attempt = 0; attempt < 3 && isCurrent(current); attempt++) {
      const [local, cloud] = await readBoth()
      if (!isCurrent(current)) return
      if (cloud.supportsPlanning !== true && needsPlanning(local.projects)) throw new Error(planningUpgradeNotice)
      const direction = await syncDirection(local, cloud, current.owner)
      if (!isCurrent(current)) return
      if (direction === 'conflict') {
        showConflict(local, cloud, current)
        return
      }
      if (direction === 'same' && local.lastSync?.owner === current.owner
        && local.lastSync.cloudRevision === cloud.revision && local.lastSync.localRevision === local.revision
        && (local.lastSync.fingerprint || !crypto.subtle)) {
        state.value = { kind: 'ready', cloud, localRevision: local.revision }
        return
      }
      if (direction !== 'local') {
        if (await mirror(current, local.revision, cloud)) return
        continue
      }
      if (!canUpload(local, cloud)) return
      const result = await cloudApi.replace(cloud.revision, local.projects)
      if (result.status === 'saved' && await mirror(current, local.revision, result.board)) return
    }
    if (isCurrent(current)) throw new Error('清单正在其他窗口更新，请重试同步。')
  }

  async function refresh() {
    const current = connection.value
    if (!current) return
    if (pending?.connection === current) return pending.task
    state.value = { kind: 'checking' }
    const task = reconcile(current).catch(error => {
      if (isCurrent(current)) state.value = { kind: 'offline', message: errorMessage(error) }
    })
    pending = { connection: current, task }
    await task
    if (pending?.task === task) pending = undefined
  }

  async function choose(source: DataSource) {
    const current = connection.value
    const conflict = state.value
    if (!current || conflict.kind !== 'conflict' || choosing.value) return
    choosing.value = true
    try {
      const [local, cloud] = await readBoth()
      if (!isCurrent(current)) return
      if (local.revision !== conflict.local.revision || cloud.revision !== conflict.cloud.revision) {
        showConflict(local, cloud, current, changedNotice)
        return
      }
      if (source === 'local' && !canUpload(local, cloud)) return
      const selected = source === 'local' ? await cloudApi.replace(cloud.revision, local.projects) : { status: 'saved', board: cloud }
      if (!isCurrent(current)) return
      if (selected.status === 'saved' && await mirror(current, local.revision, selected.board)) return
      if (!isCurrent(current)) return
      const [updatedLocal, updatedCloud] = await readBoth()
      showConflict(updatedLocal, updatedCloud, current, changedNotice)
    } catch (error) {
      if (isCurrent(current)) state.value = { ...conflict, message: errorMessage(error) }
    } finally {
      if (isCurrent(current)) choosing.value = false
    }
  }

  function readyBoard() {
    const snapshot = state.value
    if (snapshot.kind !== 'ready') {
      throw new Error(snapshot.kind === 'conflict' ? '请先在设置中处理清单冲突。' : '请先完成清单同步。')
    }
    return snapshot.cloud
  }

  async function saveCloud(board: ProjectBoard, command: ProjectTodoCommand) {
    if (command.type !== 'task.create' || board.supportsTaskCreateDetails === true
      || (command.description === undefined && command.dueDate === undefined)) return cloudApi.save(board.revision, command)
    // 老服务仍能在一次带版本校验的快照写入中保存说明和截止日，避免先创建空任务再补写详情。
    const projects = board.projects.map(project => project.id === command.projectId
      ? { ...project, tasks: [...project.tasks] } : project)
    if (!appendCreatedTask(projects, command)) return { status: 'saved' as const, board }
    return cloudApi.replace(board.revision, projects)
  }

  const accountApi: ProjectTodosApi = {
    async load() {
      return readyBoard()
    },
    async save(revision, command) {
      const current = connection.value
      const snapshot = state.value
      if (!current || snapshot.kind !== 'ready') throw new Error('请先完成清单同步。')
      const local = await readLocalProjectBoard()
      if (!isCurrent(current) || state.value !== snapshot) throw new Error('清单已更改，请重试。')
      if (revision !== snapshot.cloud.revision) return { status: 'conflict', board: snapshot.cloud }
      if (local.revision !== snapshot.localRevision) {
        await refresh()
        return { status: 'conflict', board: readyBoard() }
      }
      const addsPlanning = ('projectId' in command && command.projectId === inboxProjectId)
        || ('plan' in command && command.plan !== undefined) || 'destinationProjectId' in command
      if (snapshot.cloud.supportsPlanning !== true && addsPlanning) {
        state.value = { kind: 'offline', message: planningUpgradeNotice }
        throw new Error('已切换到本机清单，请重试保存。')
      }
      const result = await saveCloud(snapshot.cloud, command).catch(async error => {
        // 响应丢失时服务端可能已经保存，先核对云端，再让用户重试原草稿。
        if (isCurrent(current) && state.value === snapshot) await refresh()
        throw error
      })
      if (!isCurrent(current)) throw new Error('当前会话已更改，请重试。')
      if (result.status === 'saved' && result.board.revision === snapshot.cloud.revision) return result
      try {
        if (!(await mirror(current, local.revision, result.board)) && isCurrent(current)) {
          await refresh()
          const refreshed = state.value
          if (refreshed.kind === 'ready') return { ...result, board: refreshed.cloud }
        }
      } catch {
        if (isCurrent(current)) state.value = { kind: 'error', message: '更新本机清单失败，请重新同步。' }
      }
      return result
    },
  }

  watch(connection, current => {
    choosing.value = false
    if (current) void refresh()
    else state.value = { kind: 'local' }
  }, { immediate: true })

  return { state, choosing, session: readonly(connection), refresh, choose, accountApi }
}

export type ProjectTodosSync = ReturnType<typeof createProjectTodosSync>
