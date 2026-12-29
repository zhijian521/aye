import { computed, onScopeDispose, ref, shallowReactive, watch, type Ref } from 'vue'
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

const noteLimit = 6
const modeKey = 'aye.home.mode'

function readPreference(key: string) {
    try {
        return localStorage.getItem(key)
    } catch {
        return null
    }
}

export function useHomeView(
    active: Readonly<Ref<boolean>>,
    space: Readonly<Ref<string | undefined>>,
    warn: () => void,
) {
    const preferredSimple = ref(readPreference(modeKey) === 'simple')
    const showingCards = ref(false)
    const simple = computed(() => preferredSimple.value && !showingCards.value)
    watch(active, (visible) => {
        if (!visible) showingCards.value = false
    })

    function save(key: string, value: string) {
        try {
            localStorage.setItem(key, value)
        } catch {
            warn()
        }
    }

    function toggleMode() {
        preferredSimple.value = !simple.value
        showingCards.value = false
        save(modeKey, preferredSimple.value ? 'simple' : 'detailed')
    }

    const pinsKey = computed(() => space.value && 'aye.home.pinnedNotes:' + space.value)
    const pinned = ref<string[]>([])
    function loadPins() {
        pinned.value = []
        if (!pinsKey.value) return
        try {
            const ids: unknown = JSON.parse(readPreference(pinsKey.value) ?? '[]')
            if (Array.isArray(ids)) {
                pinned.value = [...new Set(ids.filter((id): id is string => typeof id === 'string'))].slice(
                    0,
                    noteLimit,
                )
            }
        } catch {
            // 损坏的偏好不影响按更新时间展示。
        }
    }
    watch(pinsKey, loadPins, { immediate: true, flush: 'sync' })
    function onStorage(event: StorageEvent) {
        if (event.key === pinsKey.value || event.key === null) loadPins()
    }
    window.addEventListener('storage', onStorage)
    onScopeDispose(() => window.removeEventListener('storage', onStorage))

    function togglePin(id: string, displayed: readonly NotesEntry[]) {
        if (!pinsKey.value || !displayed.some((note) => note.id === id)) return
        const current = pinned.value.filter((key) => displayed.some((note) => note.id === key))
        pinned.value = current.includes(id) ? current.filter((key) => key !== id) : [id, ...current]
        save(pinsKey.value, JSON.stringify(pinned.value))
    }

    return {
        simple,
        toggleMode,
        pinned,
        togglePin,
        revealCards: () => {
            showingCards.value = true
        },
    }
}

// 只保留当前空间卡片中六篇的摘要，卡片不可见时不读正文。
export function useRecentNotes(
    notes: Readonly<Ref<NotesEntry[]>>,
    active: Readonly<Ref<boolean>>,
    pinned: Readonly<Ref<readonly string[]>>,
    scope: Readonly<Ref<unknown>>,
    read: (hashes: string[]) => Promise<NoteExcerpt[]>,
) {
    const recent = computed(() => {
        const latest = notes.value.slice(0, noteLimit)
        if (!pinned.value.length) return latest
        const byId = new Map(notes.value.map((note) => [note.id, note]))
        const first = pinned.value.flatMap((id) => byId.get(id) ?? [])
        return [...first, ...latest.filter((note) => !pinned.value.includes(note.id))].slice(0, noteLimit)
    })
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
