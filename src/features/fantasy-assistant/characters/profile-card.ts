import { characterMetricGroups } from '../../../contracts/characters'
import type { CharacterAsset, CharacterDraft } from '../../../contracts/characters'

export const equipmentSlots = [
  { value: 'weapon', label: '武器' }, { value: 'helmet', label: '头盔／发钗' }, { value: 'armor', label: '衣服' },
  { value: 'necklace', label: '项链' }, { value: 'belt', label: '腰带' }, { value: 'shoes', label: '鞋子' },
  { value: 'jade-yin', label: '玉魄·阴' }, { value: 'jade-yang', label: '玉魄·阳' },
  { value: 'ring', label: '灵饰 · 戒指' }, { value: 'earring', label: '灵饰 · 耳饰' }, { value: 'bracelet', label: '灵饰 · 手镯' }, { value: 'pendant', label: '灵饰 · 佩饰' },
] as const

export const standardMetrics = {
  attributes: ['气血', '魔法', '活力', '体力', '人气', '帮贡', '门贡', '命中', '伤害', '防御', '速度', '法伤', '法防', '体质', '魔力', '力量', '耐力', '敏捷', '乾元丹', '潜能果'],
  training: ['攻击修炼', '防御修炼', '法术修炼', '抗法修炼', '猎术修炼'],
  'pet-training': ['攻击控制力', '防御控制力', '法术控制力', '抗法控制力'],
  'life-skills': ['强身术', '强壮', '神速', '冥想', '烹饪技巧', '中药医理', '打造技巧', '裁缝技巧', '炼金术'],
} as const

export function assetSummary(asset: CharacterAsset) {
  return [equipmentSlots.find(({ value }) => value === asset.slot)?.label, asset.level == null ? '' : `${asset.level} 级`,
    asset.skills?.length ? asset.skills.join('、') : ''].filter(Boolean).join(' · ')
}

function lines(context: CanvasRenderingContext2D, text: string, available: number) {
  return text.split(/\r?\n/).flatMap((paragraph) => {
    const wrapped: string[] = []
    let row = ''
    for (const char of paragraph) {
      if (row && context.measureText(row + char).width > available) {
        wrapped.push(row)
        row = ''
      }
      row += char
    }
    return [...wrapped, row]
  })
}

export async function renderProfileCard(draft: CharacterDraft, includeServer: boolean) {
  const width = 720
  const padding = 36
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('canvas-unavailable')
  await document.fonts.load('400 24px "Zhijian Rounded SC"')
  const fitRows: { text: string; font: string; height: number; color: string }[] = []
  const add = (text: string, size = 19, color = '#243433') => {
    const font = `400 ${size}px "Zhijian Rounded SC", "Microsoft YaHei UI", sans-serif`
    context.font = font
    for (const line of lines(context, text, width - 2 * padding)) fitRows.push({ text: line, font, height: Math.ceil(size * 1.55), color })
  }
  add('AYE  /  梦幻助手  /  角色档案', 16, '#426c62')
  add(draft.name, 36)
  add([includeServer && draft.server, draft.school, draft.level === null ? '等级未录' : `${draft.level} 级`].filter(Boolean).join(' · '), 19, '#426c62')
  for (const group of characterMetricGroups) {
    const metrics = draft.metrics.filter(({ group: id }) => id === group.value)
    if (!metrics.length) continue
    add(`　
${group.label}`, 23, '#426c62')
    add(metrics.map(({ name, value }) => `${name} ${value}`).join('　·　'))
  }
  for (const [label, assets] of [['装备／灵饰', draft.equipment], ['召唤兽', draft.pets]] as const) {
    if (!assets.length) continue
    add(`　
${label}`, 23, '#426c62')
    for (const asset of assets) add([asset.name, assetSummary(asset)].filter(Boolean).join(' · '))
  }
  canvas.width = width
  canvas.height = fitRows.reduce((height, row) => height + row.height, 2 * padding)
  if (canvas.height > 14_000) throw new Error('card-too-long')
  context.fillStyle = '#f4f2e9'
  context.fillRect(0, 0, width, canvas.height)
  context.fillStyle = '#467564'
  context.fillRect(0, 0, width, 6)
  context.textBaseline = 'top'
  let top = padding
  for (const row of fitRows) {
    context.fillStyle = row.color
    context.font = row.font
    context.fillText(row.text, padding, top)
    top += row.height
  }
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('png-unavailable')), 'image/png'))
}
