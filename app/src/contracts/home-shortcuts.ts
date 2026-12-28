export const shortcutLimit = 8

export function validShortcutIds(value: unknown): value is string[] {
    return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.length <= shortcutLimit &&
        value.every((id) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id)) &&
        new Set(value).size === value.length
    )
}

export type SearchEngine = 'google' | 'bing' | 'duckduckgo'

export function validSearchEngine(value: unknown): value is SearchEngine {
    return value === 'google' || value === 'bing' || value === 'duckduckgo'
}

export interface WorkbenchPreferences {
    ids: string[] | null
    searchEngine?: SearchEngine
    sidebarOpen?: boolean
}

export interface ShortcutSnapshot extends WorkbenchPreferences {
    revision: number
}

export interface HomeShortcutsApi {
    load(): Promise<ShortcutSnapshot>
    save(input: ShortcutSnapshot): Promise<ShortcutSnapshot & { conflict: boolean }>
}
