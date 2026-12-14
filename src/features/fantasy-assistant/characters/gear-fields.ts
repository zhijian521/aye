import { t } from '../../../localization'
import type { AssetField } from './asset-fields'
import type { gearSlots } from './game-icons'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }

type GearSlot = typeof gearSlots[number]

export interface GearSection {
  key: string
  title: string
  options: string[]
  rows: AssetField[]
  fixed?: boolean
  effect?: boolean
  bonus?: boolean
}

const gear = rules.gear

function fieldSection(field: AssetField, slot: GearSlot, base: AssetField[], socket: string) {
  const { label, group, extra } = field
  if (label === '奇袭法术' && slot.category === 'jade') return 'ambush'
  if (group) return group
  if (label === '套装效果') return '套装'
  if (slot.effects.includes(label)) return label
  if (/^锻炼(等级)?$/.test(label)) return 'upgrade'
  if (/^精炼(等级)?$/.test(label)) return 'refine'
  if (label === '镶嵌宝石') return socket
  if (slot.conditions.includes(label) || ['灵尘', '钟灵石', '开运孔数', '符石', '五行'].includes(label)) return 'status'
  if (gear.traits.includes(label) || gear.jadeEffects.includes(label)) return 'trait'
  if (slot.base.includes(label) && !extra && !base.some(row => row.label === label)) return 'base'
  if (slot.gem.includes(label) && !extra) return 'gem'
  if (slot.extra.includes(label) || gear.statLabels.includes(label) || extra) return 'extra'
}

export function gearSections(slot: GearSlot, fields: AssetField[]) {
  const normal = slot.category === 'equipment'
  const jade = slot.category === 'jade'
  const base = slot.base.filter(label => label !== '奇袭法术')
  const sections: GearSection[] = [
    { key: 'base', title: t('fantasy.assets.base'), options: base, fixed: normal, rows: [] },
    { key: 'extra', title: t(jade ? 'fantasy.assets.extraJade' : 'fantasy.assets.additional'), options: slot.extra, bonus: !normal, rows: [] },
    { key: 'gem', title: t('fantasy.assets.gem'), options: slot.gem, rows: [] },
    { key: 'melt', title: t('fantasy.assets.melt'), options: normal ? [...base, ...slot.extra] : [], rows: [] },
    { key: 'trait', title: t(jade ? 'fantasy.assets.jadeTrait' : 'fantasy.assets.traitRow'),
      options: jade ? gear.jadeEffects : normal ? gear.traits : [], rows: [] },
    ...slot.effects.map(label => ({ key: label, title: label, options: [label], rows: [], effect: true })),
    { key: 'upgrade', title: t('fantasy.assets.enhance'), options: slot.conditions, rows: [] },
    { key: 'refine', title: t('fantasy.assets.refine'), options: slot.conditions, rows: [] },
    { key: 'socket', title: t('fantasy.assets.socket'), options: slot.conditions, rows: [] },
    { key: 'status', title: t('fantasy.assets.condition'), options: slot.conditions, rows: [] },
  ]
  if (jade) sections.splice(1, 0, { key: 'ambush', title: '奇袭法术', options: ['奇袭法术'], effect: true, rows: [] })
  const byKey = new Map(sections.map(group => [group.key, group]))
  const main = sections[0]
  const socket = fields.some(row => row.label.startsWith('精炼')) ? 'refine'
    : fields.some(row => row.label.startsWith('锻炼')) ? 'upgrade' : 'socket'
  for (const field of fields) {
    const key = fieldSection(field, slot, main.rows, socket)
    if (key) byKey.get(key)?.rows.push(field)
  }
  // 空的基础栏仅在输入后写入原文。
  const required = normal ? base : main.rows.length ? [] : base.slice(0, 1)
  for (const label of required) {
    if (!main.rows.some(row => row.label === label)) main.rows.push({ label, value: '' })
  }
  const ambush = byKey.get('ambush')
  if (ambush && !ambush.rows.length) ambush.rows.push({ label: '奇袭法术', value: '' })
  if (normal) main.rows.sort((a, b) => base.indexOf(a.label) - base.indexOf(b.label))
  return sections
}
