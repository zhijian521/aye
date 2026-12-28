import { serviceErrorKey, serviceErrorText } from './service-errors'
import {
    forgetSession,
    readSession,
    saveSession,
    sessionKey,
    storedCredential,
    watchSessionActivity,
    type Credential,
} from './session'
import { createAdminApi } from './admin/admin-api'
import { t } from '../../localization'
import { computed, ref, shallowRef } from 'vue'
import { AccountHttpError, AccountNetworkError } from '../../contracts/account-service'
import type { AccountOperation, AccountServiceRequest, AccountServiceTransport } from '../../contracts/account-service'
import type { ProviderCloudApi } from '../../contracts/agent-provider'
import type { Bookmark, BookmarksApi } from '../../contracts/bookmarks'
import type { HomeShortcutsApi, ShortcutSnapshot } from '../../contracts/home-shortcuts'
import type { ReminderApi, ReminderSnapshot } from '../../contracts/reminders'
import type { HabitDeltaApi } from '../../contracts/habits'
import type { NoteRecoveryApi, NotesCloudApi } from '../../contracts/notes'
import type {
    ProjectBoard,
    ProjectTask,
    ProjectTodosArchiveApi,
    ProjectTodoCommand,
    ProjectTodosApi,
    ProjectTodosCloudApi,
    TaskPlan,
    TodoArchivePage,
    TodoArchiveStats,
    TodoProject,
} from '../../contracts/project-todos'

type Identity = { id: string; username: string; nickname: string; avatar: string | null; role: 'member' | 'admin' }
type RequestOptions = Pick<
    AccountServiceRequest,
    | 'body'
    | 'page'
    | 'limit'
    | 'search'
    | 'month'
    | 'projectId'
    | 'archiveId'
    | 'adminFilters'
    | 'action'
    | 'hash'
    | 'since'
    | 'through'
    | 'offset'
    | 'active'
>

const originKey = 'aye.account.service-origin'
const workspaceOwnerKey = 'aye.account.workspace-owner'
const operations = {
    watchFantasy: ['GET', 'fantasy/events'],
    timelineFantasy: ['POST', 'fantasy/timeline'],
    exchangeFantasy: ['POST', 'fantasy/changes'],
    exchangeTodos: ['POST', 'project-todos/changes'],
    health: ['GET', 'health'],
    login: ['POST', 'login'],
    register: ['POST', 'register'],
    logout: ['POST', 'logout'],
    me: ['GET', 'me'],
    saveProfile: ['PATCH', 'me'],
    users: ['GET', 'admin/users'],
    overview: ['GET', 'admin/overview'],
    batches: ['GET', 'admin/batches'],
    sessions: ['GET', 'admin/sessions'],
    revokeSession: ['POST', 'admin/revoke-session'],
    invites: ['GET', 'admin/invites'],
    workspaces: ['GET', 'admin/workspaces'],
    audit: ['GET', 'admin/audit'],
    createInvite: ['POST', 'admin/invites'],
    revokeInvite: ['POST', 'admin/revoke-invite'],
    updateUser: ['POST', 'admin/update-user'],
    readProjectTodos: ['GET', 'project-todos'],
    updateProjectTodos: ['POST', 'project-todos'],
    readTodoArchive: ['GET', 'project-todos/archive'],
    readTodoArchiveStats: ['GET', 'project-todos/archive/stats'],
    readTodoArchiveDetail: ['GET', 'project-todos/archive/detail'],
    archiveCompletedTodos: ['POST', 'project-todos/archive'],
    restoreArchivedTodo: ['POST', 'project-todos/archive/restore'],
    readHabitChanges: ['GET', 'habits/changes'],
    updateHabitChanges: ['POST', 'habits/changes'],
    createNoteRecovery: ['POST', 'notes/recovery/create'],
    openNoteRecovery: ['POST', 'notes/recovery/open'],
    readNotesCatalog: ['GET', 'notes/catalog'],
    readNoteBody: ['GET', 'notes/body'],
    storeNoteBody: ['POST', 'notes/body'],
    updateNotesCatalog: ['POST', 'notes/catalog'],
    readReminders: ['GET', 'reminders'],
    updateReminders: ['POST', 'reminders'],
    readBookmarks: ['GET', 'bookmarks'],
    updateBookmarks: ['POST', 'bookmarks'],
    readHomeShortcuts: ['GET', 'home-shortcuts'],
    updateHomeShortcuts: ['POST', 'home-shortcuts'],
    readAgentProviders: ['GET', 'agent/providers'],
    updateAgentProviders: ['POST', 'agent/providers'],
    readBookmarkIcon: ['GET', 'bookmark-icon'],
} satisfies Record<AccountOperation, readonly [string, string]>

