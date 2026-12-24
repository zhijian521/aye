import type { ThemeId } from './theme-catalog'
import { landscape } from './theme-art'

export const colorRoles = ['canvas', 'surface', 'overlay', 'rail', 'key', 'accent', 'ink', 'muted'] as const
export type Role = (typeof colorRoles)[number]
export type Colors = Record<Role, string>
export type Original = Colors & { focus: string }

export const roleVariables: Record<Role, string> = {
    canvas: '--zj-main-surface',
    surface: '--zj-surface',
    overlay: '--zj-select-menu',
    rail: '--aye-rail',
    key: '--aye-rail-key',
    accent: '--zj-button-primary-surface',
    ink: '--zj-ink',
    muted: '--zj-muted',
}

// Read the isolated original swatches, including the standalone defaults for stone.
export function readColors(node: HTMLElement): Original {
    const style = getComputedStyle(node)
    const entries = colorRoles.map((role) => [role, style.getPropertyValue(roleVariables[role]).trim().toUpperCase()])
    return { ...Object.fromEntries(entries), focus: style.getPropertyValue('--zj-focus').trim() }
}

export function readSwatches(container: HTMLElement) {
    const swatches = new Map<ThemeId, { colors: Original; image: string }>()
    for (const node of container.querySelectorAll<HTMLElement>('.theme-swatch')) {
        const id = node.dataset.ayeSwatch as ThemeId
        const colors = readColors(node)
        swatches.set(id, { colors, image: landscape(id, node.dataset.ayeMode === 'dark', colors) })
    }
    return swatches
}

export type Swatches = ReturnType<typeof readSwatches>

export function validHex(value: unknown): value is string {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

function channels(color: string) {
    return [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16))
}

export function tint(color: string, amount: number) {
    const values = channels(color).map((n) => n + ((amount < 0 ? 0 : 255) - n) * Math.abs(amount))
    return (
        '#' +
        values
            .map((n) => Math.round(n).toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase()
    )
}

export function scale(color: string) {
    const [r, g, b] = channels(color)
    const pivot = Math.max(1, Math.min(9, Math.round((1 - (r + g + b) / 765) * 10)))
    return [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((step, i) => ({
        step,
        original: i === pivot,
        hex: tint(color, ((pivot - i) / (i <= pivot ? pivot : 10 - pivot)) * 0.9),
    }))
}

function luminance(color: string) {
    return channels(color).reduce((value, n, i) => {
        const v = n / 255
        return value + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    }, 0)
}

export function contrast(a: string, b: string) {
    const x = luminance(a)
    const y = luminance(b)
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export function foreground(background: string) {
    return contrast('#FFFFFF', background) >= 4.5 ? '#FFFFFF' : '#000000'
}
