import type { Exchange } from '../../contracts/todo-exchange'
import { createTransfer } from './transfer'
import { t } from '../../localization'
import { computed, readonly, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type { Workspace } from '../../shared/workspace'
import { createDesktopBoard } from './desktop-board'
import { AccountHttpError, AccountNetworkError } from '../../contracts/account-service'
import type {
    ProjectBoard,
    ProjectTodoCommand,
    ProjectTodosApi,
    ProjectTodosArchiveApi,
    ProjectTodosCloudApi,
    TodoArchiveQuery,
    TodoArchiveScope,
    TodoProject,
} from '../../contracts/project-todos'
import { createMessageQueue } from '../../ui/message'
import {
    applyProjectTodoCommand,
    mirrorProjectBoard,
    projectBoardBytes,
    projectBoardLimit,
    readLocalProjectBoard,
    recordProjectUpload,
    saveOwnedProjectCommand,
    withCompletionDate,
} from './local-project-todos'
import type { LocalProjectBoard } from './local-project-todos'
import { taskPlanContent } from './task-planning'

interface Connection {
    owner: string
    session: number
}

type SyncState =
    | { kind: 'local' }
    | { kind: 'checking'; cloud?: ProjectBoard }
    | { kind: 'capacity' }
    | { kind: 'offline'; message: string; disconnected?: boolean; rejectedUpload?: boolean }
    | { kind: 'ready'; cloud: ProjectBoard; localRevision: number; local?: LocalProjectBoard }
    | {
          kind: 'conflict'
          local: LocalProjectBoard
          cloud: ProjectBoard
          differentOwner: boolean
          localUploadIssue?: string
          message?: string
      }
    | { kind: 'error'; message: string }

type DataSource = 'local' | 'cloud'
const changedNotice = 'syncSettings.changedDuringReview'
export const conflictNotice = '项目板已更新。请核对最新内容后重试。'
const encoder = new TextEncoder()

export function isTodoReorder(command: ProjectTodoCommand) {
    return command.type === 'project.reorder' || command.type === 'task.reorder'
}

export function previewsCloudWrite(command: ProjectTodoCommand) {
    return (
        isTodoReorder(command) ||
        command.type === 'task.complete' ||
        command.type === 'task.edit' ||
        command.type === 'task.delete' ||
        command.type === 'project.edit' ||
        command.type === 'project.delete'
    )
}

function contentOf(projects: TodoProject[]) {
    // MySQL 和 IndexedDB 返回的对象属性顺序可能不同。只比较清单内容及项目、任务的顺序。
    return JSON.stringify(
        projects.map((project) => [
            project.id,
            project.title,
            project.archived,
            project.tasks.map((task) => {
                const fields = [task.id, task.title, task.description, task.dueDate, task.completed]
                const plan = taskPlanContent(task.plan)
                // Preserve prior fingerprints for tasks without a completion date.
                return task.completedOn
                    ? [...fields, plan ?? null, task.completedOn]
                    : plan
                      ? [...fields, plan]
                      : fields
            }),
            ...(project.description || project.dueDate ? [[project.description ?? '', project.dueDate ?? null]] : []),
        ]),
    )
}

async function fingerprint(content: string) {
    if (!crypto.subtle) return
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(content))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function syncDirection(
    local: LocalProjectBoard,
    cloud: ProjectBoard,
    owner: string,
): Promise<DataSource | 'same' | 'conflict'> {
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
        const [localFingerprint, cloudFingerprint] = await Promise.all([
            fingerprint(localContent),
            fingerprint(cloudContent),
        ])
        if (localFingerprint === local.lastSync.fingerprint) return 'cloud'
        if (cloudFingerprint === local.lastSync.fingerprint) return 'local'
    }
    // Only bootstrap from the non-empty side if the boards have never been synchronized.
    if (!local.lastSync && !local.projects.length) return 'cloud'
    if (!local.lastSync && !cloud.projects.length) return 'local'
    return 'conflict'
}

