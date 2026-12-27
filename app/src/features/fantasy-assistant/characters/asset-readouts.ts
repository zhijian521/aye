import type { CharacterAsset } from '../../../contracts/characters'
import characterRules from './icon-catalog/character-rules.json' with { type: 'json' }
import { equipmentSlot } from './game-icons'

type DetailRow = { label: string; value: string }
export type GearProperty = DetailRow & { extra?: string; group?: string }
type BriefItem = { name: string; value: string; dim?: boolean }
type BriefRow = { label: string; items: BriefItem[] }

export function detailField(details: string, label: string) {
    const line = details.split('\n').find((value) => value.startsWith(label + '：') || value.startsWith(label + ':'))
    return line?.slice(label.length + 1).trim() ?? ''
}

export function detailRows(details: string, label: string): DetailRow[] {
    try {
        const rows: unknown = JSON.parse(detailField(details, label))
        if (!Array.isArray(rows)) return []
        return rows.filter(
            (item): item is DetailRow => typeof item?.label === 'string' && typeof item?.value === 'string',
        )
    } catch {
        return []
    }
}

// 气血、魔法取最后一段上限。经验、备注等字段的斜杠有其他含义。
export function petResourceLimit(value: string) {
    return /^(?:\d+\s*[/／]\s*){1,2}(\d+)$/.exec(value.trim())?.[1] ?? value
}

export function petStatValue(label: string, value: string) {
    return label === '气血' || label === '魔法' ? petResourceLimit(value) : value
}

// 编辑表单和悬浮详情共用字段顺序。战斗属性与同名资质分开显示。
const qualityNames = characterRules.pets.qualityFields.map((field) => field.label + '资质')
export const petStatGroups = [
    { title: 'fantasy.roster.attributes', fields: ['气血', '魔法', '攻击', '防御', '速度', '法伤', '法防'] },
    { title: 'fantasy.metrics.points', fields: ['体质', '魔力', '力量', '耐力', '敏捷', '潜能'] },
    { title: 'fantasy.assets.quality', fields: [...qualityNames, '成长'], editorExtra: ['寿命', '五行'] },
] as const
const petColumnLabels = new Set<string>(petStatGroups.flatMap((group) => [...group.fields]))

export function petDetails(details: string) {
    const lines = details.split('\n').flatMap((line) => {
        const group = /^(属性|加点|资质)[:：]/.exec(line)?.[1]
        if (!group) return [line]
        const rows = detailRows(line, group)
        if (!rows.length) return [line]
        return rows.map(({ label, value }) => {
            if (group === '资质' && qualityNames.includes(label + '资质')) label += '资质'
            return label + '：' + value
        })
    })
    // 有些手填档案把当前值和上限分行保存，优先采用独立的上限字段。
    const limits = new Set(lines.map((line) => /^\s*(气血|魔法)上限\s*[:：]/.exec(line)?.[1]))
    return lines
        .flatMap((line) => {
            const match = /^\s*(气血|魔法)(上限)?\s*[:：]\s*(.*)$/.exec(line)
            if (!match) return [line]
            const [, label, limit, value] = match
            return !limit && limits.has(label) ? [] : [label + '：' + petResourceLimit(value)]
        })
        .join('\n')
}

export function petPreview(details: string) {
    const rows = details
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
            const match = /^([^:：]+?)\s*[:：]\s*(.*)$/.exec(line.trim())
            return match ? { label: match[1], value: match[2] } : { label: '', value: line }
        })
    const columns = petStatGroups
        .map((group) => ({
            title: group.title,
            rows: group.fields.flatMap((label) => rows.filter((row) => row.label === label)),
        }))
        .filter((column) => column.rows.length)
    return {
        columns,
        other: rows.filter(
            ({ label }) => !petColumnLabels.has(label) && !['忠诚', '忠诚度', '当前气血', '当前魔法'].includes(label),
        ),
    }
}

