import { characterMetricGroups, type CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { schoolEmblems } from '../game-asset-catalog'
import { assetSummary } from './assets'
import { equippedGear, equipmentIcon, equipmentSlot, gearSlots, metricIcon, petIcon } from './game-icons'
import { gearProperties } from './gear-properties'
import { experienceFields, formatExperience, type Group } from './metrics'

const tones: Record<string, string> = {
    base: 'ink',
    effect: 'status-success-ink',
    extra: 'status-success-ink',
    skill: 'status-danger-ink',
    suit: 'status-warning-ink',
    upgrade: 'status-warning-ink',
    status: 'muted',
}

interface Card {
    title: string
    icon?: string
    meta: string
    rows: { label: string; items: string[]; tone: string }[]
}

// 只导出悬浮卡的属性组，不把详情原文、备注、身份字段或召唤兽详情交给绘图层。
function sections(draft: CharacterDraft) {
    const columns: Group[][] = [
        ['attributes'],
        ['school-skills', 'life-skills', 'story-skills'],
        ['training', 'pet-training'],
    ]
    const stats = columns
        .map((column) =>
            column
                .map((group) => ({
                    title: characterMetricGroups.find((g) => g.value === group)!.label,
                    fields: draft.metrics
                        .filter((m) => m.group === group)
                        .map((m) => {
                            const experience = experienceFields.some((f) => f.group === group && f.name === m.name)
                            return {
                                name: m.name,
                                icon: metricIcon(m),
                                wide: experience,
                                value: experience ? formatExperience(m.value) : String(m.value),
                            }
                        }),
                }))
                .filter((section) => section.fields.length),
        )
        .filter((column) => column.length)
    const equipped = new Map(equippedGear(draft.equipment).map((item) => [equipmentSlot(item), item]))
    const gear: Card[] = []
    const order = ['equipment', 'spirit', 'jade']
    for (const part of [...gearSlots].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category))) {
        const item = equipped.get(part.name)
        if (!item) continue
        const identity = { name: item.name, slot: part.id, level: item.level, details: '' }
        const rows = gearProperties(item, { publicOnly: true }).groups.map((group) => ({
            label: group.label,
            tone: tones[group.tone] ?? 'ink',
            items: group.items.map(({ label, value, extra }) =>
                [label, value, extra && `[${extra}]`].filter(Boolean).join(' '),
            ),
        }))
        gear.push({ title: item.name, icon: equipmentIcon(part, identity), meta: assetSummary(identity), rows })
    }
    const pets: Card[] = draft.pets.map((pet) => ({
        title: pet.name,
        meta: assetSummary(pet),
        icon: petIcon(pet),
        rows: [],
    }))
    return { stats, gear, pets, emblem: schoolEmblems.get(draft.school.trim()) }
}

function wrap(context: CanvasRenderingContext2D, text: string | string[], available: number) {
    const lines: string[] = []
    let line = ''
    for (const item of typeof text === 'string' ? [text] : text) {
        if (line && context.measureText(line + '   ' + item).width > available) {
            lines.push(line)
            line = ''
        }
        if (line) line += '   '
        for (const char of item) {
            if (line && context.measureText(line + char).width > available) {
                lines.push(line)
                line = ''
            }
            line += char
        }
    }
    return [...lines, line]
}

