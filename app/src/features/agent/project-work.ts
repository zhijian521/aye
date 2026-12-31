import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'

import {
    activeWork,
    workError,
    type AgentProjects,
    type ProjectWork,
    type WorkSummary,
} from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'
export { activeWork, awaitingWorkApproval, type WorkSummary } from '../../contracts/agent-projects'

export function createProjectWork(
    api: AgentProjects,
    account: Readonly<Ref<AgentAccount | null>>,
    session: Readonly<Ref<number>>,
    enabled: Readonly<Ref<boolean>>,
) {
    const sessions = ref<WorkSummary[]>([])
    const thread = ref<ProjectWork[]>([])
    const more = ref<string[]>([])
    const selectedId = ref('')
    const sidebarSelection = shallowRef<{ id: string; draft?: string }>()
    const canAppendDraft = shallowRef<(projectId: string, text: string) => boolean>()
    const submitting = ref(false)
    const error = ref<ReturnType<typeof workError>>()
    let generation = 0
    let revision = 0
    let selectionVersion = 0
    const extra = new Map<string, WorkSummary[]>()
    const exhausted = new Set<string>()
    let refresh = () => {}

    function select(id: string) {
        ++selectionVersion
        if (selectedId.value !== id) thread.value = []
        selectedId.value = id
        error.value = undefined
        refresh()
    }

    function selectFromSidebar(id: string, draft?: string) {
        select(id)
        sidebarSelection.value = { id, draft }
    }

    async function detail(id: string) {
        const scope = generation
        const selection = selectionVersion
        const local = thread.value.find((item) => item.id === id)
        if (!local) return
        try {
            const page = await api.listWork(account.value, { detail: id })
            if (scope !== generation || selection !== selectionVersion) return
            const result = page.thread.find((item) => item.id === id)
            if (!result) throw 'stale'
            return withRecovery(result, local)
        } catch (reason) {
            if (scope === generation && selection === selectionVersion) error.value = workError(reason)
        }
    }

    function withRecovery(item: ProjectWork, saved?: ProjectWork) {
        if (!saved?.edits.some((edit) => edit.recoveryText !== undefined)) return item
        return {
            ...item,
            edits: item.edits.map((edit) => ({
                ...edit,
                recoveryText: saved.edits.find(
                    (original) => original.path === edit.path && original.state === edit.state,
                )?.recoveryText,
            })),
        }
    }

    async function update(action: () => Promise<ProjectWork>, starting = false) {
        if (submitting.value) return
        const scope = generation
        const currentSelection = selectionVersion
        ++revision
        submitting.value = true
        error.value = undefined
        try {
            const work = await action()
            if (scope !== generation) return
            extra.delete(work.projectId)
            exhausted.delete(work.projectId)
            const previous = sessions.value.find((item) => item.id === (work.parentId ?? work.id))
            sessions.value = [
                {
                    ...work,
                    rootId: previous?.rootId ?? work.id,
                    objective: previous?.objective ?? work.objective,
                },
                ...sessions.value.filter((item) => item.id !== work.id && item.id !== work.parentId),
            ]
            if (starting && selectionVersion === currentSelection) {
                ++selectionVersion
                selectedId.value = work.id
                thread.value = [...(work.parentId ? thread.value : []), work]
            } else if (selectedId.value === work.id) {
                thread.value = thread.value.map((item) => (item.id === work.id ? work : item))
            }
            return work
        } catch (reason) {
            if (scope === generation && selectionVersion === currentSelection) error.value = workError(reason)
        } finally {
            if (scope === generation) {
                submitting.value = false
                refresh()
            }
        }
    }

    async function clear(projectId: string) {
        if (submitting.value) return
        const scope = generation
        ++revision
        submitting.value = true
        error.value = undefined
        try {
            await api.clearWork(account.value, projectId)
            if (scope !== generation) return
            extra.delete(projectId)
            exhausted.delete(projectId)
            if (sessions.value.some((item) => item.id === selectedId.value && item.projectId === projectId))
                selectFromSidebar('')
            sessions.value = sessions.value.filter((item) => item.projectId !== projectId)
        } catch (reason) {
            if (scope === generation) error.value = workError(reason)
        } finally {
            if (scope === generation) {
                submitting.value = false
                refresh()
            }
        }
    }

    async function search(term: string, project?: string, offset = 0) {
        const scope = generation
        try {
            const page = await api.listWork(account.value, { search: term, project, offset })
            if (scope === generation) return page
        } catch (reason) {
            if (scope === generation) error.value = workError(reason)
        }
    }

    async function loadMore(project: string) {
        const request = revision
        const previous = extra.get(project) ?? []
        const page = await search('', project, previous.length + 24)
        if (!page || revision !== request) return
        extra.set(project, [...previous, ...page.sessions])
        sessions.value = merge(sessions.value, page.sessions)
        if (!page.more.length) {
            exhausted.add(project)
            more.value = more.value.filter((id) => id !== project)
        }
    }

    function merge(first: WorkSummary[], second: WorkSummary[]) {
        const ids = new Set(first.map((item) => item.id))
        return [...first, ...second.filter((item) => !ids.has(item.id))]
    }

    watch(
        [enabled, session, () => account.value?.origin, () => account.value?.userId],
        (current, previous, cleanup) => {
            const [visible, sessionId, origin, userId] = current
            if (sessionId !== previous[1] || origin !== previous[2] || userId !== previous[3]) {
                ++generation
                extra.clear()
                exhausted.clear()
                sessions.value = []
                more.value = []
                thread.value = []
                selectedId.value = ''
                sidebarSelection.value = undefined
                error.value = undefined
                submitting.value = false
            }
            if (!visible) return
            let stopped = false
            let timer: ReturnType<typeof setTimeout> | undefined
            const wake = () => {
                if (!stopped) void read()
            }
            const unlisten = api.onWorkChange(wake).catch(() => undefined)
            refresh = wake
            window.addEventListener('focus', wake)
            cleanup(() => {
                stopped = true
                ++revision
                refresh = () => {}
                clearTimeout(timer)
                window.removeEventListener('focus', wake)
                void unlisten.then((stop) => stop?.())
            })

            async function read() {
                const request = ++revision
                clearTimeout(timer)
                try {
                    if (submitting.value) return
                    const selected = selectedId.value || undefined
                    const tail = !!selected && thread.value.at(-1)?.id === selected
                    const page = await api.listWork(account.value, { selected, tail })
                    if (stopped || request !== revision) return
                    sessions.value = merge(page.sessions, [...extra.values()].flat())
                    more.value = page.more.filter((id) => !exhausted.has(id))
                    if (selected && !page.thread.some((item) => item.id === selected)) {
                        selectedId.value = ''
                        error.value = 'stale'
                    }
                    const saved = new Map(thread.value.map((item) => [item.id, item]))
                    const updates = page.thread.map((item) => withRecovery(item, saved.get(item.id)))
                    thread.value =
                        page.tail && tail && updates.length ? [...thread.value.slice(0, -1), ...updates] : updates
                } catch (reason) {
                    if (!stopped && request === revision) error.value = workError(reason)
                } finally {
                    if (!stopped && request === revision) {
                        timer = setTimeout(wake, sessions.value.some((item) => activeWork(item.status)) ? 5000 : 30000)
                    }
                }
            }
            wake()
        },
        { immediate: true, flush: 'sync' },
    )

    onScopeDispose(() => {
        ++generation
    })
    return {
        sessions,
        thread,
        selectedId,
        sidebarSelection,
        canAppendDraft,
        submitting,
        error,
        select,
        selectFromSidebar,
        update,
        clear,
        detail,
        more,
        loadMore,
        search,
    }
}

export type ProjectWorkState = ReturnType<typeof createProjectWork>
