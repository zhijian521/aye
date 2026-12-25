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
