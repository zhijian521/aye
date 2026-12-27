import { findPalette, type ThemeId } from './theme-catalog'
import { colorRoles, contrast, foreground, tint, validHex, type Colors, type Original, type Role } from './theme-colors'
import { landscape } from './theme-art'

export const walls = ['illustration', 'native', 'plain', 'glow', 'gradient'] as const
export const depths = ['native', 'lightShadow', 'flat'] as const
export const fonts = ['rounded', 'system', 'serif'] as const
export interface Options {
    wall: (typeof walls)[number]
    depth: (typeof depths)[number]
    font: (typeof fonts)[number]
    size: number
    leading: number
    strength: number
    angle: number
    from: string
    to: string
}
export interface Draft extends Options {
    colors: Partial<Colors>
}
export interface Appearance {
    version: 1
    options: Partial<Options>
    colors: Partial<Record<ThemeId, Partial<Colors>>>
}
export const defaults: Options = {
    wall: 'illustration',
    depth: 'native',
    font: 'rounded',
    size: 14,
    leading: 1.75,
    strength: 85,
    angle: 135,
    from: '',
    to: '',
}

function oneOf<T extends string>(value: unknown, values: readonly T[], fallback: T) {
    return values.find((item) => item === value) ?? fallback
}

function inRange(value: unknown, min: number, max: number, fallback: number, precision = 1) {
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
        ? Math.round(value * precision) / precision
        : fallback
}

function record(input: unknown): Record<string, unknown> {
    return input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
}

// Both loaded data and drafts pass through the same allowlist before affecting a window.
export function parseAppearance(input: unknown): Appearance {
    const parsed: Appearance = { version: 1, options: {}, colors: {} }
    const raw = record(input)
    if (raw.version !== 1) return parsed
    const o = record(raw.options)
    const options: Options = {
        wall: oneOf(o.wall, walls, defaults.wall),
        depth: oneOf(o.depth, depths, defaults.depth),
        font: oneOf(o.font, fonts, defaults.font),
        size: inRange(o.size, 12, 18, defaults.size),
        leading: inRange(o.leading, 1.3, 2.1, defaults.leading, 100),
        angle: inRange(o.angle, 0, 360, defaults.angle),
        strength: inRange(o.strength, 0, 100, defaults.strength),
        from: validHex(o.from) ? o.from.toUpperCase() : '',
        to: validHex(o.to) ? o.to.toUpperCase() : '',
    }
    parsed.options = Object.fromEntries(
        Object.entries(options).filter(([key, value]) => value !== defaults[key as keyof Options]),
    )
    for (const [id, values] of Object.entries(record(raw.colors))) {
        const preset = findPalette(id)
        if (!preset) continue
        const colors: Partial<Colors> = {}
        for (const role of colorRoles) {
            const value = record(values)[role]
            if (validHex(value)) colors[role] = value.toUpperCase()
        }
        if (Object.keys(colors).length) parsed.colors[preset.id] = colors
    }
    return parsed
}

export function draftFor(data: Appearance, id: ThemeId): Draft {
    return { ...defaults, ...data.options, colors: { ...data.colors[id] } }
}

export function contrastChecks(original: Original, edits: Partial<Colors>) {
    const colors = { ...original, ...edits }
    return (['canvas', 'surface', 'overlay'] as const).flatMap((base) =>
        (['ink', 'muted', 'accent'] as const).map((role) => {
            const ratio = contrast(role === 'accent' ? (edits.accent ?? original.focus) : colors[role], colors[base])
            const minimum = role === 'accent' ? 3 : 4.5
            return { base, role, ratio, minimum }
        }),
    )
}

