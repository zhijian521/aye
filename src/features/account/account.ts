import { computed, ref, shallowRef } from 'vue'
import { AccountHttpError, AccountNetworkError } from '../../contracts/account-service'
import type { AccountOperation, AccountServiceTransport } from '../../contracts/account-service'
import type { Bookmark, BookmarksApi } from '../../contracts/bookmarks'
import type { HabitsCloudApi } from '../../contracts/habits'
import type { NotesCloudApi } from '../../contracts/notes'
import type { ProjectBoard, ProjectTodoCommand, ProjectTodosApi, ProjectTodosCloudApi, TaskPlan, TodoProject } from '../../contracts/project-todos'

type Identity = { id: string; username: string; nickname: string; avatar: string | null; role: 'member' | 'admin' }
export type Collection = 'users' | 'invites' | 'workspaces' | 'audit'
export type AdminRecord = { id: string | number } & Record<string, string | number | null>
export type UserChange = { id: string; action: 'enable' | 'disable' | 'revoke' }
  | { id: string; action: 'edit'; nickname: string; note: string }

const originKey = 'aye.account.service-origin'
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
  if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value)) throw new Error('请填写服务的根地址，不要附带路径、查询参数或账号信息。')
  const url = URL.parse(value)
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('请使用 HTTPS 服务地址；本机回环地址可使用 HTTP。')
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
    || (user.role !== 'member' && user.role !== 'admin')) throw new Error('账号服务响应格式不正确。')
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
    throw new Error('待办清单响应格式不正确。')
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
    throw new AccountNetworkError('无法连接服务，请检查地址、网络和浏览器跨域配置。本地工作台仍可使用。')
  }
  const invalidResponse = (message: string) => {
    if (response.status >= 400) return { status: response.status, data: { error: message } }
    throw new Error(message)
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) return invalidResponse('未收到 Aye 服务响应，请检查服务地址。')
  try { return { status: response.status, data: await response.json() } }
  catch { return invalidResponse('服务响应格式不正确。') }
}

