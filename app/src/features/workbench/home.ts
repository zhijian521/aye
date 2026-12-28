import { computed, shallowReactive, watch, type Ref } from 'vue'
import type { NoteExcerpt, NotesEntry } from '../../contracts/notes'
import type { TodoProject } from '../../contracts/project-todos'

import type { SearchEngine } from '../../contracts/home-shortcuts'

export type Engine = SearchEngine
export type HomeTask = { projectId: string; taskId: string }

export interface HomeLauncher {
    projects: readonly TodoProject[]
    setEngine: (engine: Engine) => void
    openNote: (id: string) => void
    openTask: (target: HomeTask) => void
    chat?: {
        current?: string
        open: (text: string, resume: boolean) => boolean
    }
    workbench?: { open: (text: string) => boolean }
    development?: {
        options: { value: string; label: string }[]
        busy: boolean
        error?: string
        load: () => void
        choose: () => Promise<{ id: string } | undefined>
        open: (text: string, projectId: string) => boolean
    }
}

// 只保留当前空间最近六篇的摘要，切出首页时不读正文。
export function useRecentNotes(
    notes: Readonly<Ref<NotesEntry[]>>,
    active: Readonly<Ref<boolean>>,
    scope: Readonly<Ref<unknown>>,
    read: (hashes: string[]) => Promise<NoteExcerpt[]>,
) {
    const recent = computed(() => notes.value.slice(0, 6))
    const cache = shallowReactive(new Map<string, NoteExcerpt>())
    const excerpts = computed(() => recent.value.map((note) => (note.hash ? cache.get(note.hash) : undefined)))
    watch(
        [scope, recent, active],
        async ([owner, entries, visible], [previous], cleanup) => {
            if (owner !== previous) cache.clear()
            const hashes = new Set(entries.flatMap((note) => (note.hash ? [note.hash] : [])))
            for (const hash of cache.keys()) if (!hashes.has(hash)) cache.delete(hash)
            if (!visible) return
            const missing = [...hashes].filter((hash) => !cache.has(hash))
            if (!missing.length) return
            let stale = false
            cleanup(() => {
                stale = true
            })
            const lines = await read(missing).catch(() => [])
            if (!stale && owner === scope.value) lines.forEach((line, index) => cache.set(missing[index], line))
        },
        { immediate: true },
    )
    return { recent, excerpts }
}
