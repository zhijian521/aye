import { characterMetricGroups, type CharacterProfile } from '../../../contracts/characters'
import type { GoalMetric } from '../../../contracts/goals'
import { formatHundredths, type GoalEntry } from './progress'
import { t } from '../../../localization'
import { metricKey, metricLimit, metricNames } from '../characters/metrics'
import { schoolHasSkill } from '../characters/schools'

export function goalSubtitle(entry: GoalEntry) {
    const { draft } = entry.record
    if (draft.kind === 'combo')
        return t('fantasy.goals.completion', { met: entry.combo?.met ?? 0, count: entry.combo?.applicable ?? 0 })
    if (draft.kind === 'manual')
        return `${t(`fantasy.goals.${entry.category}`)} · ${formatHundredths(draft.targetHundredths)} ${draft.unit}`
    const { metric, target, name } = draft
    const kind = !metric
        ? t('fantasy.goals.level')
        : metric.name !== name && !name.startsWith(metric.name + ' · ')
          ? metric.name
          : t(`fantasy.goals.groupName.${metric.group}`)
    const amount = metric?.group === 'attributes' ? target : t('fantasy.roster.levelValue', { level: target })
    return `${kind} · ${amount}`
}

export function goalModes() {
    return (['level', 'metric', 'money', 'gear', 'manual', 'combo'] as const).map((value) => ({
        value,
        label: t(`fantasy.goals.${value}`),
    }))
}

export function metricChoices(profiles: CharacterProfile[]) {
    if (!profiles.length) return []
    const choices = new Map<string, GoalMetric>()
    for (const group of characterMetricGroups) {
        for (const { draft } of profiles) {
            for (const name of metricNames(group.value, draft.school)) {
                const metric = { group: group.value, name }
                choices.set(metricKey(metric), metric)
            }
            for (const row of draft.metrics) {
                if (
                    row.group !== group.value ||
                    (row.group === 'school-skills' && schoolHasSkill(draft.school, row.name) === false)
                )
                    continue
                choices.set(metricKey(row), { group: row.group, name: row.name })
            }
        }
    }
    return [...choices].map(([value, metric]) => ({
        value,
        metric,
        label: `${characterMetricGroups.find((g) => g.value === metric.group)?.label} · ${metric.name}`,
    }))
}

export function targetNumber(raw: string, metric: GoalMetric | null) {
    const limit = metric ? metricLimit(metric) : 200
    return /^[1-9][0-9]{0,8}$/.test(raw.trim()) && Number(raw) <= limit ? Number(raw) : undefined
}

export function goalGap(value: number, target: number) {
    if (value === target) return t('fantasy.goals.met')
    return t(value < target ? 'fantasy.goals.gap' : 'fantasy.goals.above', { amount: Math.abs(target - value) })
}

export function fieldLabel(field: GoalMetric | null, fields: readonly { metric: GoalMetric | null }[]) {
    const rank = t('fantasy.goals.rank')
    if (!field) return rank
    const duplicate = fields.some(
        ({ metric }) => (metric?.name ?? rank) === field.name && metric?.group !== field.group,
    )
    return duplicate
        ? [characterMetricGroups.find((g) => g.value === field.group)?.label, field.name].join(' · ')
        : field.name
}
