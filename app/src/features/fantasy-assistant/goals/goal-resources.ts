import type { GoalMetric } from '../../../contracts/goals'
import { activeLocale, t } from '../../../localization'
import { growthCalculator, growthOptions } from '../tools/growth'
import { planLine, summarizePlan } from '../tools/growth-plan'
import { goalRequirements, progressFieldKey, type GoalEntry } from './progress'

export const summaryKeys = ['money', 'experience', 'spentContribution', 'material'] as const
export const resourceKeys = [...summaryKeys, 'cultivation', 'petCultivation'] as const
export type Resource = (typeof resourceKeys)[number]
export type Estimate = ReturnType<typeof estimate>

const options = new Map(growthOptions.map(({ label, value }) => [label, value]))
const controls = ['攻击控制力', '法术控制力', '防御控制力', '抗法控制力']

function calculatorFor(metric: GoalMetric | null) {
    if (!metric) return 'role'
    const { name, group } = metric
    const option = options.get(name)
    if (group === 'training' && option?.startsWith('cultivation-')) return option
    if (group === 'life-skills' && option?.startsWith('life-')) return option
    if (group === 'school-skills') return 'school'
    if (group === 'pet-training' && controls.includes(name)) return 'pet-cultivation'
    if (group === 'attributes' && (option === 'dan' || option === 'fruit')) return option
}

type Requirement = ReturnType<typeof goalRequirements>[number]

export function estimate(entries: readonly GoalEntry[], assigned = new Map<string, number>(), memberId?: string) {
    const highest = new Map<string, { row: Requirement; entry: GoalEntry; option: string }>()
    const unsupportedFields = new Set<string>()
    for (const entry of entries) {
        if (entry.completed) continue
        for (const row of goalRequirements(entry)) {
            if (row.state === 'inactive' || row.state === 'met' || (memberId && memberId !== row.id)) continue
            const key = progressFieldKey(row.id, row.metric)
            const option = calculatorFor(row.metric)
            const field = option ? growthCalculator(option).fields[0] : undefined
            if (
                !option ||
                !field ||
                row.target < field.min ||
                row.target > field.max ||
                (row.value !== null && (row.value < field.min || row.value > field.max))
            ) {
                unsupportedFields.add(key)
                continue
            }
            if ((highest.get(key)?.row.target ?? 0) < row.target) highest.set(key, { row, entry, option })
        }
    }
    const missingFields: { entry: GoalEntry; memberId: string; fieldKey: string }[] = []
    const lines = [...highest].flatMap(([key, { row, entry, option }]) => {
        const previous = assigned.get(key) ?? 0
        if (previous >= row.target) return []
        assigned.set(key, row.target)
        if (row.value === null) {
            missingFields.push({ entry, memberId: row.id, fieldKey: key })
            return []
        }
        return [
            {
                ...planLine(key, '人物', row.metric?.name ?? '', option, Math.max(row.value, previous)),
                to: String(row.target),
            },
        ]
    })
    const all = summarizePlan(lines, '0').totals
    const totals = Object.fromEntries(
        resourceKeys.map((key) => [key, all.find((row) => row.key === key)?.value ?? 0]),
    ) as Record<Resource, number>
    return { totals, missing: missingFields.length, unsupported: unsupportedFields.size, missingFields }
}

export function estimateForMember(entries: readonly GoalEntry[], id: string) {
    return estimate(entries, undefined, id)
}

const shortEnglishAmount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 })

export function resourceAmount(key: Resource, amount: number, compact = false) {
    if (compact && activeLocale.value === 'en-US' && amount >= 1_000_000) return shortEnglishAmount.format(amount)
    if (activeLocale.value === 'zh-CN' && (key === 'money' || key === 'experience')) {
        if (amount >= 100_000_000)
            return t('fantasy.goals.hundredMillion', { value: resourceNumber(amount / 100_000_000) })
        if (amount >= 10_000) return t('fantasy.goals.tenThousand', { value: resourceNumber(amount / 10_000) })
    }
    return resourceNumber(amount)
}

export function resourceNumber(amount: number) {
    return new Intl.NumberFormat(activeLocale.value, { maximumFractionDigits: 2 }).format(amount)
}
