import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'

import {
    projectError,
    type AgentProject,
    type AgentProjects,
    type ProjectAction,
    type ProjectCatalog,
    type ProjectSnapshot,
} from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'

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
    let scan = Promise.resolve()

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
        // The desktop host has a single scan permit. Let the prior read release
        // it, skipping any selections superseded while waiting for that read.
        const previous = scan
        scan = operate(
            'read',
            async () => {
                const token = request
                await previous
                if (token === request && inspect.value) return api.read(account.value, projectId)
            },
            (result) => {
                snapshot.value = result
            },
        )
        return scan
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
        if (active && !choosingDisabled.value) void refresh()
    })

    onScopeDispose(() => {
        ++request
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
        manage,
        openFolder,
    }
}

export type ProjectDirectory = ReturnType<typeof createProjectDirectory>
