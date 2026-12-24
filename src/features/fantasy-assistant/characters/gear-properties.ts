import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import { gearRows, spiritField, type GearProperty } from './asset-readouts'
import { equipmentSlot, gearSlots, isBaseStat } from './game-icons'
import rules from './icon-catalog/character-rules.json' with { type: 'json' }

type Group = { label: string; tone: string; order: number; items: GearProperty[] }

export function gearProperties(asset: CharacterAsset, { publicOnly = false } = {}) {
    const part = equipmentSlot(asset)
    const slot = gearSlots.find((s) => s.name === part)
    const groups = new Map<string, Group>()
    const notes: string[] = []
    const add = (label: string, tone: string, order: number, item: GearProperty) => {
        const group = groups.get(label) ?? { label, tone, order, items: [] }
        group.items.push(item)
        groups.set(label, group)
    }
    const base = new Set<string>()
    for (const row of gearRows(asset.details)) {
        const label = slot?.category === 'spirit' ? spiritField(row) : row.label
        if (label == null) continue
        const { value } = row
        if (!label || label === '备注') {
            notes.push(label ? `${label}：${value}` : value)
        } else if (
            ['特技', '特效', '特效加成', '套装', '套装效果', '符石组合', '奇袭道具', '奇袭特技', '奇袭法术'].includes(
                label,
            )
        ) {
            const tone = label === '特技' ? 'skill' : label.startsWith('套装') ? 'suit' : 'effect'
            add(label, tone, 5, { label: '', value })
        } else if (/^(锻炼|精炼|灵尘)(等级)?$/.test(label)) {
            const unit = label.startsWith('灵尘') ? '级' : '段'
            add(label.replace(/等级$/, ''), 'upgrade', 6, {
                label: '',
                value: /^\d+$/.test(value) ? `${value} ${unit}` : value,
            })
        } else if (['镶嵌宝石', '钟灵石', '开运孔数', '符石'].includes(label)) {
            add(label, 'upgrade', 6, { label: '', value })
        } else if (['耐久度', '五行', '修理失败'].includes(label)) {
            add(t('fantasy.assets.condition'), 'status', 7, row)
        } else if (['宝石', '熔炼', '附加', '基础'].includes(label)) {
            add(label, label === '基础' ? 'base' : 'extra', 2, { label: '', value })
        } else if (
            rules.gear.statLabels.includes(label) ||
            slot?.base.includes(label) ||
            slot?.extra.includes(label) ||
            (publicOnly
                ? slot?.gem.includes(label) ||
                  rules.gear.traits.includes(label) ||
                  rules.gear.jadeEffects.includes(label) ||
                  label === '抵抗封印等级'
                : row.group)
        ) {
            // 同名词条可重复。灵饰的强化值附在原词条后，不能合并到主属性。
            const bonus = /^(.*?)\s*\[([^\]]+)\]$/.exec(value)
            const item = { label, value: bonus?.[1] ?? value, extra: bonus?.[2] ?? row.extra }
            const main = slot && isBaseStat(slot, label) && !base.has(label) && !item.extra
            const trait = rules.gear.traits.includes(label) || rules.gear.jadeEffects.includes(label)
            if (row.group === 'trait' || (!row.group && trait && !main && !slot?.extra.includes(label))) {
                add(t('fantasy.assets.trait'), 'effect', 2, item)
            } else if (row.group === 'melt') add(t('fantasy.assets.melt'), 'upgrade', 4, item)
            else if (row.group === 'gem' || (!row.group && !main && slot?.gem.includes(label)))
                add(t('fantasy.assets.gem'), 'upgrade', 3, item)
            else if (
                row.group === 'extra' ||
                (!row.group && !main && (item.extra || base.has(label) || slot?.extra.includes(label)))
            ) {
                add(t('fantasy.assets.additional'), 'extra', 1, item)
            } else {
                base.add(label)
                add(t('fantasy.assets.base'), 'base', 0, item)
            }
        } else notes.push(`${label}：${value}`)
    }
    return { groups: [...groups.values()].sort((a, b) => a.order - b.order), notes }
}
