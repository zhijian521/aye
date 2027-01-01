import { t } from '../../localization'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import type { ProjectBoard, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { isSingleTaskChange } from './desktop-board'
import { applyProjectTodoCommand, localProjectTodos, withCompletionDate } from './local-project-todos'
import { conflictNotice, isTodoReorder, type ProjectTodosSync } from './project-todos-sync'

export function useProjectBoard(sync: ProjectTodosSync, view: () => 'home' | 'calendar' | 'agenda') {
    const state = sync.state
    const isLocal = computed(() => ['local', 'offline', 'capacity'].includes(state.value.kind))
    const localApi = computed(() => sync.desktopBoard?.api ?? localProjectTodos)
    const api = computed(() =>
        isLocal.value ? localApi.value : state.value.kind === 'ready' ? sync.accountApi : undefined,
    )
    const localBoard = sync.localBoard
    const preview = shallowRef<{ base: ProjectBoard; projects: TodoProject[] }>()
    const board = computed(() => {
        if (isLocal.value) return localBoard.value
        const snapshot = state.value
        if (snapshot.kind === 'ready') return sync.visibleBoard(snapshot)
        if (snapshot.kind === 'checking') return snapshot.cloud
    })
    const visibleProjects = computed(() => {
        const pending = isLocal.value ? preview.value : (sync.writePreview.value ?? preview.value)
        return pending && pending.base === board.value ? pending.projects : (board.value?.projects ?? [])
    })
    const loading = ref(false)
    const loadError = ref('')
    const saving = ref(false)
    const busy = computed(() => loading.value || saving.value || sync.writing.value || !api.value || !board.value)
    let loadId = 0
    let writeId = 0
    // Reads belong to this view. A pending save can still update the shared board after navigation.
    onScopeDispose(() => {
        ++loadId
        loading.value = false
    })

    async function load() {
        if (!isLocal.value) return
        const request = ++loadId
        const base = localBoard.value
        const session = sync.session.value
        const current = () => request === loadId && isLocal.value && sync.session.value === session
        loading.value = true
        loadError.value = ''
        try {
            const next = await localApi.value.load()
            if (current() && localBoard.value === base) localBoard.value = next
        } catch (error) {
            if (current()) loadError.value = error instanceof Error ? error.message : t('todos.localReadError')
        } finally {
            if (request === loadId) loading.value = false
        }
    }

    if (sync.workspace) {
        watch(
            sync.workspace.current,
            (space) => {
                ++writeId
                ++loadId
                preview.value = undefined
                saving.value = loading.value = false
                if (!isLocal.value) return
                localBoard.value = undefined
                if (space) void load()
            },
            { flush: 'sync' },
        )
        watch(sync.workspace.changed, () => {
            if (isLocal.value && !saving.value) void load()
        })
    }
    watch(
        sync.session,
        () => {
            ++writeId
            preview.value = undefined
            saving.value = false
        },
        { flush: 'sync' },
    )
    watch(
        [isLocal, sync.session],
        ([local], previous) => {
            ++loadId
            if (previous.length) localBoard.value = undefined
            loading.value = false
            loadError.value = ''
            if (local) void load()
        },
        { immediate: true },
    )

    async function save(command: ProjectTodoCommand) {
        const target = api.value
        const base = board.value
        if (!target || !base || busy.value) return t('common.operationPending')
        const request = ++writeId
        const session = sync.session.value
        const space = sync.workspace?.current.value
        const sameSession = () => session === sync.session.value && space === sync.workspace?.current.value
        const local = target === localApi.value
        saving.value = true
        try {
            const currentView = view()
            const calendarPreview =
                currentView === 'calendar' &&
                (command.type === 'task.create' || (local && command.type === 'task.edit'))
            const desktop = local && space ? sync.desktopBoard : undefined
            if (local && !desktop) command = withCompletionDate(command)
            const single = desktop && isSingleTaskChange(command)
            const shouldPreview =
                (local && command.type === 'task.complete' && currentView !== 'agenda') || calendarPreview
            if ((local && isTodoReorder(command)) || (!single && shouldPreview)) {
                const projects = structuredClone(base.projects)
                if (applyProjectTodoCommand(projects, command)) preview.value = { base, projects }
            }
            const result =
                desktop && space && single
                    ? await desktop.saveInSpace(space, base.revision, command, crypto.randomUUID(), sameSession, {
                          base,
                          preview: (projects) => {
                              if (shouldPreview) preview.value = { base, projects }
                          },
                      })
                    : await target.save(base.revision, command)
            if (!sameSession()) return t('todos.sessionChanged')
            if ((local || result.pendingSync) && isLocal.value) {
                ++loadId
                loading.value = false
                loadError.value = ''
                localBoard.value = result.board
            }
            return result.status === 'conflict' ? conflictNotice : ''
        } catch (error) {
            return error instanceof Error ? error.message : t('todos.operationFailed')
        } finally {
            if (request === writeId) {
                preview.value = undefined
                saving.value = false
            }
        }
    }

    return { state, isLocal, api, board, visibleProjects, loading, loadError, saving, busy, load, save }
}
