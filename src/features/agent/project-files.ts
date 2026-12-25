import { computed, ref, watch } from 'vue'

import { workError, type AgentProject, type AgentProjects, type ProjectFile } from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'

export function useProjectFiles(props: {
    api: AgentProjects
    account: AgentAccount | null
    session: number
    project?: AgentProject
    visible: boolean
}) {
    const catalog = ref<ProjectFile[]>([])
    const files = computed(() => catalog.value.filter((file) => file.size <= 32768 || /\.wasm$/i.test(file.path)))
    const overview = computed(() => overviewGroups(catalog.value))
    const pending = ref(false)
    const error = ref<ReturnType<typeof workError>>()
    const refresh = ref(0)
    const query = ref('')
    const open = ref(false)
    const results = computed(() => {
        const text = query.value.trim().toLowerCase().replaceAll('\\', '/')
        return files.value.filter((file) => file.path.toLowerCase().includes(text)).slice(0, 80)
    })

    watch(
        [() => props.visible, () => props.project?.id, () => props.session, refresh],
        async ([visible, id], _, cleanup) => {
            let current = true
            cleanup(() => {
                current = false
            })
            catalog.value = []
            error.value = undefined
            pending.value = false
            if (!visible || !id) return
            pending.value = true
            try {
                const list = await props.api.files(props.account, id)
                if (current) catalog.value = list
            } catch (reason) {
                if (current) error.value = workError(reason)
            } finally {
                if (current) pending.value = false
            }
        },
        { immediate: true },
    )

    return { files, overview, results, query, open, pending, error, reload: () => ++refresh.value }
}

// Suggestions never grant permission to send a file. Skip ambiguous names.
export function namedFiles(files: ProjectFile[], objective: string) {
    const text = objective.toLowerCase().replaceAll('\\', '/')
    if (!text.includes('.')) return []
    const counts = new Map<string, number>()
    for (const { path } of files) {
        const name = path.split('/').at(-1)!.toLowerCase()
        counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    return files
        .filter(({ path }) => {
            const relative = path.toLowerCase()
            const name = relative.split('/').at(-1)!
            if (!text.includes(name)) return false
            const matches = (target: string) => {
                const escaped = target.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&')
                return new RegExp('(?:^|[^a-z0-9_./-])' + escaped + '(?![a-z0-9_.-])').test(text)
            }
            return matches(relative) || (counts.get(name) === 1 && matches(name))
        })
        .map((file) => file.path)
}

function overviewGroups(files: ProjectFile[]) {
    const groups = new Map<string, ProjectFile[]>()
    for (const file of files) {
        if (!file.hint) continue
        const root = file.hint.root
        if (!groups.has(root)) groups.set(root, [])
        groups.get(root)!.push(file)
    }
    const main = groups.get('') ?? []
    const nested = [...groups.keys()].filter(Boolean)
    const manifests = nested.filter((root) => groups.get(root)?.some((item) => item.hint?.kind === 'manifest'))
    const roots = main.some((item) => item.hint?.kind !== 'readme') ? [''] : manifests.length ? manifests : nested
    const priority = { readme: 0, manifest: 1, entry: 2 }
    function paths(root: string) {
        const items = root ? [...main, ...(groups.get(root) ?? [])] : [...main]
        return items
            .sort((a, b) => priority[a.hint!.kind] - priority[b.hint!.kind])
            .slice(0, 6)
            .map((file) => file.path)
    }
    return { roots, paths }
}
