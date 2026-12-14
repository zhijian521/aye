import type { CharacterAsset } from '../../../contracts/characters'
import characterRules from './icon-catalog/character-rules.json' with { type: 'json' }
import { equipmentSlot } from './game-icons'

type DetailRow = { label: string; value: string }
type BriefItem = { name: string; value: string; dim?: boolean }
type BriefRow = { label: string; items: BriefItem[]; columns?: number }

export function detailField(details: string, label: string) {
  const line = details.split('\n').find(value => value.startsWith(label + '：') || value.startsWith(label + ':'))
  return line?.slice(label.length + 1).trim() ?? ''
}

export function detailRows(details: string, label: string): DetailRow[] {
  try {
    const rows: unknown = JSON.parse(detailField(details, label))
    if (!Array.isArray(rows)) return []
    return rows.filter((item): item is DetailRow => typeof item?.label === 'string' && typeof item?.value === 'string')
  } catch {
    return []
  }
}

// 只取气血最后一段上限，保留魔法、经验和备注中的斜杠。
export function petHealth(value: string) {
  return /^(?:\d+\s*[/／]\s*){1,2}(\d+)$/.exec(value.trim())?.[1] ?? value
}

export function petDetails(details: string) {
  return details.split('\n').map(line => {
    const match = /^(\s*气血\s*[:：]\s*)(.*)$/.exec(line)
    if (match) return match[1] + petHealth(match[2])
    if (/^属性[:：]/.test(line)) {
      const rows = detailRows(line, '属性')
      if (rows.length) return rows.map(row => row.label + '：' + (row.label === '气血' ? petHealth(row.value) : row.value)).join('\n')
    }
    return line
  }).join('\n')
}

export function petCardStats(details: string) {
  const growth = detailField(details, '成长')
  const stats = [
    ...characterRules.pets.cardAttributes.map(label => ({ label, value: detailField(details, label) })),
    { label: characterRules.pets.growthLabel, value: growth },
  ]
  return stats.some(s => s.value) ? stats : []
}

const slotName = (name: string) => name === '腰带' ? '带' : name.split('·').at(-1)?.slice(0, 1) ?? ''
const suitName = (value: string) => value.replace(/\s*(?:[（(]\s*\d+\s*\/\s*\d+\s*[)）]|\d+\s*\/\s*\d+|\*\s*\d+)\s*$/, '')

export function gearBrief(equipment: CharacterAsset[]) {
  const bySlot = new Map(equipment.map(asset => [equipmentSlot(asset), asset.details]))
  const slots = characterRules.gear.slots.map(({ name, category }) => {
    const details = bySlot.get(name) ?? ''
    const fields = (key: string, labels: string[]) => {
      const plain = labels.map(label => ({ label, value: detailField(details, label) })).filter(row => row.value)
      return [...plain, ...detailRows(details, key).filter(row => !plain.some(field => field.label === row.label))]
    }
    return { name, category, effects: fields('特殊', ['特技', '特效', '套装', '套装效果']), conditions: fields('状态', ['锻炼', '锻炼等级', '精炼', '精炼等级', '灵尘', '灵尘等级']) }
  })
  function effects(label: string): BriefItem[] {
    const names = new Set(slots.flatMap(({ category, effects }) => {
      if (label === '特技' && category !== 'equipment') return []
      return effects.filter(row => row.label === label).map(row => row.value.trim())
        .filter(value => value && value !== '空' && !(category === 'spirit' && /[（(]\s*\d+\s*级\s*[)）]$/.test(value)))
    }))
    return [...names].map(name => ({ name, value: '' }))
  }
  const suits = new Map<string, number>()
  for (const slot of slots.filter(row => row.category === 'equipment')) {
    const value = slot.effects.find(row => row.label === '套装' || row.label === '套装效果')?.value.trim()
    if (value && value !== '空') {
      const name = suitName(value)
      if (name) suits.set(name, (suits.get(name) ?? 0) + 1)
    }
  }
  function levels(label: string, category: string, keyword: string, columns: number): BriefRow {
    return { label, columns, items: slots.filter(slot => slot.category === category).map(slot => {
      const detail = slot.conditions.find(row => row.label.includes(keyword))?.value ?? ''
      const value = /\d+(?:\.\d+)?/.exec(detail)?.[0] ?? '—'
      return { name: slotName(slot.name), value, dim: value === '—' }
    }) }
  }
  return [
    [{ label: '特技', items: effects('特技') }, { label: '特效', items: effects('特效') },
      { label: '套装', items: [...suits].map(([name, count]) => ({ name, value: `*${count}`, dim: count < characterRules.gear.suitActiveCount })) }] satisfies BriefRow[],
    [levels('宝石', 'equipment', '锻炼', 3), levels('灵饰', 'spirit', '精炼', 4), levels('玉魄', 'jade', '灵尘', 2)],
  ]
}
