import { findPalette, type ThemeId } from '../features/settings/theme-catalog'
import { readColors } from '../features/settings/theme-colors'
import { appearanceStyle, type Draft } from '../features/settings/theme-appearance'

// Use a single scoped rule for the shell, nested examples and portals. Preset swatches
// always resolve their own original values, regardless of the active customizations.
const sheet = new CSSStyleSheet()
const index = sheet.insertRule(':root[data-aye-theme][data-aye-mode] .zhijian-ui:not([data-aye-swatch]) {}')
const live = (sheet.cssRules[index] as CSSStyleRule).style
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]

export function applyAppearance(id: ThemeId, draft: Draft) {
    const root = document.documentElement
    const mode = findPalette(id)?.mode ?? 'light'
    root.dataset.ayeTheme = id
    root.dataset.ayeMode = mode
    live.cssText = ''
    root.style.removeProperty('--aye-web-surface')
    const sample = document.createElement('div')
    sample.className = 'zhijian-ui'
    sample.dataset.ayeSwatch = id
    sample.dataset.ayeMode = mode
    sample.hidden = true
    document.body.appendChild(sample)
    try {
        const styles = appearanceStyle(id, readColors(sample), draft)
        for (const [name, value] of Object.entries(styles)) live.setProperty(name, value)
        if (draft.colors.surface) root.style.setProperty('--aye-web-surface', draft.colors.surface)
    } finally {
        sample.remove()
    }
}