function normalizeOrigin(input: string) {
    const value = input.trim()
    if (!value) return ''
    if (!/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value)) throw new Error(t('account.invalidOrigin'))
    const url = URL.parse(value)
    if (
        !url ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
    ) {
        throw new Error(t('account.requireHttps'))
    }
    return url.origin
}

function readOrigin(input: string) {
    try {
        return normalizeOrigin(input)
    } catch {
        return ''
    }
}

function readIdentity(value: unknown): Identity {
    const user = value as Partial<Identity> | null
    if (
        !user ||
        typeof user.id !== 'string' ||
        typeof user.username !== 'string' ||
        typeof user.nickname !== 'string' ||
        (user.role !== 'member' && user.role !== 'admin')
    )
        throw new Error(t('account.invalidUser'))
    const avatar =
        typeof user.avatar === 'string' &&
        /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(user.avatar) &&
        user.avatar.length < 42000
            ? user.avatar
            : null
    return { id: user.id, username: user.username, nickname: user.nickname, role: user.role, avatar }
}

function isTaskPlan(plan: TaskPlan | null) {
    return (
        plan &&
        (plan.link === null || typeof plan.link === 'string') &&
        Array.isArray(plan.checklist) &&
        plan.checklist.every(
            (item) =>
                item &&
                typeof item.id === 'string' &&
                typeof item.title === 'string' &&
                typeof item.completed === 'boolean',
        )
    )
}

function nonnegativeCount(value: number) {
    return Number.isSafeInteger(value) && value >= 0
}

function isProjectTask(task: ProjectTask | undefined) {
    return (
        !!task &&
        typeof task.id === 'string' &&
        typeof task.title === 'string' &&
        typeof task.description === 'string' &&
        typeof task.completed === 'boolean' &&
        (task.dueDate === null || typeof task.dueDate === 'string') &&
        (task.completedOn === undefined ||
            (task.completed && typeof task.completedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(task.completedOn))) &&
        (task.plan === undefined || isTaskPlan(task.plan))
    )
}

function readProjectBoard(board: ProjectBoard | null): ProjectBoard {
    if (
        !board ||
        !Number.isInteger(board.revision) ||
        board.revision < 0 ||
        !Array.isArray(board.projects) ||
        board.projects.some(
            (project) =>
                !project ||
                typeof project.id !== 'string' ||
                typeof project.title !== 'string' ||
                typeof project.archived !== 'boolean' ||
                !Array.isArray(project.tasks) ||
                (project.description !== undefined && typeof project.description !== 'string') ||
                (project.dueDate != null &&
                    (typeof project.dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(project.dueDate))) ||
                project.tasks.some((task) => !isProjectTask(task)),
        )
    ) {
        throw new Error(t('account.invalidTasks'))
    }
    return board
}

