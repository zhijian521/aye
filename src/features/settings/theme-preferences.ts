import { computed, shallowRef } from 'vue'
import { defaultTheme, findPalette, type ThemeId } from './theme-catalog'
import { draftFor, parseAppearance, type Draft } from './theme-appearance'

const themeKey = 'aye.settings.theme'
const appearanceKey = 'aye.settings.appearance'

function readTheme(): ThemeId {
    try {
        return findPalette(localStorage.getItem(themeKey))?.id ?? defaultTheme
    } catch {
        return defaultTheme
    }
}

function decode(raw: string | null) {
    try {
        return raw ? JSON.parse(raw) : null
    } catch {
        return null
    }
}

function load() {
    try {
        return parseAppearance(decode(localStorage.getItem(appearanceKey)))
    } catch {
        return parseAppearance(null)
    }
}

// 独立窗口使用与工作台相同的预设和自定义色校验。
export function readSavedTheme() {
    return { id: readTheme(), appearance: load() }
}

export function isThemePreference(key: string | null) {
    return key === null || key === themeKey || key === appearanceKey
}

const selection = shallowRef(readSavedTheme())
export const selectedTheme = computed(() => selection.value.id)
export function getDraft(id: ThemeId) {
    return draftFor(selection.value.appearance, id)
}

export function setTheme(value: ThemeId) {
    if (!findPalette(value)) return false
    selection.value = { ...selection.value, id: value }
    try {
        localStorage.setItem(themeKey, value)
        return true
    } catch {
        return false
    }
}

export function saveAppearance(id: ThemeId, draft: Draft): 'saved' | 'newer' | 'failed' | 'partial' {
    if (!findPalette(id)) return 'failed'
    try {
        const previous = localStorage.getItem(appearanceKey)
        const decoded = decode(previous)
        const { colors, ...options } = draft
        if (decoded?.version != null && decoded.version !== 1) return 'newer'
        const data = parseAppearance(decoded)
        const appearance = parseAppearance({ version: 1, options, colors: { ...data.colors, [id]: colors } })
        const updated =
            Object.keys(appearance.options).length || Object.keys(appearance.colors).length
                ? JSON.stringify(appearance)
                : null
        const write = (value: string | null) =>
            value == null ? localStorage.removeItem(appearanceKey) : localStorage.setItem(appearanceKey, value)
        if (previous !== updated) write(updated)
        try {
            localStorage.setItem(themeKey, id)
        } catch {
            try {
                if (previous !== updated) write(previous)
            } catch {
                return 'partial'
            }
            return 'failed'
        }
        selection.value = { id, appearance }
        return 'saved'
    } catch {
        return 'failed'
    }
}
