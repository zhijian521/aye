const lightThemes = [
    'stone',
    'mist',
    'seal',
    'letterpress',
    'atlas',
    'kintsugi',
    'mint',
    'cobalt',
    'apricot',
    'iris',
    'porcelain',
    'bamboo',
    'oat',
] as const
const darkThemes = [
    'nacre',
    'sodium',
    'melon',
    'aurora',
    'malachite',
    'carbon',
    'cocoa',
    'vermilion',
    'dunhuang',
    'frost',
    'dusk',
    'lime',
] as const

// Only the ID is persisted. Display numbers follow the order in Settings.
export const palettes = [
    ...lightThemes.map((id) => ({ id, mode: 'light' as const })),
    ...darkThemes.map((id) => ({ id, mode: 'dark' as const })),
].map((theme, index) => ({ ...theme, no: String(index + 1).padStart(2, '0') }))

export type ThemeId = (typeof palettes)[number]['id']
export const defaultTheme = lightThemes[0]

export function findPalette(value: unknown) {
    return palettes.find((theme) => theme.id === value)
}