export function createAccount({ device, sameOrigin, transport }: { device: string; sameOrigin: boolean; transport?: AccountServiceTransport }) {
  const user = shallowRef<Identity>()
  const sessionId = ref(0)
  const sessionNotice = ref('')
  const defaultOrigin = readOrigin(import.meta.env.VITE_AYE_SERVICE_ORIGIN ?? '')
  let savedOrigin = defaultOrigin
  try { savedOrigin = readOrigin(localStorage.getItem(originKey) ?? defaultOrigin) }
  catch { /* 本地存储不可用时仍可使用构建默认地址。 */ }
  const serviceOrigin = ref(savedOrigin)
  const available = computed(() => serviceOrigin.value ? !!transport || window.isSecureContext : sameOrigin && window.isSecureContext)
  // 只持有窗口内存令牌。连接代次也阻止旧服务的迟到结果覆盖新会话。
  let token = ''

  function clear() {
    sessionId.value++
    token = ''
    user.value = undefined
  }

  function changeOrigin(origin: string) {
    if (origin === serviceOrigin.value) return
    const authenticated = !!token
    clear()
    sessionNotice.value = authenticated ? '已切换服务，请在新服务重新登录。' : ''
    serviceOrigin.value = origin
  }

  window.addEventListener('storage', event => {
    if (event.key === originKey || event.key === null) changeOrigin(readOrigin(event.newValue ?? defaultOrigin))
  })

  async function send<T>(request: Parameters<AccountServiceTransport>[0]) {
    if (!request.origin && !sameOrigin) throw new Error('请先在「设置 → 通用」配置服务地址。')
    const call = request.origin && transport ? transport : requestWeb
    let response: Awaited<ReturnType<AccountServiceTransport>>
    try { response = await call(request) }
    catch (error) { throw error instanceof Error ? error : new Error(typeof error === 'string' ? error : errorMessage(error)) }
    return { status: response.status, data: response.data as T }
  }

  async function request<T>(operation: AccountOperation, { body, page, search, action, hash, since, through, offset }: Pick<Parameters<AccountServiceTransport>[0], 'body' | 'page' | 'search' | 'action' | 'hash' | 'since' | 'through' | 'offset'> = {}, expectedSession?: number): Promise<T> {
    const current = sessionId.value
    if (expectedSession !== undefined && expectedSession !== current) throw new Error('当前连接或会话已更改，请重试。')
    const sentToken = operation === 'login' || operation === 'register' ? '' : token
    const { status, data } = await send<T & { error?: string }>({ origin: serviceOrigin.value, operation, body, token: sentToken || undefined, page, search, action, hash, since, through, offset })
    if (current !== sessionId.value) throw new Error('当前连接或会话已更改，请重试。')
    if (status === 401 && sentToken) {
      clear()
      sessionNotice.value = '会话已失效，请重新登录。'
    }
    if (status === 404 && operation === 'readProjectTodos') throw new AccountHttpError(status, '当前账号服务不支持待办清单，请更新服务后重试。')
    if (status === 404 && operation === 'readHabits') throw new Error('当前账号服务不支持习惯同步，请更新服务。')
    if (status === 404 && operation === 'readNotesCatalog') throw new Error('当前账号服务不支持笔记同步，请更新服务。')
    if (status < 200 || status >= 300) throw new AccountHttpError(status, typeof data?.error === 'string' ? data.error : '请求失败，请稍后重试。')
    return data
  }

  async function updateProjectTodos(revision: number, command: ProjectTodoCommand | { type: 'board.replace'; projects: TodoProject[] }) {
    const result = await request<Awaited<ReturnType<ProjectTodosApi['save']>>>('updateProjectTodos', { body: { revision, command } })
    if (result?.status !== 'saved' && result?.status !== 'conflict') throw new Error('待办清单响应格式不正确。')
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
    user, sessionId, sessionNotice, serviceOrigin, available, sameOrigin, projectTodos, habits, notes, bookmarks, bookmarkIcon,
    async testService(input: string) {
      const origin = normalizeOrigin(input)
      const { status, data } = await send<{ service?: string; apiVersion?: number; status?: string }>({ origin, operation: 'health' })
      if (status !== 200 || data?.service !== 'aye' || data.apiVersion !== 1 || data.status !== 'ready') {
        throw new Error('未检测到就绪的 Aye v1 服务，请检查地址和数据库迁移。')
      }
    },
    setService(input: string) {
      const origin = normalizeOrigin(input)
      if (origin === serviceOrigin.value) return
      try { localStorage.setItem(originKey, origin) }
      catch { throw new Error('无法保存服务地址，请检查本地存储权限。') }
      const previous = token ? { origin: serviceOrigin.value, operation: 'logout' as const, body: {}, token } : undefined
      changeOrigin(origin)
      // 只向旧地址发送撤销；新地址从不会收到旧令牌。
      if (previous) void send(previous).catch(() => {})
    },
    async login(username: string, password: string) {
      const session = await request<{ user: Identity; token: string }>('login', { body: { username, password, device, version: __AYE_VERSION__ } })
      const identity = readIdentity(session?.user)
      if (typeof session.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(session.token)) throw new Error('账号服务未返回有效会话。')
      sessionId.value++
      token = session.token
      user.value = identity
      sessionNotice.value = ''
    },
    async saveProfile(nickname: string, avatarRgb?: string | null) {
      const result = await request<{ user: Identity }>('saveProfile', { body: { nickname, avatarRgb } })
      user.value = readIdentity(result?.user)
    },
    register: (username: string, password: string, invite: string) => request('register', { body: { username, password, invite } }),
    async logout() {
      const current = sessionId.value
      try { await request('logout', { body: {} }) }
      catch { if (current === sessionId.value) sessionNotice.value = '已退出本机。未能确认服务端撤销，可请管理员撤销会话。' }
      finally { if (current === sessionId.value) clear() }
    },
    async list(name: Collection, page: number, search: string, action?: string) {
      const result = await request<{ items: AdminRecord[]; more: boolean; appliedAction?: string | null }>(name, { page, search, action })
      // 旧版服务会忽略 action；不能把未筛选的记录当作筛选结果展示。
      if (name === 'audit' && action && result.appliedAction !== action) {
        throw new Error('当前账号服务不支持日志类型筛选，请更新服务或选择全部类型。')
      }
      return result
    },
    createInvite: (batch: string) => request<{ codes: string[] }>('createInvite', { body: { batch, count: 1, days: 7 } }),
    revokeInvite: (id: string) => request('revokeInvite', { body: { id } }),
    updateUser: (change: UserChange) => request('updateUser', { body: change }),
  }
}

export type Account = ReturnType<typeof createAccount>
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试。'
}
