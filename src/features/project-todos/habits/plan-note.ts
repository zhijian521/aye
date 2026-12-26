import { computed, shallowRef, watch } from 'vue'
import type { PlanLibrary } from './habit-plan'

interface Section {
    key: string
    title: string
}
async function sectionsOf(body: string) {
    const { markdownHeadings } = await import('../../../shared/markdown/render')
    const seen = new Map<string, number>()
    const encoder = new TextEncoder()
    const headings = markdownHeadings(body)
    return Promise.all(
        headings.slice(0, 200).map(async ({ label: title }): Promise<Section> => {
            const n = seen.get(title) ?? 0
            seen.set(title, n + 1)
            // 习惯同步只传章节指纹，不复制笔记标题和正文。重复标题按出现顺序区分。
            const digest = await crypto.subtle.digest('SHA-256', encoder.encode(n + '|' + title))
            const key = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
            return { key, title }
        }),
    )
}
export function usePlanNote(library: () => PlanLibrary, id: () => string) {
    const note = computed(() => library().notes.find((item) => item.id === id()))
    const content = shallowRef<{ body: string; sections: Section[] }>()
    const loading = shallowRef(false)
    watch(
        [() => note.value?.hash, () => note.value?.id],
        async ([hash], _, cleanup) => {
            content.value = undefined
            loading.value = false
            const item = note.value
            if (!hash || !item) return
            let stale = false
            cleanup(() => {
                stale = true
            })
            loading.value = true
            try {
                const body = await library().read(item)
                if (stale || body === undefined) return
                const sections = await sectionsOf(body)
                if (!stale) content.value = { body, sections }
            } catch {
                if (!stale) content.value = undefined
            } finally {
                if (!stale) loading.value = false
            }
        },
        { immediate: true, flush: 'sync' },
    )
    return { note, loading, content }
}
