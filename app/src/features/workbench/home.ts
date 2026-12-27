import { computed, shallowReactive, watch, type Ref } from 'vue'
import type { NoteExcerpt, NotesEntry } from '../../contracts/notes'
import type { TodoProject } from '../../contracts/project-todos'

export type Engine = 'google' | 'bing' | 'duckduckgo'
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

export const shortcutLimit = 8
const shortcutKey = 'aye.home.shortcuts'

export function readShortcuts(allowed: string[], defaults = allowed.slice(0, shortcutLimit)) {
    try {
        const ids: unknown = JSON.parse(localStorage.getItem(shortcutKey) ?? 'null')
        if (Array.isArray(ids)) {
            const valid = [...new Set(ids.filter((id): id is string => allowed.includes(id)))]
            if (valid.length) return valid.slice(0, shortcutLimit)
        }
    } catch {
        /* Keep defaults when device preferences are unavailable. */
    }
    return defaults.slice(0, shortcutLimit)
}

export function saveShortcuts(ids: string[]) {
    try {
        localStorage.setItem(shortcutKey, JSON.stringify(ids))
    } catch {
        /* Session only. */
    }
}
