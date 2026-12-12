import { serviceErrorKey, serviceErrorText } from './service-errors'
import { createAdminApi } from './admin/admin-api'
import { t } from '../../localization'
import { computed, ref, shallowRef } from 'vue'
import { AccountHttpError, AccountNetworkError } from '../../contracts/account-service'
import type { AccountOperation, AccountServiceTransport } from '../../contracts/account-service'
import type { Bookmark, BookmarksApi } from '../../contracts/bookmarks'
import type { HabitsCloudApi } from '../../contracts/habits'
import type { NotesCloudApi } from '../../contracts/notes'
import type { ProjectBoard, ProjectTodoCommand, ProjectTodosApi, ProjectTodosCloudApi, TaskPlan, TodoProject } from '../../contracts/project-todos'

type Identity = { id: string; username: string; nickname: string; avatar: string | null; role: 'member' | 'admin' }

const originKey = 'aye.account.service-origin'
const workspaceOwnerKey = 'aye.account.workspace-owner'
const operations = {
  health: ['GET', 'health'], login: ['POST', 'login'], register: ['POST', 'register'],
  logout: ['POST', 'logout'], saveProfile: ['PATCH', 'me'], users: ['GET', 'admin/users'],
  invites: ['GET', 'admin/invites'], workspaces: ['GET', 'admin/workspaces'], audit: ['GET', 'admin/audit'],
  createInvite: ['POST', 'admin/invites'], revokeInvite: ['POST', 'admin/revoke-invite'], updateUser: ['POST', 'admin/update-user'],
  readProjectTodos: ['GET', 'project-todos'], updateProjectTodos: ['POST', 'project-todos'],
  readHabits: ['GET', 'habits'], updateHabits: ['POST', 'habits'],
  readHabitChanges: ['GET', 'habits/changes'], updateHabitChanges: ['POST', 'habits/changes'],
  readNotesCatalog: ['GET', 'notes/catalog'], readNoteBody: ['GET', 'notes/body'],
  storeNoteBody: ['POST', 'notes/body'], updateNotesCatalog: ['POST', 'notes/catalog'],
  readBookmarks: ['GET', 'bookmarks'], updateBookmarks: ['POST', 'bookmarks'],
  readBookmarkIcon: ['GET', 'bookmark-icon'],
} satisfies Record<AccountOperation, readonly [string, string]>

function normalizeOrigin(input: string) {
  const value = input.trim()
  if (!value) return ''
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value)) throw new Error(t('account.invalidOrigin'))
  const url = URL.parse(value)
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error(t('account.requireHttps'))
  }
  return url.origin
}

function readOrigin(input: string) {
  try { return normalizeOrigin(input) }
  catch { return '' }
}

function readIdentity(value: unknown): Identity {
  const user = value as Partial<Identity> | null
  if (!user || typeof user.id !== 'string' || typeof user.username !== 'string' || typeof user.nickname !== 'string'
    || (user.role !== 'member' && user.role !== 'admin')) throw new Error(t('account.invalidUser'))
  const avatar = typeof user.avatar === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(user.avatar)
    && user.avatar.length < 42000 ? user.avatar : null
  return { id: user.id, username: user.username, nickname: user.nickname, role: user.role, avatar }
}

function isTaskPlan(plan: TaskPlan | null) {
  return plan && (plan.date === null || typeof plan.date === 'string') && (plan.link === null || typeof plan.link === 'string')
    && Array.isArray(plan.checklist) && plan.checklist.every(item => item && typeof item.id === 'string'
      && typeof item.title === 'string' && typeof item.completed === 'boolean')
}