export function petCardStats(details: string) {
    const growth = detailField(details, '成长')
    const stats = [
        ...characterRules.pets.cardAttributes.map((label) => ({ label, value: detailField(details, label) })),
        { label: characterRules.pets.growthLabel, value: growth },
    ]
    return stats.some((s) => s.value) ? stats : []
}

const slotName = (name: string) => (name === '腰带' ? '带' : (name.split('·').at(-1)?.slice(0, 1) ?? ''))
const suitName = (value: string) =>
    value.replace(/\s*(?:[（(]\s*\d+\s*\/\s*\d+\s*[)）]|\d+\s*\/\s*\d+|\*\s*\d+)\s*$/, '')

// 摘要与悬浮详情逐行读取，兼容旧分组和同一装备上的多条特效。
export function gearRows(details: string) {
    return details.split('\n').flatMap((raw): GearProperty[] => {
        const line = raw.trim()
        const match = /^([^:：]+?)\s*[:：]\s*(.+)$/.exec(line) ?? /^([\u4e00-\u9fff]+)\s*([+-]\d.*)$/.exec(line)
        if (!match) return line ? [{ label: '', value: line }] : []
        const [, label, value] = match
        if (['属性', '特殊', '状态'].includes(label)) {
            const rows = detailRows(line, label)
            if (rows.length) return rows
        }
        return [{ label, value }]
    })
}

// 兼容旧截图的「特效」记录。只过滤钟灵石加成，保留灵饰自己的同名强化词条。
export function spiritField({ label, value }: DetailRow) {
    if (
        label === '特效加成' ||
        ((label === '套装效果' || label === '套装') && /[+\-＋－]\s*\d|已生效|未生效/.test(value))
    )
        return
    if (label === '特效' && /[（(]\s*\d+\s*级\s*[)）]$/.test(value)) return '钟灵石'
    return label
}

export function gearBrief(equipment: CharacterAsset[]) {
    const bySlot = new Map(equipment.map((asset) => [equipmentSlot(asset), asset.details]))
    const slots = characterRules.gear.slots.map(({ name, category }) => ({
        name,
        category,
        rows: gearRows(bySlot.get(name) ?? ''),
    }))
    function effects(label: string): BriefItem[] {
        const names = new Set(
            slots.flatMap(({ category, rows }) => {
                if (label === '特技' && category !== 'equipment') return []
                return rows
                    .filter((row) => row.label === label)
                    .map((row) => row.value.trim())
                    .filter(
                        (value) =>
                            value &&
                            value !== '空' &&
                            (category !== 'spirit' || spiritField({ label, value }) === label),
                    )
            }),
        )
        return [...names].map((name) => ({ name, value: '' }))
    }
    const suits = new Map<string, number>()
    for (const slot of slots.filter((row) => row.category === 'equipment')) {
        const value = slot.rows.find((row) => row.label === '套装' || row.label === '套装效果')?.value.trim()
        if (value && value !== '空') {
            const name = suitName(value)
            if (name) suits.set(name, (suits.get(name) ?? 0) + 1)
        }
    }
    function levels(label: string, category: string, keyword: string): BriefRow {
        return {
            label,
            items: slots
                .filter((slot) => slot.category === category)
                .map((slot) => {
                    const detail =
                        slot.rows.find((row) => row.label === keyword || row.label === keyword + '等级')?.value ?? ''
                    const value = /\d+(?:\.\d+)?/.exec(detail)?.[0] ?? '—'
                    return { name: slotName(slot.name), value, dim: value === '—' }
                }),
        }
    }
    return {
        effects: [
            { label: '特技', items: effects('特技') },
            { label: '特效', items: effects('特效') },
            {
                label: '套装',
                items: [...suits].map(([name, count]) => ({
                    name,
                    value: `×${count}`,
                    dim: count < characterRules.gear.suitActiveCount,
                })),
            },
        ],
        levels: [levels('宝石', 'equipment', '锻炼'), levels('灵饰', 'spirit', '精炼'), levels('玉魄', 'jade', '灵尘')],
    }
}