function exceedsUploadLimit(local: LocalProjectBoard, cloud: ProjectBoard) {
    return projectBoardBytes({ revision: cloud.revision + 1, projects: local.projects }) > projectBoardLimit
}

function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : t('syncSettings.failedToSync')
}

/** 在账号会话期间核对清单，并补传已保存在本机的待办。 */
export function createProjectTodosSync(
    connection: Readonly<Ref<Connection | undefined>>,
    cloudApi: ProjectTodosCloudApi,
    archiveApi: ProjectTodosArchiveApi,
    workspace?: Workspace,
    exchange?: (generation: number) => Exchange,
) {
    const desktopBoard = workspace && createDesktopBoard(workspace)
    const onlineHistory = ref(false)
    const canBrowseOnline = computed(() => {
        const space = workspace?.current.value
        return (
            !!space?.owner &&
            !!space.settings.recentOnly &&
            space.settings.todos &&
            !space.settings.paused &&
            space.owner === connection.value?.owner
        )
    })
    watch(
        [canBrowseOnline, connection],
        () => {
            onlineHistory.value = false
        },
        { flush: 'sync' },
    )
    const localArchive = computed(() => (onlineHistory.value && canBrowseOnline.value ? undefined : desktopBoard))
    const transfer =
        workspace &&
        desktopBoard &&
        createTransfer(
            workspace,
            desktopBoard.ready,
            () => {
                const space = workspace.current.value
                const auth = connection.value
                if (auth && auth.owner === space?.owner && space.settings.todos && !space.settings.paused)
                    return exchange?.(auth.session)
            },
            desktopBoard.invalidateDate,
        )
    if (workspace && transfer) {
        watch(
            [
                workspace.current,
                connection,
                () => workspace.current.value?.settings.todos,
                () => workspace.current.value?.settings.paused,
                () => workspace.current.value?.settings.recentOnly,
            ],
            () => {
                transfer.reset()
                transfer.schedule()
            },
            { immediate: true, flush: 'sync' },
        )
        watch(workspace.edited, () => transfer.schedule())
    }
    const state = shallowRef<SyncState>({ kind: 'local' })
    const choosing = ref(false)
    const lastSynced = ref(0)
    let polling: Connection | undefined
    const writingConnection = shallowRef<Connection>()
    const writing = computed(() => !!connection.value && writingConnection.value === connection.value)
    const applyingConnection = shallowRef<Connection>()
    const applyingChanges = computed(() => !!connection.value && applyingConnection.value === connection.value)
    const uploadingConnection = shallowRef<Connection>()
    const uploading = computed(() => !!connection.value && uploadingConnection.value === connection.value)
    const preview = shallowRef<{ connection: Connection; base: ProjectBoard; projects: TodoProject[] }>()
    const writePreview = computed(() => (preview.value?.connection === connection.value ? preview.value : undefined))
    const messages = createMessageQueue()
    let pending: { connection: Connection; task: Promise<ProjectBoard | undefined> } | undefined

    const isCurrent = (current: Connection) => connection.value === current
    const isDisconnected = () => state.value.kind === 'offline' && state.value.disconnected === true
    const readBoth = () => Promise.all([readLocalProjectBoard(), cloudApi.load()])

    function showConflict(local: LocalProjectBoard, cloud: ProjectBoard, current: Connection, message?: string) {
        if (!isCurrent(current)) return
        const localUploadIssue = exceedsUploadLimit(local, cloud) ? t('syncSettings.capacityShort') : undefined
        state.value = {
            kind: 'conflict',
            local,
            cloud,
            differentOwner: !!local.lastSync && local.lastSync.owner !== current.owner,
            localUploadIssue,
            message,
        }
    }

    async function mirror(current: Connection, localRevision: number, cloud: ProjectBoard) {
        if (!isCurrent(current)) return false
        const baseline = await fingerprint(contentOf(cloud.projects))
        if (!isCurrent(current)) return false
        const written = await mirrorProjectBoard(localRevision, cloud, current.owner, baseline, () =>
            isCurrent(current),
        )
        if (!isCurrent(current) || !written) return false
        state.value = { kind: 'ready', cloud, localRevision: written.revision }
        return true
    }

    async function reconcile(current: Connection, firstRead?: Awaited<ReturnType<typeof readBoth>>) {
        for (let attempt = 0; attempt < 3 && isCurrent(current); attempt++) {
            const [local, cloud] = (attempt === 0 && firstRead) || (await readBoth())
            if (!isCurrent(current)) return
            const direction = await syncDirection(local, cloud, current.owner)
            if (!isCurrent(current)) return
            if (direction === 'conflict') {
                showConflict(local, cloud, current)
                return
            }
            if (
                direction === 'same' &&
                local.lastSync?.owner === current.owner &&
                local.lastSync.cloudRevision === cloud.revision &&
                local.lastSync.localRevision === local.revision &&
                (local.lastSync.fingerprint || !crypto.subtle)
            ) {
                state.value = { kind: 'ready', cloud, localRevision: local.revision }
                return cloud
            }
            if (direction !== 'local') {
                if (direction === 'cloud') applyingConnection.value = current
                if (await mirror(current, local.revision, cloud)) return cloud
                continue
            }
            if (exceedsUploadLimit(local, cloud)) {
                state.value = { kind: 'capacity' }
                return
            }
            if (!uploading.value) applyingConnection.value = current
            let result: Awaited<ReturnType<ProjectTodosCloudApi['replace']>>
            try {
                result = await cloudApi.replace(cloud.revision, local.projects)
            } catch (error) {
                if (!isCurrent(current) || !uploading.value || !(error instanceof AccountNetworkError)) throw error
                const observed = await cloudApi.load().catch(() => undefined)
                if (
                    !observed ||
                    observed.revision <= cloud.revision ||
                    contentOf(observed.projects) !== contentOf(local.projects)
                )
                    throw error
                result = { status: 'saved', board: observed }
            }
            if (result.status !== 'saved' || !isCurrent(current)) continue
            if (await mirror(current, local.revision, result.board)) return
            if (contentOf(result.board.projects) === contentOf(local.projects)) {
                const baseline = await fingerprint(contentOf(result.board.projects))
                await recordProjectUpload(local, result.board, current.owner, baseline, () => isCurrent(current))
            }
        }
        if (isCurrent(current)) throw new Error(t('syncSettings.concurrentUpdate'))
    }

    async function reconcileConnection({
        keepBoard = true,
        announce = true,
        firstRead,
        background = false,
    }: {
        keepBoard?: boolean
        announce?: boolean
        firstRead?: Awaited<ReturnType<typeof readBoth>>
        background?: boolean
    } = {}) {
        const current = connection.value
        if (!current) return
        if (pending?.connection === current) return pending.task
        const previous = state.value
        if (background) uploadingConnection.value = current
        else
            state.value = {
                kind: 'checking',
                cloud: keepBoard && previous.kind === 'ready' ? previous.cloud : undefined,
            }
        const task = reconcile(current, firstRead)
            .then((observed) => {
                if (announce && isCurrent(current) && applyingChanges.value && state.value.kind === 'ready')
                    lastSynced.value = Date.now()
                if (background && isCurrent(current) && state.value.kind === 'conflict') {
                    messages.warning(t('syncSettings.todoUploadPending', { error: t('syncSettings.resolveFirst') }))
                }
                return observed
            })
            .catch(async (error) => {
                const local = await readLocalProjectBoard().catch(() => undefined)
                if (isCurrent(current)) {
                    const message = errorMessage(error)
                    const hasPendingChanges =
                        local?.lastSync?.owner === current.owner && local.lastSync.localRevision !== local.revision
                    const refused = error instanceof AccountHttpError && error.status !== 404
                    const rejectedUpload = hasPendingChanges && refused && error.status < 500 && error.status !== 429
                    state.value =
                        refused && !hasPendingChanges
                            ? { kind: 'error', message }
                            : {
                                  kind: 'offline',
                                  message,
                                  disconnected: error instanceof AccountNetworkError,
                                  rejectedUpload,
                              }
                    if (hasPendingChanges && previous.kind !== 'offline')
                        messages.warning(t('syncSettings.todoUploadPending', { error: message }))
                }
                return undefined
            })
            .finally(() => {
                if (applyingConnection.value === current) applyingConnection.value = undefined
                if (uploadingConnection.value === current) uploadingConnection.value = undefined
            })
        pending = { connection: current, task }
        const observed = await task
        if (pending?.task === task) pending = undefined
        return observed
    }

    async function refresh() {
        if (transfer) return transfer.run(true)
        if (!writing.value) {
            const background = state.value.kind === 'ready' ? !!state.value.local : state.value.kind === 'offline'
            await reconcileConnection({ background, announce: !background })
        }
    }

    async function poll(reconnected = false) {
        if (desktopBoard && workspace && transfer) {
            const space = workspace.current.value
            if (!space) return
            const session = connection.value
            const current = () => workspace.current.value === space && connection.value === session
            try {
                await desktopBoard.checkDate(space)
                if (!current()) return
                if (reconnected) await transfer.reconnect()
                else if (!transfer.busy.value) await transfer.run()
            } catch (error) {
                if (current()) workspace.problem.value = errorMessage(error)
            }
            return
        }
        const current = connection.value
        const snapshot = state.value
        if (!current || writing.value || pending?.connection === current || polling === current || choosing.value)
            return
        if (snapshot.kind === 'conflict') return
        if (snapshot.kind === 'offline' && snapshot.rejectedUpload) return
        if (snapshot.kind !== 'ready' || snapshot.local) return refresh()
        polling = current
        // Keep the board interactive on an unchanged background read; discard probes that overlap a write.
        let changed = false
        let firstRead: Awaited<ReturnType<typeof readBoth>> | undefined
        try {
            firstRead = await readBoth()
            const [local, cloud] = firstRead
            changed =
                local.revision !== snapshot.localRevision ||
                cloud.revision !== snapshot.cloud.revision ||
                contentOf(cloud.projects) !== contentOf(snapshot.cloud.projects)
        } catch {
            changed = true
        } finally {
            if (polling === current) polling = undefined
        }
        if (changed && isCurrent(current) && state.value === snapshot && !writing.value)
            await reconcileConnection({ firstRead })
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
                showConflict(local, cloud, current, t(changedNotice))
                return
            }
            if (source === 'local' && exceedsUploadLimit(local, cloud)) {
                showConflict(local, cloud, current)
                return
            }
            const selected =
                source === 'local'
                    ? await cloudApi.replace(cloud.revision, local.projects)
                    : { status: 'saved', board: cloud }
            if (!isCurrent(current)) return
            if (selected.status === 'saved' && (await mirror(current, local.revision, selected.board))) {
                lastSynced.value = Date.now()
                return
            }
            if (!isCurrent(current)) return
            const [updatedLocal, updatedCloud] = await readBoth()
            showConflict(updatedLocal, updatedCloud, current, t(changedNotice))
        } catch (error) {
            if (isCurrent(current)) state.value = { ...conflict, message: errorMessage(error) }
        } finally {
            if (isCurrent(current)) choosing.value = false
        }
    }

    async function readArchive<Result>(run: () => Promise<Result>) {
        const current = connection.value
        if (!current) throw new Error(t('todos.archiveSignIn'))
        const result = await run()
        if (!isCurrent(current)) throw new Error(t('todos.sessionChanged'))
        return result
    }

    const listArchived = (query: TodoArchiveQuery) =>
        localArchive.value?.list(query) ?? readArchive(() => archiveApi.list(query))
    const readArchived = (archiveId: string) =>
        localArchive.value?.detail(archiveId) ?? readArchive(() => archiveApi.detail(archiveId))
    const archiveStats = () => localArchive.value?.stats() ?? readArchive(archiveApi.stats)

    async function updateArchivedTasks<Result extends { status: 'saved' | 'conflict'; board: ProjectBoard }>(
        run: (revision: number) => Promise<Result>,
    ) {
        const current = connection.value
        const snapshot = state.value
        if (!current) return { error: t('todos.archiveSignIn') }
        if (snapshot.kind !== 'ready' || snapshot.local) return { error: t('todos.archiveSyncFirst') }
        if (writing.value) return { error: t('common.operationPending') }
        writingConnection.value = current
        try {
            const result = await run(snapshot.cloud.revision)
            if (!isCurrent(current)) return { error: t('todos.sessionChanged') }
            if (result.status === 'conflict') {
                await reconcileConnection()
                return { error: t('todos.archiveListChanged') }
            }
            if (
                result.board.revision !== snapshot.cloud.revision &&
                !(await mirror(current, snapshot.localRevision, result.board))
            ) {
                if (isCurrent(current)) await reconcileConnection()
                return { error: t('todos.archiveListChanged') }
            }
            lastSynced.value = Date.now()
            return { error: '', result }
        } catch (error) {
            return { error: errorMessage(error) }
        } finally {
            if (writingConnection.value === current) writingConnection.value = undefined
        }
    }

    async function archiveCompleted(scope: TodoArchiveScope, expected: number | undefined) {
        if (localArchive.value) {
            try {
                return { error: '', archived: await localArchive.value.archive(scope, expected) }
            } catch (error) {
                return { error: errorMessage(error), archived: 0 }
            }
        }
        const { error, result } = await updateArchivedTasks((revision) => archiveApi.archiveCompleted(revision, scope))
        return { error, archived: result?.status === 'saved' && 'archived' in result ? result.archived : 0 }
    }

    async function restoreArchived(archiveId: string, expected: number | undefined) {
        if (localArchive.value) {
            try {
                await localArchive.value.restore(archiveId, expected)
                return ''
            } catch (error) {
                return errorMessage(error)
            }
        }
        return (await updateArchivedTasks((revision) => archiveApi.restore(revision, archiveId))).error
    }

    function readyBoard() {
        const snapshot = state.value
        if (snapshot.kind !== 'ready') {
            throw new Error(snapshot.kind === 'conflict' ? t('syncSettings.resolveFirst') : t('syncSettings.syncFirst'))
        }
        return visibleBoard(snapshot)
    }

    function visibleBoard(snapshot: Extract<SyncState, { kind: 'ready' }>) {
        return snapshot.local ? { ...snapshot.cloud, projects: snapshot.local.projects } : snapshot.cloud
    }

    const accountApi: ProjectTodosApi = {
        async load() {
            return readyBoard()
        },
        async save(revision, command) {
            const current = connection.value
            const snapshot = state.value
            if (!current || snapshot.kind !== 'ready') throw new Error(t('syncSettings.syncFirst'))
            // The page can unmount during a write; the revision lock belongs to the account session.
            if (writing.value) throw new Error(t('common.operationPending'))
            writingConnection.value = current
            try {
                command = withCompletionDate(command)
                if (command.type === 'task.create' || snapshot.local) {
                    if (revision !== snapshot.cloud.revision)
                        return { status: 'conflict', board: visibleBoard(snapshot) }
                    const saved = await saveOwnedProjectCommand(current.owner, snapshot.localRevision, command, () =>
                        isCurrent(current),
                    )
                    if (!isCurrent(current)) throw new Error(t('todos.sessionChanged'))
                    if (!saved) {
                        if (!uploading.value) await reconcileConnection()
                        return {
                            status: 'conflict',
                            board: state.value.kind === 'ready' ? visibleBoard(state.value) : visibleBoard(snapshot),
                        }
                    }
                    const updated = { ...snapshot, localRevision: saved.board.revision, local: saved.board }
                    if (state.value.kind === 'ready') state.value = updated
                    return saved
                }
                const base = snapshot.cloud
                let expected: TodoProject[] | undefined
                const previewWrite = previewsCloudWrite(command)
                if (revision === base.revision && (previewWrite || command.type === 'project.create')) {
                    const projects = structuredClone(base.projects)
                    if (applyProjectTodoCommand(projects, command)) expected = projects
                }
                preview.value = previewWrite && expected ? { connection: current, base, projects: expected } : undefined
                return await saveAccount(current, snapshot, revision, command, expected)
            } finally {
                if (writingConnection.value === current) {
                    preview.value = undefined
                    writingConnection.value = undefined
                    if (isCurrent(current) && state.value.kind === 'ready' && state.value.local) {
                        void reconcileConnection({ background: true, announce: false })
                    }
                }
            }
        },
    }

    async function saveAccount(
        current: Connection,
        snapshot: Extract<SyncState, { kind: 'ready' }>,
        revision: number,
        command: ProjectTodoCommand,
        expected?: TodoProject[],
    ): ReturnType<ProjectTodosApi['save']> {
        const local = await readLocalProjectBoard()
        if (!isCurrent(current) || state.value !== snapshot) throw new Error(t('syncSettings.listChanged'))
        if (revision !== snapshot.cloud.revision) return { status: 'conflict', board: snapshot.cloud }
        if (local.revision !== snapshot.localRevision) {
            await reconcileConnection()
            return { status: 'conflict', board: readyBoard() }
        }
        let result: Awaited<ReturnType<ProjectTodosApi['save']>>
        try {
            result = await cloudApi.save(revision, command)
        } catch (error) {
            if (error instanceof AccountHttpError && error.status >= 400 && error.status < 500) throw error
            // 回执丢失时，只用重新读到并已同步的下一版本确认保存，不能重发写入或仅检查目标是否消失。
            if (isCurrent(current) && state.value === snapshot) {
                const observed = await reconcileConnection({ announce: false })
                if (
                    isCurrent(current) &&
                    expected &&
                    observed?.revision === revision + 1 &&
                    contentOf(observed.projects) === contentOf(expected)
                ) {
                    lastSynced.value = Date.now()
                    return { status: 'saved', board: observed }
                }
                // Only defer when neither the write nor its verification could reach the service.
                if (error instanceof AccountNetworkError && isDisconnected() && isCurrent(current)) {
                    const saved = await saveOwnedProjectCommand(current.owner, local.revision, command, () =>
                        isCurrent(current),
                    )
                    if (saved && isCurrent(current)) return saved
                }
            }
            throw error
        }
        if (!isCurrent(current)) throw new Error(t('todos.sessionChanged'))
        if (result.status === 'saved' && result.board.revision === snapshot.cloud.revision) return result
        try {
            const mirrored = await mirror(current, local.revision, result.board)
            if (mirrored && result.status === 'saved') lastSynced.value = Date.now()
            if (!mirrored && isCurrent(current)) {
                await reconcileConnection()
                const refreshed = state.value
                if (refreshed.kind === 'ready') return { ...result, board: refreshed.cloud }
            }
        } catch {
            if (isCurrent(current)) state.value = { kind: 'error', message: t('syncSettings.localUpdateFailed') }
        }
        return result
    }

    watch(
        connection,
        (current) => {
            choosing.value = false
            lastSynced.value = 0
            messages.clear()
            if (current && !workspace) void reconcileConnection({ keepBoard: false })
            else state.value = { kind: 'local' }
        },
        { immediate: true },
    )

    return {
        workspace,
        localBoard: shallowRef<ProjectBoard>(),
        transfer,
        desktopBoard,
        canBrowseOnline,
        onlineHistory,
        localArchive,
        state,
        choosing,
        writing,
        applyingChanges,
        uploading,
        writePreview,
        messages,
        visibleBoard,
        lastSynced: readonly(lastSynced),
        session: readonly(connection),
        refresh,
        poll,
        choose,
        listArchived,
        readArchived,
        archiveStats,
        archiveCompleted,
        restoreArchived,
        accountApi,
    }
}

export type ProjectTodosSync = ReturnType<typeof createProjectTodosSync>