function readProjectBoard(board: ProjectBoard | null): ProjectBoard {
  if (!board || !Number.isInteger(board.revision) || board.revision < 0 || !Array.isArray(board.projects)
    || board.projects.some(project => !project || typeof project.id !== 'string'
      || typeof project.title !== 'string' || typeof project.archived !== 'boolean' || !Array.isArray(project.tasks)
      || (project.description !== undefined && typeof project.description !== 'string')
      || (project.dueDate != null && (typeof project.dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(project.dueDate)))
      || project.tasks.some(task => !task || typeof task.id !== 'string' || typeof task.title !== 'string'
        || typeof task.description !== 'string' || typeof task.completed !== 'boolean'
        || (task.dueDate !== null && typeof task.dueDate !== 'string')
        || (task.completedOn !== undefined && (!task.completed || typeof task.completedOn !== 'string'
          || !/^\d{4}-\d{2}-\d{2}$/.test(task.completedOn)))
        || (task.plan !== undefined && !isTaskPlan(task.plan))))) {
    throw new Error(t('account.invalidTasks'))
  }
  return board
}

const requestWeb: AccountServiceTransport = async ({ origin, operation, body, token, page, search, action, hash, since, through, offset, host }) => {
  const [method, path] = operations[operation]
  const params = new URLSearchParams()
  if (page !== undefined && (operation === 'audit' || operation === 'users' || operation === 'workspaces' || operation === 'invites')) {
    params.set('page', String(page))
    params.set('search', search ?? '')
    if (operation === 'audit' && action) params.set('action', action)
  }
  if (operation === 'readHabitChanges') {
    for (const [key, value] of Object.entries({ since, through, offset })) {
      if (value !== undefined) params.set(key, String(value))
    }
  }
  if (operation === 'readNoteBody' && hash !== undefined) params.set('hash', hash)
  if (operation === 'readBookmarkIcon' && host) params.set('host', host)
  const query = params.size ? `?${params}` : ''
  let response: Response
  try {
    response = await fetch(`${origin}/api/v1/${path}${query}`, {
      method, credentials: 'omit', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000),
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new AccountNetworkError(t('account.networkError'))
  }
  const invalidResponse = (code: 'not_aye' | 'invalid_response') => {
    if (response.status >= 400) return { status: response.status, data: { code } }
    throw new Error(t(code === 'not_aye' ? 'account.notAye' : 'account.invalidResponse'))
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) return invalidResponse('not_aye')
  try { return { status: response.status, data: await response.json() } }
  catch { return invalidResponse('invalid_response') }
}

export function createAccount({ device, sameOrigin, transport }: { device: string; sameOrigin: boolean; transport?: AccountServiceTransport }) {
  const user = shallowRef<Identity>()
  const sessionId = ref(0)
  const sessionNoticeKey = ref<'account.serverChanged' | 'account.sessionExpired' | 'account.signOutUnconfirmed'>()
  const sessionNotice = computed(() => sessionNoticeKey.value ? t(sessionNoticeKey.value) : '')
  const clearSessionNotice = () => { sessionNoticeKey.value = undefined }
  const defaultOrigin = readOrigin(import.meta.env.VITE_AYE_SERVICE_ORIGIN ?? '')
  let savedOrigin = defaultOrigin
  try { savedOrigin = readOrigin(localStorage.getItem(originKey) ?? defaultOrigin) }
  catch { /* 本地存储不可用时仍可使用构建默认地址。 */ }
  const serviceOrigin = ref(savedOrigin)
  const available = computed(() => serviceOrigin.value ? !!transport || window.isSecureContext : sameOrigin && window.isSecureContext)
  const workspaceOrigin = computed(() => serviceOrigin.value || window.location.origin)
  const lastWorkspaceUser = shallowRef({ origin: workspaceOrigin.value, id: readWorkspaceUser(workspaceOrigin.value) })
  const workspaceOwner = computed(() => {
    const origin = workspaceOrigin.value
    const remembered = lastWorkspaceUser.value
    const id = user.value?.id ?? (remembered.origin === origin ? remembered.id : null)
    if (id !== null) return JSON.stringify([origin, id])
  })
  // 只持有窗口内存令牌。连接代次也阻止旧服务的迟到结果覆盖新会话。
  let token = ''

  function readWorkspaceUser(origin: string) {
    try { return localStorage.getItem(`${workspaceOwnerKey}:${origin}`) }
    catch { return null }
  }

  function rememberWorkspaceUser(id: string) {
    const origin = workspaceOrigin.value
    lastWorkspaceUser.value = { origin, id }
    try { localStorage.setItem(`${workspaceOwnerKey}:${origin}`, id) }
    catch { /* 本地存储不可用时仍可在当前窗口继续使用副本。 */ }
  }

  function clear() {
    sessionId.value++
    token = ''
    user.value = undefined
  }

  function changeOrigin(origin: string) {
    if (origin === serviceOrigin.value) return
    const authenticated = !!token
    clear()
    sessionNoticeKey.value = authenticated ? 'account.serverChanged' : undefined
    serviceOrigin.value = origin
    lastWorkspaceUser.value = { origin: workspaceOrigin.value, id: readWorkspaceUser(workspaceOrigin.value) }
  }

  window.addEventListener('storage', event => {
    if (event.key === originKey || event.key === null) changeOrigin(readOrigin(event.newValue ?? defaultOrigin))
  })

  async function send<T>(request: Parameters<AccountServiceTransport>[0]) {
    if (!request.origin && !sameOrigin) throw new Error(t('account.configureServer'))
    const call = request.origin && transport ? transport : requestWeb
    let response: Awaited<ReturnType<AccountServiceTransport>>
    try { response = await call(request) }
    catch (error) {
      if (error instanceof Error) throw error
      const key = error && typeof error === 'object' && 'code' in error ? serviceErrorKey(error.code) : undefined
      throw new Error(t(key ?? 'account.requestFailed'))
    }
    return { status: response.status, data: response.data as T }
  }

  async function request<T>(operation: AccountOperation, { body, page, search, action, hash, since, through, offset }: Pick<Parameters<AccountServiceTransport>[0], 'body' | 'page' | 'search' | 'action' | 'hash' | 'since' | 'through' | 'offset'> = {}, expectedSession?: number): Promise<T> {
    const current = sessionId.value
    if (expectedSession !== undefined && expectedSession !== current) throw new Error(t('account.sessionChanged'))
    const sentToken = operation === 'login' || operation === 'register' ? '' : token
    const { status, data } = await send<T & { code?: unknown; error?: unknown }>({ origin: serviceOrigin.value, operation, body, token: sentToken || undefined, page, search, action, hash, since, through, offset })
    if (current !== sessionId.value) throw new Error(t('account.sessionChanged'))
    if (status === 401 && sentToken) {
      clear()
      sessionNoticeKey.value = 'account.sessionExpired'
    }
    if (status === 404 && operation === 'readProjectTodos') throw new AccountHttpError(status, t('account.tasksUnsupported'))
    if (status === 404 && operation === 'readHabits') throw new Error(t('account.habitsUnsupported'))
    if (status === 404 && operation === 'readNotesCatalog') throw new Error(t('account.notesUnsupported'))
    if (status < 200 || status >= 300) throw new AccountHttpError(status, serviceErrorText(status, operation, data))
    return data
  }

  async function updateProjectTodos(revision: number, command: ProjectTodoCommand | { type: 'board.replace'; projects: TodoProject[] }) {
    const result = await request<Awaited<ReturnType<ProjectTodosApi['save']>>>('updateProjectTodos', { body: { revision, command } })
    if (result?.status !== 'saved' && result?.status !== 'conflict') throw new Error(t('account.invalidTasks'))
    return { status: result.status, board: readProjectBoard(result.board) }
  }

  const projectTodos: ProjectTodosCloudApi = {
    async load() {
      return readProjectBoard(await request('readProjectTodos'))
    },
    save: updateProjectTodos,
    replace: (revision, projects) => updateProjectTodos(revision, { type: 'board.replace', projects }),
  }
  function habits(generation: number): HabitsCloudApi {
    return {
      delta: {
        read: query => request('readHabitChanges', query, generation),
        write: (revision, changes) => request('updateHabitChanges', { body: { revision, changes } }, generation),
      },
      load: () => request('readHabits', {}, generation),
      save: (revision, habits) => request('updateHabits', { body: { revision, habits } }, generation),
    }
  }
  function notes(generation: number): NotesCloudApi {
    return {
      readCatalog: () => request('readNotesCatalog', {}, generation),
      readBody: hash => request('readNoteBody', { hash }, generation),
      storeBody: (hash, markdown) => request('storeNoteBody', { body: { hash, markdown } }, generation),
      saveCatalog: (revision, entries) => request('updateNotesCatalog', { body: { revision, entries } }, generation),
    }
  }

  function bookmarks(generation: number): BookmarksApi {
    return {
      load: async () => (await request<{ bookmarks: Bookmark[] }>('readBookmarks', {}, generation)).bookmarks,
      save: async changes => (await request<{ bookmarks: Bookmark[] }>('updateBookmarks', { body: { changes } }, generation)).bookmarks,
    }
  }

  async function bookmarkIcon(host: string, origin: string) {
    const { status, data } = await send<{ icon?: unknown }>({ origin, operation: 'readBookmarkIcon', host })
    if (status === 200 && typeof data?.icon === 'string' && data.icon.length <= 90_000
      && /^data:image\/(?:png|x-icon|jpeg|gif|webp|bmp|avif|svg\+xml);base64,[a-z\d+/]+=*$/i.test(data.icon)) return data.icon
  }

  return {
    user, sessionId, sessionNotice, clearSessionNotice, serviceOrigin, available, sameOrigin, workspaceOwner,
    projectTodos, habits, notes, bookmarks, bookmarkIcon,
    async testService(input: string) {
      const origin = normalizeOrigin(input)
      const { status, data } = await send<{ service?: string; apiVersion?: number; status?: string }>({ origin, operation: 'health' })
      if (status !== 200 || data?.service !== 'aye' || data.apiVersion !== 1 || data.status !== 'ready') {
        throw new Error(t('account.serverNotReady'))
      }
    },
    setService(input: string) {
      const origin = normalizeOrigin(input)
      if (origin === serviceOrigin.value) return
      try { localStorage.setItem(originKey, origin) }
      catch { throw new Error(t('account.originSaveFailed')) }
      const previous = token ? { origin: serviceOrigin.value, operation: 'logout' as const, body: {}, token } : undefined
      changeOrigin(origin)
      // 只向旧地址发送撤销；新地址从不会收到旧令牌。
      if (previous) void send(previous).catch(() => {})
    },
    async login(username: string, password: string) {
      const session = await request<{ user: Identity; token: string }>('login', { body: { username, password, device, version: __AYE_VERSION__ } })
      const identity = readIdentity(session?.user)
      if (typeof session.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(session.token)) throw new Error(t('account.invalidSession'))
      sessionId.value++
      token = session.token
      user.value = identity
      rememberWorkspaceUser(identity.id)
      clearSessionNotice()
    },
    async saveProfile(nickname: string, avatarRgb?: string | null) {
      const result = await request<{ user: Identity }>('saveProfile', { body: { nickname, avatarRgb } })
      user.value = readIdentity(result?.user)
    },
    register: (username: string, password: string, invite: string) => request('register', { body: { username, password, invite } }),
    async logout() {
      const current = sessionId.value
      try { await request('logout', { body: {} }) }
      catch { if (current === sessionId.value) sessionNoticeKey.value = 'account.signOutUnconfirmed' }
      finally { if (current === sessionId.value) clear() }
    },
    admin: createAdminApi(request),
  }
}

export type Account = ReturnType<typeof createAccount>
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : t('todos.operationFailed')
}
