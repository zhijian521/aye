import { readonly, ref } from 'vue'
import { defaultTheme, findPalette, type ThemeId } from './theme-catalog'

const themeKey = 'aye.settings.theme'

function readTheme(): ThemeId {
  try {
    return findPalette(localStorage.getItem(themeKey))?.id ?? defaultTheme
  } catch { return defaultTheme }
}

const selection = ref<ThemeId>(readTheme())
export const selectedTheme = readonly(selection)

export function setTheme(value: ThemeId) {
  if (!findPalette(value)) return
  selection.value = value
  try { localStorage.setItem(themeKey, value) } catch { /* Retain the session preference. */ }
}
