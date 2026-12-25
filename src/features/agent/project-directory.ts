import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'

import {
    projectError,
    type AgentProject,
    type AgentProjects,
    type ProjectAction,
    type ProjectCatalog,
    type ProjectEngine,
    type ProjectSnapshot,
} from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'

export const defaultProjectEngine: ProjectEngine = 'codex'

export function projectDirectoryLabel(path: string) {
    return path.startsWith('\\\\?\\') ? path.slice(4) : path
}

export function createProjectDirectory(
    api: AgentProjects,
    account: Readonly<Ref<AgentAccount | null>>,
    session: Readonly<Ref<number>>,
    enabled: Readonly<Ref<boolean>>,
    inspect: Readonly<Ref<boolean>>,
) {
    const catalog = ref<ProjectCatalog>({ projects: [], services: [] })
    const selectedId = ref('')
    const busy = ref<'list' | 'choose' | 'read' | 'manage'>()
    const snapshot = ref<ProjectSnapshot>()
    const error = ref<ReturnType<typeof projectError>>()
    let request = 0
    let engineRequest = 0
    const savingEngine = ref(false)

    const selected = computed(() => catalog.value.projects.find((project) => project.id === selectedId.value))
    const choosingDisabled = computed(() => !!busy.value && busy.value !== 'read')
    async function operate<T>(
        kind: NonNullable<typeof busy.value>,
        work: () => Promise<T>,
        apply: (result: T) => void,
    ) {
        const current = ++request
        busy.value = kind
        error.value = undefined
        try {
            const result = await work()
            if (current === request) apply(result)
        } catch (reason) {
            if (current === request) error.value = projectError(reason)
        } finally {
            if (current === request) busy.value = undefined
        }
    }

    function refresh() {
        const projectId = selectedId.value
        if (!projectId) return
        snapshot.value = undefined
        return operate(
            'read',
            () => api.read(account.value, projectId),
            (result) => {
                snapshot.value = result
            },
        )
    }

    function select(projectId: string) {
        if (selectedId.value === projectId && (snapshot.value || busy.value === 'read')) return
        ++request
        busy.value = undefined
        selectedId.value = projectId
        snapshot.value = undefined
        if (projectId && inspect.value) void refresh()
    }

    function load() {
        return operate(
            'list',
            () => api.list(account.value),
            (result) => {
                if (!Array.isArray(result?.projects) || !Array.isArray(result?.services)) throw new Error()
                catalog.value = result
                busy.value = undefined
                select(
                    result.projects.find((project) => project.id === selectedId.value)?.id ??
                        result.projects[0]?.id ??
                        '',
                )
            },
        )
    }

    async function choose(activate = true) {
        if (choosingDisabled.value) return
        let chosen: AgentProject | undefined
        await operate(
            'choose',
            () => api.choose(account.value),
            (project) => {
                if (!project) return
                chosen = project
                const others = catalog.value.projects.filter((item) => item.id !== project.id)
                catalog.value = { ...catalog.value, projects: [project, ...others] }
                if (activate) select(project.id)
            },
        )
        return chosen
    }

    async function setEngine(engine: ProjectEngine) {
        if (savingEngine.value || busy.value || engine === (catalog.value.engine ?? defaultProjectEngine)) return
        // Directory navigation can supersede a scan, but cannot invalidate a saved account preference.
        const current = ++engineRequest
        savingEngine.value = true
        error.value = undefined
        try {
            await api.setEngine(account.value, engine)
            if (current === engineRequest) catalog.value.engine = engine
        } catch (reason) {
            if (current === engineRequest) error.value = projectError(reason)
        } finally {
            if (current === engineRequest) savingEngine.value = false
        }
    }

    async function manage(action: ProjectAction, projectId = selectedId.value) {
        if (!catalog.value.projects.some((item) => item.id === projectId) || busy.value) return
        await operate(
            'manage',
            () => api.manage(account.value, projectId, action),
            (result) => {
                catalog.value = result
                if (action.type === 'forget' && selectedId.value === projectId) {
                    select(result.projects[0]?.id ?? '')
                }
            },
        )
    }

    async function openFolder(projectId: string) {
        if (choosingDisabled.value || !catalog.value.projects.some((item) => item.id === projectId)) return
        const current = request
        error.value = undefined
        try {
            await api.openFolder(account.value, projectId)
        } catch (reason) {
            if (current === request) error.value = projectError(reason)
        }
    }

    watch(
        [session, () => account.value?.origin, () => account.value?.userId],
        () => {
            ++request
            ++engineRequest
            savingEngine.value = false
            catalog.value = { projects: [], services: [] }
            selectedId.value = ''
            snapshot.value = undefined
            error.value = undefined
            busy.value = undefined
            if (enabled.value) void load()
        },
        { flush: 'sync' },
    )

    watch(
        enabled,
        (active) => {
            if (active && !busy.value && !catalog.value.projects.length) void load()
        },
        { immediate: true },
    )

    watch(inspect, (active) => {
        if (active && !busy.value && selectedId.value && !snapshot.value) void refresh()
    })

    onScopeDispose(() => {
        ++request
        ++engineRequest
    })

    return {
        catalog,
        selected,
        selectedId,
        busy,
        choosingDisabled,
        snapshot,
        error,
        load,
        select,
        refresh,
        choose,
        savingEngine,
        setEngine,
        manage,
        openFolder,
    }
}

export type ProjectDirectory = ReturnType<typeof createProjectDirectory>
