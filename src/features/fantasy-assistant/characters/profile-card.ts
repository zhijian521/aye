import { characterMetricGroups, type CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { assetSummary } from './assets'
import { equippedGear, equipmentIcon, gearSlots, metricIcon, petIcon } from './game-icons'

interface Cell { text: string; icon?: string }
interface Section { title: string; columns: number; cells: Cell[] }

// Only the fields below can enter the image. Do not pass private details to icon matching.
function sections(draft: CharacterDraft): Section[] {
  const metrics = characterMetricGroups.map(group => ({
    title: group.label, columns: 3,
    cells: draft.metrics.filter(m => m.group === group.value).map(m => ({ text: `${m.name}  ${m.value}`, icon: metricIcon(m) })),
  }))
  const gear = equippedGear(draft.equipment).map(({ name, slot, level }) => {
    const part = gearSlots.find(s => s.id === slot)
    const item = { name, slot, level, details: '' }
    return { text: [name, assetSummary(item)].filter(Boolean).join(' · '), icon: part && equipmentIcon(part, item) }
  })
  const pets = draft.pets.map(pet => ({ text: [pet.name, assetSummary(pet)].filter(Boolean).join(' · '), icon: petIcon(pet) }))
  return [...metrics, { title: t('fantasy.roster.equipment'), columns: 2, cells: gear },
    { title: t('fantasy.roster.pets'), columns: 1, cells: pets }].filter(section => section.cells.length)
}

function wrap(context: CanvasRenderingContext2D, text: string, available: number) {
  const lines: string[] = []
  let line = ''
  for (const char of text) {
    if (line && context.measureText(line + char).width > available) {
      lines.push(line)
      line = ''
    }
    line += char
  }
  return [...lines, line]
}

export async function renderProfileCard(draft: CharacterDraft, includeServer: boolean, style: CSSStyleDeclaration) {
  const width = 840
  const padding = 36
  const inner = width - padding * 2
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('canvas-unavailable')
  const ctx = context
  const color = (name: string) => style.getPropertyValue(`--zj-${name}`).trim()
  const font = (size: number) => `400 ${size}px ${color('font')}`
  const groups = sections(draft)
  const icons = new Map<string, HTMLImageElement>()
  const paths = new Set(groups.flatMap(group => group.cells.map(c => c.icon)))
  await Promise.all([document.fonts.ready, ...Array.from(paths, async path => {
    if (!path) return
    const image = new Image()
    image.src = path
    try {
      await image.decode()
      icons.set(path, image)
    } catch { /* The label is always printed. */ }
  })])

  const draws: (() => void)[] = []
  function text(value: string, x: number, y: number, size: number, maxWidth: number, tone = 'ink') {
    const face = font(size)
    ctx.font = face
    const lines = wrap(ctx, value, maxWidth)
    const step = Math.ceil(size * 1.4)
    draws.push(() => {
      ctx.font = face
      ctx.fillStyle = color(tone)
      lines.forEach((line, i) => ctx.fillText(line, x, y + step * i + step / 2))
    })
    return lines.length * step
  }
  let y = padding
  y += text(t('fantasy.share.brand'), padding, y, 18, inner, 'muted') + 12
  y += text(draft.name, padding, y, 41, inner) + 4
  const level = draft.level == null ? t('fantasy.roster.noLevel') : t('fantasy.roster.levelValue', { level: draft.level })
  y += text([draft.school, level, includeServer && draft.server].filter(Boolean).join('  ·  '), padding, y, 23, inner, 'muted')
  for (const { title, cells, columns } of groups) {
    y += 28
    y += text(title, padding, y, 24, inner, 'muted') + 10
    const w = (inner + 10) / columns - 10
    for (let i = 0; i < cells.length; i += columns) {
      const top = y
      let height = 58
      cells.slice(i, i + columns).forEach((cell, column) => {
        const x = padding + column * (w + 10)
        const image = cell.icon && icons.get(cell.icon)
        const inset = image ? 62 : 16
        draws.push(() => {
          ctx.fillStyle = color('panel-quiet-background')
          ctx.beginPath()
          ctx.roundRect(x, top, w, height, 12)
          ctx.fill()
          if (image) ctx.drawImage(image, x + 12, top + 10, 38, 38)
        })
        height = Math.max(height, 28 + text(cell.text, x + inset, top + 14, 21, w - inset - 14))
      })
      y += height + 10
      if (y > 14_000 - padding) throw new Error('card-too-long')
    }
  }
  canvas.width = width
  canvas.height = y + padding
  ctx.fillStyle = color('surface')
  ctx.fillRect(0, 0, width, canvas.height)
  ctx.textBaseline = 'middle'
  draws.forEach(draw => draw())
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(file => file ? resolve(file) : reject(new Error('png-unavailable')), 'image/png'))
  return { canvas, blob }
}