const requestWeb: AccountServiceTransport = async ({
    origin,
    operation,
    body,
    token,
    browserSession,
    active,
    page,
    limit,
    search,
    month,
    projectId,
    archiveId,
    adminFilters,
    action,
    hash,
    since,
    through,
    offset,
    host,
}) => {
    const [method, path] = operations[operation]
    const cookieLogin = operation === 'login' && (!origin || origin === window.location.origin)
    const params = new URLSearchParams()
    if (page !== undefined && ['users', 'invites', 'workspaces', 'audit', 'sessions', 'batches'].includes(operation)) {
        params.set('page', String(page))
        params.set('search', search ?? '')
        if (adminFilters) {
            for (const key of ['status', 'from', 'to', 'batch', 'match'] as const) {
                const value = adminFilters[key]
                if (value) params.set(key, value)
            }
        }
        if (operation === 'audit' && action) params.set('action', action)
    }
    if (operation === 'watchFantasy' && since !== undefined) params.set('since', String(since))
    if (operation === 'readHabitChanges') {
        for (const [key, value] of Object.entries({ since, through, offset })) {
            if (value !== undefined) params.set(key, String(value))
        }
    }
    if (operation === 'readNoteBody' && hash !== undefined) params.set('hash', hash)
    if (operation === 'readBookmarkIcon' && host) params.set('host', host)
    if (operation === 'readTodoArchive') {
        for (const [key, value] of Object.entries({ page, limit, search, month, projectId })) {
            if (value !== undefined) params.set(key, String(value))
        }
    }
    if (operation === 'readTodoArchiveDetail' && archiveId) params.set('archiveId', archiveId)
    const query = params.size ? `?${params}` : ''
    let response: Response
    try {
        const send = () =>
            fetch(`${origin}/api/v1/${path}${query}`, {
                method,
                credentials: cookieLogin || browserSession ? 'same-origin' : 'omit',
                redirect: 'manual',
                cache: 'no-store',
                signal: AbortSignal.timeout(15000),
                headers: {
                    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
                    ...(cookieLogin ? { 'X-Aye-Session': 'cookie' } : {}),
                    ...(active ? { 'X-Aye-Activity': 'active' } : {}),
                    ...(browserSession ? { Authorization: `Aye ${browserSession}` } : {}),
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: body === undefined ? undefined : JSON.stringify(body),
            })
        // 同源登录和退出都会改写同一个 Cookie，跨标签页按顺序等待响应头。
        const changesCookie = cookieLogin || (operation === 'logout' && browserSession)
        response = changesCookie && navigator.locks ? await navigator.locks.request(sessionKey, send) : await send()
    } catch {
        throw new AccountNetworkError(t('account.networkError'))
    }
    const invalidResponse = (code: 'not_aye' | 'invalid_response') => {
        if (response.status >= 400) return { status: response.status, data: { code } }
        throw new Error(t(code === 'not_aye' ? 'account.notAye' : 'account.invalidResponse'))
    }
    if (!response.headers.get('Content-Type')?.includes('application/json')) return invalidResponse('not_aye')
    try {
        return { status: response.status, data: await response.json() }
    } catch {
        return invalidResponse('invalid_response')
    }
}

export function createAccount({
    device,
    sameOrigin,
    transport,
}: {
    device: string
    sameOrigin: boolean
    transport?: AccountServiceTransport
}) {
    const user = shallowRef<Identity>()
    const sessionId = ref(0)
    const announcement = ref('')
    const sessionNoticeKey = ref<'account.serverChanged' | 'account.sessionExpired' | 'account.signOutUnconfirmed'>()
    const sessionNotice = computed(() => (sessionNoticeKey.value ? t(sessionNoticeKey.value) : ''))
    const clearSessionNotice = () => {
        sessionNoticeKey.value = undefined
    }
    const defaultOrigin = readOrigin(import.meta.env.VITE_AYE_SERVICE_ORIGIN ?? '')
    let savedOrigin = defaultOrigin
    try {
        savedOrigin = readOrigin(localStorage.getItem(originKey) ?? defaultOrigin)
    } catch {
        /* 本地存储不可用时仍可使用构建默认地址。 */
    }
    const serviceOrigin = ref(savedOrigin)
    const available = computed(() =>
        serviceOrigin.value ? !!transport || window.isSecureContext : sameOrigin && window.isSecureContext,
    )
    const workspaceOrigin = computed(() => serviceOrigin.value || window.location.origin)
    const lastWorkspaceUser = shallowRef({
        origin: workspaceOrigin.value,
        id: readWorkspaceUser(workspaceOrigin.value),
    })
    const workspaceOwner = computed(() => {
        const origin = workspaceOrigin.value
        const remembered = lastWorkspaceUser.value
        const id = user.value?.id ?? (remembered.origin === origin ? remembered.id : null)
        if (id !== null) return JSON.stringify([origin, id])
    })
    // 桌面开发版也由原生端核验身份，仍通过 Vite 代理访问本机服务。
    const native = () => !!(transport && (serviceOrigin.value || sameOrigin))
    let credential: Credential | undefined = available.value ? readSession(workspaceOrigin.value, native()) : undefined
    let rolling = !!credential
    let checking: { generation: number; active: boolean } | undefined
    let nextActivity = 0

    function readWorkspaceUser(origin: string) {
        try {
            return localStorage.getItem(`${workspaceOwnerKey}:${origin}`)
        } catch {
            return null
        }
    }

    function rememberWorkspaceUser(id: string) {
        const origin = workspaceOrigin.value
        lastWorkspaceUser.value = { origin, id }
        try {
            localStorage.setItem(`${workspaceOwnerKey}:${origin}`, id)
        } catch {
            /* 本地存储不可用时仍可在当前窗口继续使用副本。 */
        }
    }

    function clear() {
        providerRevision.value = undefined
        if (credential) forgetSession(workspaceOrigin.value, credential)
        credential = undefined
        rolling = false
        nextActivity = 0
        announcement.value = ''
        user.value = undefined
        sessionId.value++
    }

    function changeOrigin(origin: string) {
        if (origin === serviceOrigin.value) return
        const authenticated = !!credential
        clear()
        sessionNoticeKey.value = authenticated ? 'account.serverChanged' : undefined
        serviceOrigin.value = origin
        lastWorkspaceUser.value = { origin: workspaceOrigin.value, id: readWorkspaceUser(workspaceOrigin.value) }
    }

    watchSessionActivity(checkSession, (event) => {
        if (event.key === originKey || event.key === null) changeOrigin(readOrigin(event.newValue ?? defaultOrigin))
        if (
            credential &&
            (event.key === null ||
                (event.key === sessionKey &&
                    event.oldValue === JSON.stringify({ origin: workspaceOrigin.value, ...credential })))
        )
            clear()
    })

    async function send<T>(request: Parameters<AccountServiceTransport>[0]) {
        if (!request.origin && !sameOrigin) throw new Error(t('account.configureServer'))
        let response: Awaited<ReturnType<AccountServiceTransport>>
        try {
            response = transport
                ? await transport({ ...request, origin: request.origin || window.location.origin })
                : await requestWeb(request)
        } catch (error) {
            if (error instanceof Error) throw error
            const key = error && typeof error === 'object' && 'code' in error ? serviceErrorKey(error.code) : undefined
            throw new Error(t(key ?? 'account.requestFailed'))
        }
        return { status: response.status, data: response.data as T }
    }

    async function request<T>(
        operation: AccountOperation,
        options: RequestOptions = {},
        expectedSession?: number,
    ): Promise<T> {
        const current = sessionId.value
        if (expectedSession !== undefined && expectedSession !== current) throw new Error(t('account.sessionChanged'))
        const auth = operation === 'login' || operation === 'register' ? undefined : credential
        const { status, data } = await send<T & { code?: unknown; error?: unknown }>({
            ...options,
            origin: serviceOrigin.value,
            operation,
            ...auth,
        })
        if (current !== sessionId.value) throw new Error(t('account.sessionChanged'))
        if (status === 401 && auth) {
            clear()
            sessionNoticeKey.value = 'account.sessionExpired'
        }
        if (status === 404 && operation === 'exchangeTodos')
            throw new AccountHttpError(status, t('todos.archiveUnavailable'))
        if (status === 404 && operation === 'readProjectTodos')
            throw new AccountHttpError(status, t('account.tasksUnsupported'))
        if (status === 404 && (operation === 'readHabitChanges' || operation === 'updateHabitChanges'))
            throw new Error(t('account.habitsUnsupported'))
        if (status === 404 && (operation === 'createNoteRecovery' || operation === 'openNoteRecovery'))
            throw new Error(t('notes.recoveryDisabled'))
        if (status === 404 && operation === 'readNotesCatalog') throw new Error(t('account.notesUnsupported'))
        if (status < 200 || status >= 300) throw new AccountHttpError(status, serviceErrorText(status, operation, data))
        return data
    }

    function signIn(identity: Identity, notice?: unknown) {
        announcement.value = typeof notice === 'string' ? notice.slice(0, 500) : ''
        sessionId.value++
        user.value = identity
        rememberWorkspaceUser(identity.id)
        clearSessionNotice()
    }

    async function checkSession(active: boolean) {
        const current = sessionId.value
        if (!credential || !rolling) return
        if (active ? Date.now() < nextActivity : user.value) return
        if (checking?.generation === current) {
            if (active) checking.active = true
            return
        }
        const pending = { generation: current, active }
        checking = pending
        if (active) nextActivity = Date.now() + 60_000
        try {
            const result = await request<{ user: Identity; announcement?: string }>('me', { active })
            if (current !== sessionId.value || user.value) return
            signIn(readIdentity(result?.user), result.announcement)
            if (!active && pending.active) void checkSession(true)
        } catch {
            // 401 已由 request 清理。断网或服务暂不可用时保留凭据，重连再校验。
        } finally {
            if (checking === pending) checking = undefined
        }
    }

    async function updateProjectTodos(
        revision: number,
        command: ProjectTodoCommand | { type: 'board.replace'; projects: TodoProject[] },
    ) {
        const result = await request<Awaited<ReturnType<ProjectTodosApi['save']>>>('updateProjectTodos', {
            body: { revision, command },
        })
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
    const projectTodosArchive: ProjectTodosArchiveApi = {
        async list(query) {
            const result = await request<TodoArchivePage>('readTodoArchive', { ...query, limit: 25 })
            if (
                !result ||
                !nonnegativeCount(result.page) ||
                !nonnegativeCount(result.total) ||
                !nonnegativeCount(result.pageSize) ||
                result.pageSize < 1 ||
                !Array.isArray(result.items) ||
                result.items.length > result.pageSize ||
                result.items.some(
                    (item) =>
                        !item ||
                        typeof item.id !== 'string' ||
                        typeof item.title !== 'string' ||
                        typeof item.projectId !== 'string' ||
                        typeof item.projectTitle !== 'string' ||
                        (item.completedOn !== undefined &&
                            (typeof item.completedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.completedOn))) ||
                        typeof item.archivedAt !== 'string' ||
                        !Number.isFinite(Date.parse(item.archivedAt)),
                )
            ) {
                throw new Error(t('account.invalidTasks'))
            }
            return result
        },
        async detail(archiveId) {
            const result = await request<{ task: ProjectTask }>('readTodoArchiveDetail', { archiveId })
            if (!isProjectTask(result?.task) || !result.task.completed) throw new Error(t('account.invalidTasks'))
            return result.task
        },
        async stats() {
            const result = await request<TodoArchiveStats>('readTodoArchiveStats')
            if (
                !result ||
                !nonnegativeCount(result.total) ||
                !Array.isArray(result.months) ||
                !Array.isArray(result.projects) ||
                result.months.some(
                    (item) =>
                        !item ||
                        typeof item.month !== 'string' ||
                        !/^\d{4}-(0[1-9]|1[0-2])$/.test(item.month) ||
                        !nonnegativeCount(item.count),
                ) ||
                result.projects.some(
                    (item) =>
                        !item ||
                        typeof item.id !== 'string' ||
                        typeof item.title !== 'string' ||
                        !nonnegativeCount(item.count),
                )
            ) {
                throw new Error(t('account.invalidTasks'))
            }
            return result
        },
        async archiveCompleted(revision, scope) {
            const result = await request<Awaited<ReturnType<ProjectTodosArchiveApi['archiveCompleted']>>>(
                'archiveCompletedTodos',
                { body: { revision, scope } },
            )
            if ((result?.status !== 'saved' && result?.status !== 'conflict') || !nonnegativeCount(result.archived)) {
                throw new Error(t('account.invalidTasks'))
            }
            return { status: result.status, board: readProjectBoard(result.board), archived: result.archived }
        },
        async restore(revision, archiveId) {
            const result = await request<Awaited<ReturnType<ProjectTodosArchiveApi['restore']>>>(
                'restoreArchivedTodo',
                { body: { revision, archiveId } },
            )
            if (result?.status !== 'saved' && result?.status !== 'conflict') throw new Error(t('account.invalidTasks'))
            return { status: result.status, board: readProjectBoard(result.board) }
        },
    }
    function habits(generation: number): HabitDeltaApi {
        return {
            read: (query) => request('readHabitChanges', query, generation),
            write: (revision, changes) => request('updateHabitChanges', { body: { revision, changes } }, generation),
        }
    }
    function noteRecovery(generation: number): NoteRecoveryApi {
        return {
            create: () => request('createNoteRecovery', { body: {} }, generation),
            open: (ticket, password) => request('openNoteRecovery', { body: { ticket, password } }, generation),
        }
    }

    function notes(generation: number): NotesCloudApi {
        return {
            readCatalog: () => request('readNotesCatalog', {}, generation),
            readBody: (hash) => request('readNoteBody', { hash }, generation),
            storeBody: (hash, markdown) => request('storeNoteBody', { body: { hash, markdown } }, generation),
            saveCatalog: (revision, entries) =>
                request('updateNotesCatalog', { body: { revision, entries } }, generation),
        }
    }

    function reminders(generation: number): ReminderApi {
        return {
            load: () => request<ReminderSnapshot>('readReminders', {}, generation),
            save: (body) => request<ReminderSnapshot & { conflict: boolean }>('updateReminders', { body }, generation),
        }
    }

    function bookmarks(generation: number): BookmarksApi {
        return {
            load: async () => (await request<{ bookmarks: Bookmark[] }>('readBookmarks', {}, generation)).bookmarks,
            save: async (changes) =>
                (await request<{ bookmarks: Bookmark[] }>('updateBookmarks', { body: { changes } }, generation))
                    .bookmarks,
        }
    }

    function homeShortcuts(generation: number): HomeShortcutsApi {
        return {
            load: () => request<ShortcutSnapshot>('readHomeShortcuts', {}, generation),
            save: (body) =>
                request<ShortcutSnapshot & { conflict: boolean }>('updateHomeShortcuts', { body }, generation),
        }
    }

    const providerRevision = ref<number>()
    function agentProviders(generation: number): ProviderCloudApi {
        return {
            async load() {
                const result = await request<Awaited<ReturnType<ProviderCloudApi['load']>>>(
                    'readAgentProviders',
                    {},
                    generation,
                )
                if (generation === sessionId.value) providerRevision.value = result.revision
                return result
            },
            async save(body) {
                const result = await request<Awaited<ReturnType<ProviderCloudApi['save']>>>(
                    'updateAgentProviders',
                    { body },
                    generation,
                )
                if (generation === sessionId.value) providerRevision.value = result.snapshot?.revision
                return result
            },
        }
    }

    async function bookmarkIcon(host: string, origin: string) {
        const { status, data } = await send<{ icon?: unknown }>({ origin, operation: 'readBookmarkIcon', host })
        if (
            status === 200 &&
            typeof data?.icon === 'string' &&
            data.icon.length <= 90_000 &&
            /^data:image\/(?:png|x-icon|jpeg|gif|webp|bmp|avif|svg\+xml);base64,[a-z\d+/]+=*$/i.test(data.icon)
        )
            return data.icon
    }

    return {
        user,
        sessionId,
        announcement,
        sessionNotice,
        clearSessionNotice,
        serviceOrigin,
        available,
        sameOrigin,
        workspaceOwner,
        projectTodos,
        projectTodosArchive,
        providerRevision,
        inspectTodos: () =>
            request<{ version: number; tasks: number; archives: number; historyBytes: number }>('exchangeTodos', {
                body: { inspect: true },
            }),
        todoExchange(generation: number): import('../../contracts/todo-exchange').Exchange {
            return {
                send: (item) => request('exchangeTodos', { body: { send: item } }, generation),
                pull: (cursor) => request('exchangeTodos', { body: { pull: cursor } }, generation),
            }
        },
        watchFantasy: (generation: number, since: number) =>
            request<{ changed: boolean }>('watchFantasy', { since }, generation),
        timelineFantasy: (generation: number) => request<unknown>('timelineFantasy', { body: {} }, generation),
        exchangeFantasy: (generation: number, body: Record<string, unknown>) =>
            request<unknown>('exchangeFantasy', { body }, generation),
        habits,
        reminders,
        notes,
        noteRecovery,
        bookmarks,
        homeShortcuts,
        bookmarkIcon,
        agentProviders,
        async testService(input: string) {
            const origin = normalizeOrigin(input)
            const { status, data } = await send<{ service?: string; apiVersion?: number; status?: string }>({
                origin,
                operation: 'health',
            })
            if (status !== 200 || data?.service !== 'aye' || data.apiVersion !== 1 || data.status !== 'ready') {
                throw new Error(t('account.serverNotReady'))
            }
        },
        setService(input: string) {
            const origin = normalizeOrigin(input)
            if (origin === serviceOrigin.value) return
            try {
                localStorage.setItem(originKey, origin)
            } catch {
                throw new Error(t('account.originSaveFailed'))
            }
            const previous = credential
                ? { origin: serviceOrigin.value, operation: 'logout' as const, body: {}, ...credential }
                : undefined
            changeOrigin(origin)
            // 只向旧地址发送撤销；新地址从不会收到旧令牌。
            if (previous) void send(previous).catch(() => {})
        },
        async login(username: string, password: string) {
            if (credential && !user.value) clear()
            const session = await request<{ user: Identity; token?: string; rolling?: boolean; announcement?: string }>(
                'login',
                { body: { username, password, device, version: __AYE_VERSION__ } },
            )
            const identity = readIdentity(session?.user)
            const persistent = storedCredential(session, native(), workspaceOrigin.value)
            if (persistent) credential = persistent
            else if (typeof session.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(session.token))
                credential = { token: session.token }
            else throw new Error(t('account.invalidSession'))
            rolling = session.rolling === true
            if (rolling && persistent) saveSession(workspaceOrigin.value, persistent)
            nextActivity = Date.now() + 60_000
            signIn(identity, session.announcement)
        },
        async saveProfile(nickname: string, avatarRgb?: string | null) {
            const result = await request<{ user: Identity }>('saveProfile', { body: { nickname, avatarRgb } })
            user.value = readIdentity(result?.user)
        },
        register: (username: string, password: string, invite: string) =>
            request('register', { body: { username, password, invite } }),
        async logout() {
            const previous = { origin: serviceOrigin.value, operation: 'logout' as const, body: {}, ...credential }
            clear()
            const current = sessionId.value
            const response = await send(previous).catch(() => undefined)
            if (current === sessionId.value && response?.status !== 200 && response?.status !== 401) {
                sessionNoticeKey.value = 'account.signOutUnconfirmed'
            }
        },
        admin: createAdminApi(request),
    }
}

export type Account = ReturnType<typeof createAccount>
export function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : t('todos.operationFailed')
}
