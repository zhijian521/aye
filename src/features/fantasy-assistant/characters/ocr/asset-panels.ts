import type { CharacterAsset } from '../../../../contracts/characters'
import type { OcrEngine } from '../../../../contracts/ocr'
import { petPortraitIcons, petSkillIcons } from '../../game-asset-catalog'
import { petHealth } from '../asset-readouts'
import { gearOptions, gearSlots } from '../game-icons'
import { findTiles, matchIcons } from './icon-matcher'
import { gearText, readDetail } from './image'
import { center, type Block } from './panels'

export type AssetImport = { group: 'equipment' | 'pets'; asset: CharacterAsset }
const rowText = (row: Block[]) => row.map(b => b.text).join('')

export function equipmentTitle(rows: Block[][]) {
  for (const block of rows.slice(0, 5).flat()) {
    const slots = gearSlots.filter(slot => gearOptions(slot.id).some(entry => entry.name === block.text))
    if (slots.length === 1) return { name: block.text, slot: slots[0].id, block }
  }
}

export async function equipment(rows: Block[][], title: NonNullable<ReturnType<typeof equipmentTitle>>,
  image: ImageData, engine: OcrEngine): Promise<AssetImport> {
  const { name, slot, block } = title
  const mask = (await gearText(image, engine).catch(() => [])).flat()
  const details: string[] = []
  let level: number | undefined
  let suit = false
  let retries = 0
  for (const row of rows) {
    const relevant = row.filter(b => b.x >= block.x - block.height)
    if (!relevant.length) continue
    let raw = rowText(relevant)
    const second = mask.filter(b => b.x >= block.x - block.height && Math.abs(center(b) - center(relevant[0])) < b.height * .6)
    const alternate = rowText(second)
    const rank = /^等级:?(\d{1,3})/.exec(raw)
    if (rank && Number(rank[1]) <= 200) level = Number(rank[1])
    if (level == null) continue
    const bonus = /^([\u4e00-\u9fff]{1,3})([+-]\d+)$/.exec(raw)
    if (bonus && retries < 4 && !/^(力量|体质|敏捷|耐力|魔力|速度|伤害|防御|命中|气血)$/.test(bonus[1])) {
      retries++
      const retry = await readDetail(image, relevant[0], engine).catch(() => '')
      if (/^(力量|体质|敏捷|耐力|魔力)[+-]\d+$/.test(retry) && retry.endsWith(bonus[2])) raw = retry
    }
    const element = /五行:?(金|木|水|火|土)/.exec(raw)
    if (element) details.push(`五行：${element[1]}`)
    if (/制造者/.test(raw)) break
    if (/套装效果/.test(raw)) { suit = true; continue }
    const text = raw.replace(/^防脚(?=\+)/, alternate.startsWith('防御') ? '防御' : '防脚')
      .replace(/节中(?=\+)/, '命中').replace(/^炼等级(?=\d)/, '锻炼等级').replace('镶宝石', '镶嵌宝石')
      .replace(/(?<=\+)了(?=\(已生效\))/, '7').replace(/^(防御)(?=\d+\[)/, '$1+')
    for (const [, label, amount, bonus] of text.matchAll(/(抵抗封印等级|气血回复效果|法术防御|法术伤害|伤害|命中|气血|魔法|速度|防御|灵力|力量|敏捷|耐力|体质|魔力|躲避|固伤)([+-]\d+)(?:\[([+-]\d+)\]?)?/g)) {
      details.push(`${suit ? '套装效果：' : ''}${label}${suit ? '' : '：'}${amount}${bonus ? ` [${bonus}]` : ''}`)
    }
    for (const [, label, value] of text.matchAll(/(耐久度|锻炼等级|精炼等级|开运孔数):?(\d+(?:孔\/?\d+孔)?)/g)) {
      details.push(`${label.replace('等级', '')}：${value.replace(/孔(?=\d)/, '孔/')}`)
    }
    const extra = /(特技|特效|镶嵌宝石|套装):?(.+)/.exec(text)
    if (extra) details.push(`${extra[1]}：${extra[2]}`)
  }
  return { group: 'equipment', asset: { name, level, slot, details: details.join('\n') } }
}

function highlighted(box: Block, image: ImageData) {
  let blue = 0
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      const p = (y * image.width + x) * 4
      if (image.data[p + 2] > 150 && image.data[p + 2] - Math.max(image.data[p], image.data[p + 1]) > 60) blue++
    }
  }
  return blue > box.width * box.height * .2
}

export async function pet(rows: Block[][], image: ImageData): Promise<AssetImport | undefined> {
  const boxes = rows.flat()
  const levels = boxes.filter(b => /^\d{1,3}级$/.test(b.text))
  const selected = levels.find(l => highlighted(l, image)) ?? (levels.length === 1 ? levels[0] : undefined)
  const renameRow = rows.find(row => row.some(b => b.text === '改名'))
  const label = renameRow?.[renameRow.findIndex(b => b.text === '改名') - 1]?.text
  const name = (label && !label.includes('/') ? label : undefined) ?? (selected && boxes.find(b =>
    Math.abs(b.x - selected.x) < selected.height && b.y < selected.y && selected.y - b.y < selected.height * 1.7)?.text)
  if (!name) return
  const details: string[] = []
  for (const row of rows) {
    const text = rowText(row).replace(/寿手?命/, '寿命')
    for (const [, label, value] of text.matchAll(/((?:攻击|防御|体力|法力|速度|躲闪)资质|参战等级|寿命|成长|气血|魔法|攻击|防御|速度|法伤|法防|忠诚|体质|魔力|力量|耐力|敏捷|潜能|经验):?(\d+(?:\.\d+)?(?:\/\d+){0,2})/g)) {
      details.push(`${label}：${label === '气血' ? petHealth(value) : value}`)
    }
    const element = /五行([金木水火土])/.exec(text)
    if (element) details.push(`五行：${element[1]}`)
  }
  const asset: CharacterAsset = { name, details: details.join('\n') }
  if (selected) {
    asset.level = Number.parseInt(selected.text)
    const side = Math.round(selected.height * 2.5)
    const box = { x: Math.round(selected.x - side - selected.height * .25), y: Math.round(selected.y - side + selected.height * 1.2), width: side, height: side }
    if (box.x >= 0 && box.y >= 0 && box.x + side <= image.width && box.y + side <= image.height) {
      const portraits = petPortraitIcons.map(p => ({ name: p.id, url: p.image }))
      const hits = await matchIcons(image, portraits, { tiles: [box], floor: .72, margin: .08, sampleSize: 32 })
      asset.portrait = hits[0]?.name
    }
  }
  const first = boxes.find(b => b.text.startsWith('攻击资质'))
  const last = boxes.find(b => b.text.startsWith('五') && first && b.x >= first.x - first.height && b.y > first.y)
  if (first && last) {
    const tiles = findTiles(image).filter(b => b.y > last.y + last.height && b.x >= first.x - first.height && b.x < first.x + first.height * 13)
    const icons = petSkillIcons.flatMap(skill => skill.image ? [{ name: skill.displayName, url: skill.image }] : [])
    const hits = await matchIcons(image, icons, { tiles, sampleSize: 32, floor: .65, margin: .04, appearance: { color: true, inset: .08, ignoreTopLeft: .26 } })
    asset.skills = hits.sort((a, b) => Math.abs(a.box.y - b.box.y) > a.box.height / 2 ? a.box.y - b.box.y : a.box.x - b.box.x).map(h => h.name)
  }
  return { group: 'pets', asset }
}
