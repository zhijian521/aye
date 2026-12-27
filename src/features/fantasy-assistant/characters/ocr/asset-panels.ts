import type { CharacterAsset, WarehouseItem } from '../../../../contracts/characters'
import { petPortraitIcons, petSkillIcons } from '../../game-asset-catalog'
import { petResourceLimit } from '../asset-readouts'
import { findTiles, matchIcons } from './icon-matcher'
import type { Block } from './panels'

export type AssetImport = {
    group: 'equipment' | 'pets'
    asset: CharacterAsset
    paired?: CharacterAsset
    warehouse?: Pick<WarehouseItem, 'id' | 'revision'>
}
const rowText = (row: Block[]) => row.map((b) => b.text).join('')

function highlighted(box: Block, image: ImageData) {
    let blue = 0
    for (let y = box.y; y < box.y + box.height; y++) {
        for (let x = box.x; x < box.x + box.width; x++) {
            const p = (y * image.width + x) * 4
            if (image.data[p + 2] > 150 && image.data[p + 2] - Math.max(image.data[p], image.data[p + 1]) > 60) blue++
        }
    }
    return blue > box.width * box.height * 0.2
}

export async function pet(rows: Block[][], image: ImageData): Promise<AssetImport | undefined> {
    const boxes = rows.flat()
    const levels = boxes.filter((b) => /^\d{1,3}级$/.test(b.text))
    const selected = levels.find((l) => highlighted(l, image)) ?? (levels.length === 1 ? levels[0] : undefined)
    const renameRow = rows.find((row) => row.some((b) => b.text === '改名'))
    const label = renameRow?.[renameRow.findIndex((b) => b.text === '改名') - 1]?.text
    const name =
        (label && !label.includes('/') ? label : undefined) ??
        (selected &&
            boxes.find(
                (b) =>
                    Math.abs(b.x - selected.x) < selected.height &&
                    b.y < selected.y &&
                    selected.y - b.y < selected.height * 1.7,
            )?.text)
    if (!name) return
    const details: string[] = []
    for (const row of rows) {
        const text = rowText(row).replace(/寿手?命/, '寿命')
        for (const [, label, value] of text.matchAll(
            /((?:攻击|防御|体力|法力|速度|躲闪)资质|参战等级|寿命|成长|气血|魔法|攻击|防御|速度|法伤|法防|忠诚|体质|魔力|力量|耐力|敏捷|潜能|经验):?(\d+(?:\.\d+)?(?:\/\d+){0,2})/g,
        )) {
            details.push(`${label}：${label === '气血' ? petResourceLimit(value) : value}`)
        }
        const element = /五行([金木水火土])/.exec(text)
        if (element) details.push(`五行：${element[1]}`)
    }
    const asset: CharacterAsset = { name, details: details.join('\n') }
    if (selected) {
        asset.level = Number.parseInt(selected.text)
        const side = Math.round(selected.height * 2.5)
        const box = {
            x: Math.round(selected.x - side - selected.height * 0.25),
            y: Math.round(selected.y - side + selected.height * 1.2),
            width: side,
            height: side,
        }
        if (box.x >= 0 && box.y >= 0 && box.x + side <= image.width && box.y + side <= image.height) {
            const portraits = petPortraitIcons.map((p) => ({ name: p.id, url: p.image }))
            const hits = await matchIcons(image, portraits, { tiles: [box], floor: 0.72, margin: 0.08, sampleSize: 32 })
            asset.portrait = hits[0]?.name
        }
    }
    const first = boxes.find((b) => b.text.startsWith('攻击资质'))
    const last = boxes.find((b) => b.text.startsWith('五') && first && b.x >= first.x - first.height && b.y > first.y)
    if (first && last) {
        const tiles = findTiles(image).filter(
            (b) => b.y > last.y + last.height && b.x >= first.x - first.height && b.x < first.x + first.height * 13,
        )
        const icons = petSkillIcons.flatMap((skill) =>
            skill.image ? [{ name: skill.displayName, url: skill.image }] : [],
        )
        const hits = await matchIcons(image, icons, {
            tiles,
            sampleSize: 32,
            floor: 0.65,
            margin: 0.04,
            appearance: { color: true, inset: 0.08, ignoreTopLeft: 0.26 },
        })
        asset.skills = hits
            .sort((a, b) => (Math.abs(a.box.y - b.box.y) > a.box.height / 2 ? a.box.y - b.box.y : a.box.x - b.box.x))
            .map((h) => h.name)
    }
    return { group: 'pets', asset }
}