export async function renderProfileCard(draft: CharacterDraft, includeServer: boolean, style: CSSStyleDeclaration) {
    const width = 1080
    const padding = 28
    const gap = 14
    const inner = width - padding * 2
    const column = (inner - gap * 2) / 3
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('canvas-unavailable')
    const ctx = context
    const color = (name: string) => style.getPropertyValue(`--zj-${name}`).trim()
    const font = (size: number) => `400 ${size}px ${color('font')}`
    const { stats, gear, pets, emblem } = sections(draft)
    const icons = new Map<string, HTMLImageElement>()
    const paths = new Set([
        emblem,
        ...gear.map((c) => c.icon),
        ...pets.map((c) => c.icon),
        ...stats.flat().flatMap((section) => section.fields.map((field) => field.icon)),
    ])
    await Promise.all([
        document.fonts.ready,
        ...Array.from(paths, async (path) => {
            if (!path) return
            const image = new Image()
            image.src = path
            try {
                await image.decode()
                icons.set(path, image)
            } catch {
                /* The label is always printed. */
            }
        }),
    ])

    // 先按实际字体测量换行与行高，再按最终尺寸一次绘制，边框和图片不会遮住文字。
    const panels: (() => void)[] = []
    const draws: (() => void)[] = []
    // PNG 与预览共用浮起面板的表面、圆角和边缘。平面主题关闭投影。
    const radius = parseFloat(style.borderTopLeftRadius)
    function panel(x: number, y: number, w: number, h: number) {
        panels.push(() => {
            ctx.save()
            ctx.fillStyle = style.backgroundColor
            if (style.boxShadow !== 'none') {
                ctx.shadowColor = `color-mix(in srgb, ${color('backdrop')} 32%, transparent)`
                ctx.shadowOffsetY = 4 * scale
                ctx.shadowBlur = 10 * scale
            }
            ctx.beginPath()
            ctx.roundRect(x, y, w, h, radius)
            ctx.fill()
            ctx.restore()
            ctx.strokeStyle = style.borderTopColor
            ctx.stroke()
        })
    }
    function icon(src: string | undefined, x: number, y: number, size: number) {
        const image = src && icons.get(src)
        if (!image) return 0
        draws.push(() => {
            ctx.save()
            ctx.beginPath()
            ctx.roundRect(x, y, size, size, size / 5)
            ctx.clip()
            ctx.drawImage(image, x, y, size, size)
            ctx.restore()
        })
        return size + 9
    }
    function text(
        value: string | string[],
        x: number,
        y: number,
        size: number,
        maxWidth: number,
        tone = 'ink',
        right = false,
    ) {
        const face = font(size)
        ctx.font = face
        const lines = wrap(ctx, value, maxWidth)
        const step = Math.ceil(size * 1.4)
        draws.push(() => {
            ctx.font = face
            ctx.fillStyle = color(tone)
            ctx.textAlign = right ? 'right' : 'left'
            lines.forEach((line, i) => ctx.fillText(line, x, y + step * i + step / 2))
        })
        return lines.length * step
    }
    function metricColumn(sections: (typeof stats)[number], left: number, top: number, width: number) {
        const x = left + 16
        const w = width - 32
        let y = top + 14
        for (const section of sections) {
            y += text(section.title, x, y, 19, w, 'focus') + 8
            let second = false
            let lineHeight = 0
            for (const field of section.fields) {
                const half = (w - gap) / 2
                ctx.font = font(16)
                const valueWidth = Math.ceil(ctx.measureText(field.value).width)
                const wide =
                    field.wide || ctx.measureText(field.name).width + valueWidth + (field.icon ? 40 : 10) > half
                if (wide && second) {
                    y += lineHeight
                    second = false
                    lineHeight = 0
                }
                const start = x + (second ? half + gap : 0)
                const end = start + (wide ? w : half)
                const inset = icon(field.icon, start, y, 23)
                const height = text(field.name, start + inset, y, 16, end - start - valueWidth - inset - 8, 'muted')
                text(field.value, end, y, 16, valueWidth, 'ink', true)
                lineHeight = Math.max(lineHeight, height + 6)
                second = !wide && !second
                if (!second) {
                    y += lineHeight
                    lineHeight = 0
                }
            }
            y += lineHeight + 10
        }
        return y - top
    }

    function assetCard(card: Card, left: number, top: number) {
        const x = left + 15
        const w = column - 30
        const inset = icon(card.icon, x, top + 14, 44)
        let y = top + 12
        y += text(card.title, x + inset, y, 19, w - inset)
        if (card.meta) y += text(card.meta, x + inset, y, 15, w - inset, 'muted')
        y = Math.max(y, top + 58)
        if (card.rows.length) y += 10
        for (const row of card.rows) {
            const label = text(row.label, x + 5, y + 1, 14, 60, row.tone)
            ctx.font = font(14)
            const badge = Math.min(70, Math.ceil(ctx.measureText(row.label).width) + 10)
            const top = y
            draws.push(() => {
                ctx.save()
                ctx.fillStyle = color(row.tone)
                ctx.globalAlpha = 0.1
                ctx.beginPath()
                ctx.roundRect(x, top, badge, label + 2, 5)
                ctx.fill()
                ctx.restore()
            })
            const detail = text(row.items, x + 78, y, 16, w - 78, row.tone)
            y += Math.max(label, detail) + 4
        }
        return y - top + 12
    }

    const start = padding + icon(emblem, padding, padding, 68)
    const brand = text(t('fantasy.share.brand'), width - padding, padding, 16, 300, 'muted', true)
    let y = padding + text(draft.name, start, padding, 32, width - start - padding - 320)
    const level =
        draft.level == null ? t('fantasy.roster.noLevel') : t('fantasy.roster.levelValue', { level: draft.level })
    y += text(
        [draft.school, level, includeServer && draft.server].filter(Boolean).join('  ·  '),
        start,
        y,
        18,
        width - start - padding - 320,
        'muted',
    )
    y = Math.max(y, padding + brand) + 18
    if (stats.length) {
        const w = (inner + gap) / stats.length - gap
        const height = Math.max(...stats.map((sections, i) => metricColumn(sections, padding + i * (w + gap), y, w)))
        stats.forEach((_, i) => panel(padding + i * (w + gap), y, w, height))
        y += height + gap
    }
    for (const [title, cards] of [
        [t('fantasy.roster.equipment'), gear],
        [t('fantasy.roster.pets'), pets],
    ] as const) {
        if (!cards.length) continue
        y += text(`${title}  ·  ${cards.length}`, padding, y + 5, 21, inner) + 16
        for (let i = 0; i < cards.length; i += 3) {
            const row = cards.slice(i, i + 3)
            const height = Math.max(...row.map((card, j) => assetCard(card, padding + j * (column + gap), y)))
            row.forEach((_, j) => panel(padding + j * (column + gap), y, column, height))
            y += height + gap
        }
    }
    const height = Math.ceil(y + padding - gap)
    if (height > 14_000) throw new Error('card-too-long')
    const scale = Math.min(2, 14_000 / height)
    canvas.width = Math.floor(width * scale)
    canvas.height = Math.floor(height * scale)
    ctx.scale(canvas.width / width, canvas.height / height)
    ctx.fillStyle = color('main-surface')
    ctx.fillRect(0, 0, width, height)
    ctx.textBaseline = 'middle'
    panels.forEach((draw) => draw())
    draws.forEach((draw) => draw())
    return canvas
}

// 只在导出时传一份预览快照。主线程的画布编码可能一直等待空闲帧。
export async function encodeProfileCard(canvas: HTMLCanvasElement) {
    const image = await createImageBitmap(canvas)
    let worker: Worker | undefined
    let timer: number | undefined
    try {
        return await new Promise<Blob>((resolve, reject) => {
            worker = new Worker(new URL('./profile-png.worker.ts', import.meta.url), { type: 'module' })
            const fail = () => reject(new Error('png-unavailable'))
            worker.onerror = fail
            worker.onmessageerror = fail
            worker.onmessage = ({ data }) => (data instanceof Blob ? resolve(data) : fail())
            timer = window.setTimeout(fail, 15_000)
            worker.postMessage(image, [image])
        })
    } finally {
        window.clearTimeout(timer)
        worker?.terminate()
        image.close()
    }
}
