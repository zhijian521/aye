import type { CharacterAsset } from '../../../../contracts/characters'
import type { OcrEngine } from '../../../../contracts/ocr'
import { gearDetails, type GearLine } from './gear-details'
import { catalogTitle, jadeTitle, type GearTitle } from './gear-rules'
import { gearText, readDetail } from './image'
import { center, type Block } from './panels'

const rowText = (row: Block[]) => row.map((box) => box.text).join('')

export function isEquipment(rows: Block[][]) {
    return rows.some((row) =>
        /耐久度|装备条件|灵饰类型|装备角色|镶嵌宝石|锻炼等级|精炼等级|熔炼效果|灵尘等级|奇袭(?:法术|特技|道具)|上古玉魄|上古玉.{0,2}[阴阳]/.test(
            rowText(row),
        ),
    )
}

type Panel = GearTitle & { title: Block; right: number; level?: number }

function jadeColumns(rows: Block[][]): Panel[] {
    for (const row of rows) {
        const titles: (GearTitle & { title: Block })[] = []
        for (let i = 0; i < row.length; i++) {
            for (let size = 1; size <= 3 && i + size <= row.length; size++) {
                const gear = jadeTitle(rowText(row.slice(i, i + size)))
                if (!gear) continue
                titles.push({ ...gear, title: row[i] })
                i += size - 1
                break
            }
        }
        if (!titles.length) continue
        // 同一张命魂之玉上方还有自身属性。只读各自标题下方的列，列界按标题起点推算。
        return titles.map((gear, i) => {
            const next = titles[i + 1]
            return { ...gear, right: next ? next.title.x - next.title.height : Infinity }
        })
    }
    return []
}

function equipmentPanel(rows: Block[][], mask: Block[][]): Panel | undefined {
    const headers = rows.slice(0, 12).map(rowText)
    const rank =
        headers.map((line) => /^等级:?(\d{1,3})(?!\d)/.exec(line)?.[1]).find(Boolean) ??
        headers.map((line) => /装备条件.*?等级:?(\d{1,3})(?!\d)/.exec(line)?.[1]).find(Boolean)
    const level = rank && Number(rank) <= 200 ? Number(rank) : undefined
    const candidates: Block[] = []
    for (const source of [rows, mask]) {
        for (const row of source.slice(0, 5)) {
            if (/装备条件|灵饰类型|装备角色|^等级/.test(rowText(row))) break
            candidates.push(...row)
            if (row.length > 1) candidates.push({ ...row[0], text: rowText(row) })
        }
    }
    const gear = catalogTitle(candidates, headers, level)
    if (gear) return { ...gear, right: Infinity, level }
}

function repeatedMarkers(text: string) {
    const markers = text.match(/耐久度|灵尘等级|奇袭法术/g) ?? []
    return new Set(markers).size < markers.length
}

async function readItem(panel: Panel, rows: Block[][], mask: Block[], image: ImageData, engine: OcrEngine) {
    const { name, slot, title, right, level } = panel
    const inside = (box: Block) =>
        center(box) > center(title) + title.height * 0.5 && box.x >= title.x - title.height && box.x < right
    const second = mask.filter(inside)
    const lines: GearLine[] = []
    let previous: Block | undefined
    let retries = 0
    for (const row of rows) {
        const blocks = row.filter(inside)
        if (!blocks.length) continue
        if (blocks.some((b) => b.x + b.width > right + title.height)) return
        let text = rowText(blocks)
        const alternate = rowText(second.filter((b) => Math.abs(center(b) - center(blocks[0])) < b.height * 0.6))
        // 小号双字加点仍可单独复读，数值必须与原图相符。
        const bonus = /^([\u4e00-\u9fff]{1,3})([+-]\d+)$/.exec(text)
        if (
            slot.category === 'equipment' &&
            bonus &&
            retries < 4 &&
            !/^(力量|体质|敏捷|耐力|魔力|速度|伤害|防御|命中|气血|魔法|灵力|躲避)$/.test(bonus[1])
        ) {
            retries++
            const retry = await readDetail(image, blocks[0], engine).catch(() => '')
            if (/^(力量|体质|敏捷|耐力|魔力)[+-]\d+$/.test(retry) && retry.endsWith(bonus[2])) text = retry
        }
        const first = blocks[0]
        const height = Math.max(first.height, previous?.height ?? 0)
        const adjacent =
            !!previous && center(first) - center(previous) <= height * 2 && Math.abs(first.x - previous.x) <= height * 5
        lines.push({ text, alternate, adjacent })
        previous = first
    }
    // 一列里出现两份耐久度或相反的奇袭栏，说明分栏不可靠。
    if (repeatedMarkers(lines.map((line) => line.text).join('\n'))) return
    if (
        slot.category === 'jade' &&
        lines.some((line) => line.text.match(/奇袭(?:道具|特技)/g)?.some((effect) => !slot.effects.includes(effect)))
    )
        return
    const details = gearDetails(lines, slot)
    if (details) return { name, slot: slot.id, level, details }
}

export async function equipment(rows: Block[][], image: ImageData, engine: OcrEngine): Promise<CharacterAsset[]> {
    const mask = await gearText(image, engine).catch(() => [])
    const originals = jadeColumns(rows)
    const filtered = jadeColumns(mask)
    const panels = filtered.length > originals.length ? filtered : originals
    if (
        originals.length &&
        filtered.length === originals.length &&
        originals.some((panel, i) => panel.slot.id !== filtered[i].slot.id)
    )
        return []
    if (panels.length > 2 || (panels.length === 2 && panels[0].slot.id === panels[1].slot.id)) return []
    // 漏读一侧标题时，也不能把另一侧当作独立截图录入。
    if (
        panels.length === 1 &&
        [rows, mask].some((source) => {
            const text = source.map(rowText).join('\n')
            return (text.match(/上古玉魄?|玉魄/g)?.length ?? 0) > 1 || repeatedMarkers(text)
        })
    )
        return []
    if (!panels.length) {
        const single = equipmentPanel(rows, mask)
        if (single) panels.push(single)
    }
    const items: CharacterAsset[] = []
    for (const panel of panels) {
        const item = await readItem(panel, rows, mask.flat(), image, engine)
        if (!item) return []
        items.push(item)
    }
    return items
}
