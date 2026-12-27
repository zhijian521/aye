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
    const files = ref<ProjectFile[]>([])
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
            files.value = []
            error.value = undefined
            pending.value = false
            if (!visible || !id) return
            pending.value = true
            try {
                const list = await props.api.files(props.account, id)
                if (current) files.value = list.filter((file) => file.size <= 32768 || /\.wasm$/i.test(file.path))
            } catch (reason) {
                if (current) error.value = workError(reason)
            } finally {
                if (current) pending.value = false
            }
        },
        { immediate: true },
    )

    return { files, results, query, open, pending, error, reload: () => ++refresh.value }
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
