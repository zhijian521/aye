import type { CharacterDraft } from '../../../contracts/characters'
import { schoolHasSkill } from '../characters/schools'
import { calculateGrowth, growthCalculator, growthOptions } from './growth'

export const planGroups = ['师门', '辅助', '任务修炼', '召唤兽修炼', '人物', '召唤兽升级'] as const
type PlanGroup = (typeof planGroups)[number]
export type PlanLine = ReturnType<typeof planLine>

export const resources = [
    { key: 'experience', label: '人物经验', kind: 'sum' },
    { key: 'money', label: '梦幻币', kind: 'sum' },
    { key: 'cultivation', label: '修炼经验', kind: 'sum' },
    { key: 'petCultivation', label: '宠修经验', kind: 'sum' },
    { key: 'petExperience', label: '召唤兽经验', kind: 'sum' },
    { key: 'material', label: '资材', kind: 'sum' },
    { key: 'spentContribution', label: '消耗帮贡', kind: 'sum' },
    { key: 'contribution', label: '辅助帮贡要求', kind: 'max' },
    { key: 'cultivationContribution', label: '修炼累计帮贡要求', kind: 'max' },
    { key: 'roleLevel', label: '修炼人物等级要求', kind: 'max' },
    { key: 'dew', label: '月华露估算', kind: 'estimate' },
    { key: 'rounds', label: '100 环估算（轮）', kind: 'estimate' },
] as const

type ResourceKey = (typeof resources)[number]['key']
type Costs = Partial<Record<ResourceKey, number>>

export function planLine(
    key: string,
    group: PlanGroup,
    name: string,
    option: string,
    current?: number | null,
    removable = false,
) {
    const [field] = growthCalculator(option).fields
    const value = String(current ?? field.min)
    return {
        key,
        group,
        name,
        option,
        from: value,
        to: value,
        min: field.min,
        max: field.max,
        recorded: current != null,
        removable,
    }
}

export function newPlan(character: CharacterDraft) {
    const growth = new Map(growthOptions.map(({ label, value }) => [label, value]))
    const metric = (name: string) =>
        character.metrics.find((one) => one.group === 'attributes' && one.name === name)?.value
    const lines = [
        planLine('role', '人物', '人物等级', 'role', character.level),
        planLine('dan', '人物', '乾元丹', 'dan', metric('乾元丹')),
        planLine('fruit', '人物', '潜能果', 'fruit', metric('潜能果')),
    ]
    for (const { group, name, value } of character.metrics) {
        const id = `${group}:${name}`
        const option = growth.get(name)
        if (group === 'school-skills' && schoolHasSkill(character.school, name) !== false)
            lines.push(planLine(id, '师门', name, 'school', value))
        if (group === 'life-skills' && option?.startsWith('life-'))
            lines.push(planLine(id, '辅助', name, option, value))
        if (group === 'training' && option?.startsWith('cultivation-'))
            lines.push(planLine(id, '任务修炼', name, option, value))
        if (group === 'pet-training' && ['攻击控制力', '法术控制力', '防御控制力', '抗法控制力'].includes(name)) {
            lines.push(planLine(id, '召唤兽修炼', name, 'pet-cultivation', value))
        }
    }
    character.pets.forEach((pet, index) =>
        lines.push(planLine(`pet:${index}`, '召唤兽升级', pet.name, 'pet-level', pet.level)),
    )
    return { lines, ownedExp: String(metric('人物经验') ?? 0) }
}

const costKeys: Readonly<Record<string, readonly ResourceKey[]>> = {
    school: ['experience', 'money'],
    dan: ['experience', 'money'],
    life: ['experience', 'money', 'contribution', 'spentContribution'],
    cultivation: ['cultivation', 'money', 'material', 'cultivationContribution', 'roleLevel'],
    'pet-cultivation': ['petCultivation', 'rounds', 'roleLevel'],
    'pet-level': ['petExperience', 'dew'],
    role: ['experience'],
    fruit: ['experience'],
}

function calculateLine(line: PlanLine): { costs: Costs; invalidFrom?: boolean; invalidTo?: boolean; error?: string } {
    const valid = (level: string) =>
        /^\d+$/.test(level.trim()) && Number(level) >= line.min && Number(level) <= line.max
    const invalidFrom = !valid(line.from)
    const invalidTo = !valid(line.to)
    if (invalidFrom || invalidTo)
        return {
            costs: {},
            invalidFrom,
            invalidTo,
            error: `请输入 ${line.min} 至 ${line.max} 的整数。`,
        }
    if (Number(line.to) < Number(line.from)) return { costs: {}, invalidTo: true, error: '目标不能低于当前值。' }
    if (Number(line.to) === Number(line.from)) return { costs: {} }
    const keys = costKeys[line.option] ?? costKeys[line.option.split('-')[0]]
    const values = calculateGrowth(growthCalculator(line.option), [line.from, line.to])
    const costs: Costs = {}
    keys.forEach((key, index) => {
        costs[key] = Number(values[index][1])
    })
    return { costs }
}

export function summarizePlan(lines: readonly PlanLine[], existingExp: string) {
    const rows = lines.map((line) => ({ line, ...calculateLine(line) }))
    const owned = Number(existingExp)
    const invalidOwned = !/^\d+$/.test(existingExp.trim()) || !Number.isSafeInteger(owned)
    const totals = resources
        .map(({ key, label, kind }) => {
            const sources = rows.flatMap(({ line, costs }) => (costs[key] ? [{ line, value: costs[key] }] : []))
            const value =
                kind === 'max'
                    ? Math.max(0, ...sources.map((source) => source.value))
                    : sources.reduce((sum, source) => sum + source.value, 0)
            return { key, label, kind, value, sources }
        })
        .filter(({ value }) => value > 0)
    const experience = totals.find(({ key }) => key === 'experience')?.value ?? 0
    const skipped = rows.filter(({ error }) => error).length
    const remainingExp = invalidOwned ? undefined : Math.max(0, experience - owned)
    return { rows, totals, invalidOwned, skipped, remainingExp }
}
