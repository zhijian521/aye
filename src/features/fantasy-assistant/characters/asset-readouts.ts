import type { CharacterAsset } from '../../../contracts/characters'
import characterRules from './icon-catalog/character-rules.json'
import { equipmentSlot } from './game-icons'

type DetailRow = { label: string; value: string }
type BriefItem = { name: string; value: string; dim?: boolean }
type BriefRow = { label: string; items: BriefItem[]; columns?: number }

export function detailField(details: string, label: string) {
  const prefix = `${label}：`
  return details.split('\n').find(line => line.startsWith(prefix))?.slice(prefix.length).trim() ?? ''
}

function detailRows(details: string, label: string): DetailRow[] {
  try {
    const rows: unknown = JSON.parse(detailField(details, label))
    if (!Array.isArray(rows)) return []
    return rows.filter((item): item is DetailRow => typeof item?.label === 'string' && typeof item?.value === 'string')
  } catch {
    return []
  }
}

export function petCardStats(pet: CharacterAsset) {
  const rows = detailRows(pet.details, '属性')
  const growth = detailField(pet.details, '成长')
  if (!rows.length && !growth) return []
  return [
    ...characterRules.pets.cardAttributes.map(label => ({ label, value: rows.find(row => row.label === label)?.value ?? '' })),
    { label: characterRules.pets.growthLabel, value: growth },
  ]
}

const slotName = (name: string) => name === '腰带' ? '带' : name.split('·').at(-1)?.slice(0, 1) ?? ''
const suitName = (value: string) => value.replace(/\s*(?:[（(]\s*\d+\s*\/\s*\d+\s*[)）]|\d+\s*\/\s*\d+|\*\s*\d+)\s*$/, '')

export function gearBrief(equipment: CharacterAsset[]) {
  const bySlot = new Map(equipment.map(asset => [equipmentSlot(asset), asset.details]))
  const slots = characterRules.gear.slots.map(({ name, category }) => {
    const details = bySlot.get(name) ?? ''
    return { name, category, effects: detailRows(details, '特殊'), conditions: detailRows(details, '状态') }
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
      const value = /\d+(?:\.\d+)?/.exec(detail)?.[0] ?? '0'
      return { name: slotName(slot.name), value, dim: Number(value) === 0 }
    }) }
  }
  return [
    [{ label: '特技', items: effects('特技') }, { label: '特效', items: effects('特效') },
      { label: '套装', items: [...suits].map(([name, count]) => ({ name, value: `*${count}`, dim: count < characterRules.gear.suitActiveCount })) }] satisfies BriefRow[],
    [levels('宝石', 'equipment', '锻炼', 3), levels('灵饰', 'spirit', '精炼', 4), levels('玉魄', 'jade', '灵尘', 2)],
  ]
}
