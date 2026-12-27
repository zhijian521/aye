import { ref } from 'vue'

export type SearchEngine = 'google' | 'bing' | 'duckduckgo'

const storageKey = 'aye.settings.search-engine'
const engine = ref<SearchEngine>(readStoredEngine())

function readStoredEngine(): SearchEngine {
    try {
        const value = localStorage.getItem(storageKey)
        if (value === 'bing' || value === 'duckduckgo' || value === 'google') return value
    } catch {
        /* Browser storage may be unavailable in private or restricted contexts. */
    }
    return 'google'
}

export function readSearchEngine() {
    return engine
}

export function setSearchEngine(value: SearchEngine) {
    engine.value = value
    try {
        localStorage.setItem(storageKey, value)
    } catch {
        /* Keep the current choice for this session. */
    }
}