function colorStyles(style: Record<string, string>, colors: Partial<Colors>) {
    const tokens: Record<Role, string> = {
        canvas: 'canvas',
        surface: 'frame',
        overlay: 'overlay',
        rail: 'rail',
        key: 'rail-key',
        accent: 'accent',
        ink: 'ink',
        muted: 'muted',
    }
    for (const role of colorRoles) {
        const value = colors[role]
        if (value) style['--aye-' + tokens[role]] = value
    }
    // Stone keeps its original material until a particular role is edited.
    if (colors.canvas) style['--zj-main-surface'] = colors.canvas
    if (colors.surface) style['--zj-surface'] = colors.surface
    if (colors.overlay) style['--zj-select-menu'] = colors.overlay
    if (colors.ink) style['--zj-ink'] = style['--zj-display-ink'] = colors.ink
    if (colors.muted) {
        style['--zj-ui-muted'] = style['--zj-heading-muted'] = colors.muted
        style['--zj-muted'] = style['--zj-display-muted'] = colors.muted
    }
    if (colors.rail) {
        style['--zj-rail-dark'] = colors.rail
        style['--zj-rail-hover'] = tint(colors.rail, foreground(colors.rail) === '#FFFFFF' ? -0.12 : 0.12)
        style['--zj-rail-icon'] =
            style['--zj-rail-icon-active'] =
            style['--zj-rail-icon-outline'] =
                foreground(colors.rail)
    }
    if (colors.key) {
        style['--zj-rail-selected'] = colors.key
        style['--aye-key-ink'] =
            style['--zj-rail-current-ink'] =
            style['--zj-rail-current-icon-outline'] =
                foreground(colors.key)
    }
    if (colors.accent) {
        const fg = foreground(colors.accent)
        style['--zj-button-primary-surface'] = style['--zj-focus'] = style['--zj-control-on'] = colors.accent
        style['--zj-button-primary-ink'] = style['--zj-icon-on-primary'] = fg
        const direction = fg === '#FFFFFF' ? -1 : 1
        style['--zj-button-primary-hover'] = tint(colors.accent, 0.09 * direction)
        style['--zj-button-primary-pressed'] = tint(colors.accent, 0.18 * direction)
        style['--zj-button-primary-light'] = 'none'
    }
}

export function appearanceStyle(id: ThemeId, original: Colors, draft: Draft) {
    const style: Record<string, string> = {}
    const { wall, depth, font, size, leading, colors } = draft
    const c = { ...original, ...colors }
    colorStyles(style, colors)
    if (size !== defaults.size) {
        for (const [offset, name] of [
            'fine',
            'caption',
            'control',
            'body',
            'section',
            'subtitle',
            'title',
            'heading',
        ].entries()) {
            style['--zj-text-' + name] = Math.max(offset < 2 ? 11 : 12, size + offset - 3) + 'px'
        }
        style['--zj-reading-size'] = size + 1 + 'px'
    }
    if (leading !== defaults.leading) style['--zj-reading-leading'] = String(leading)
    if (font === 'system') style['--zj-font'] = '"Microsoft YaHei", system-ui, sans-serif'
    if (font === 'serif') style['--zj-reading-font'] = 'Georgia, "SimSun", "Songti SC", serif'
    if (depth !== 'native') {
        const shadow = depth === 'flat' ? 'none' : '0 2px 9px color-mix(in srgb, var(--zj-ink) 13%, transparent)'
        for (const name of [
            'panel',
            'panel-raised',
            'compact',
            'glass',
            'popup',
            'dialog',
            'button-primary',
            'button-secondary',
        ]) {
            style['--zj-' + name + '-shadow'] = shadow
        }
        style['--zj-panel-edge'] = 'var(--zj-border)'
        style['--zj-caption-shadow'] = style['--zj-display-shadow'] = 'none'
    }
    if (wall !== 'native') {
        const { strength, angle } = draft
        const wash = (color: string, intensity: number) => `color-mix(in srgb, ${color} ${intensity}%, transparent)`
        const glow = `radial-gradient(ellipse at 10% 0%, ${wash(c.accent, strength * 0.18)}, transparent 60%), radial-gradient(ellipse at 96% 85%, ${wash(c.key, strength * 0.22)}, transparent 72%)`
        const gradient = (opacity: number) =>
            `linear-gradient(${angle}deg, ${wash(draft.from || c.surface, opacity)}, ${wash(draft.to || c.key, opacity)})`
        // Keep a quiet reading surface outside Home, even with saturated gradient endpoints.
        style['--aye-canvas-finish'] =
            wall === 'plain' ? 'none' : wall === 'gradient' ? gradient(strength * 0.12) : glow
        style['--aye-home-finish'] = style['--aye-canvas-finish']
        if (wall === 'illustration' || wall === 'gradient') {
            style['--aye-home-search'] = c.overlay
            style['--aye-hero-finish'] = `radial-gradient(ellipse closest-side, ${c.canvas} 48%, transparent)`
        }
        if (wall === 'gradient') {
            style['--aye-home-finish'] =
                `radial-gradient(ellipse at 50% 18%, ${c.canvas} 10%, transparent 65%), ${gradient(strength)}`
        }
        if (wall === 'illustration') {
            const image = landscape(id, findPalette(id)?.mode === 'dark', c, true)
            const mask = wash(c.canvas, 100 - strength)
            style['--aye-home-size'] = '100% 100%, 100% 100%, 100% auto'
            style['--aye-home-finish'] =
                `linear-gradient(${mask}, ${mask}), radial-gradient(ellipse at 50% 18%, ${c.canvas} 10%, transparent 50%), ${image}`
        }
    }
    return style
}
