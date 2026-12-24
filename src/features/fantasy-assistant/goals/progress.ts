import type { CharacterProfile } from '../../../contracts/characters'
import type { ComboGoalItem, GoalDraft, GoalRecord } from '../../../contracts/goals'
import { schoolHasSkill } from '../characters/schools'

export const maxHundredths = 99_999_999_999

export function parseHundredths(input: string) {
    const match = /^([+-]?)(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.trim())
    if (!match) return null
    const magnitude = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'))
    if (magnitude === 0 || magnitude > maxHundredths) return null
    return match[1] === '-' ? -magnitude : magnitude
}

const progressFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
export const formatHundredths = (value: number) => progressFormat.format(value / 100)

// 流水按录入倒序返回，先逐目标回算余额，再按用户填写的日期展示。
export function adjustmentBalances(record: GoalRecord) {
    let balance = record.progressHundredths
    return record.adjustments.map((item) => {
        const after = balance
        balance -= item.deltaHundredths
        return { ...item, before: balance, balance: after }
    })
}

type CharacterGoal = Extract<GoalDraft, { kind: 'character' }>
type ComboGoal = Extract<GoalDraft, { kind: 'combo' }>

function progressRow(profile: CharacterProfile | undefined, target: number, metric: ComboGoalItem['metric']) {
    const draft = profile?.draft
    const name = draft?.name ?? '不可用角色'
    const recorded = metric
        ? draft?.metrics.find((row) => row.group === metric.group && row.name === metric.name)
        : undefined
    const applicable =
        metric?.group !== 'school-skills' || (schoolHasSkill(draft?.school ?? '', metric.name) ?? !!recorded)
    if (!draft || !applicable) {
        const reason = !draft ? 'missing' : 'notApplicable'
        return { name, target, value: null, percent: null, state: 'inactive' as const, reason } as const
    }
    const value = metric ? (recorded?.value ?? null) : draft.level
    const percent = value === null ? null : Math.min(value >= target ? 100 : 99, Math.round((value / target) * 100))
    return {
        name,
        target,
        value,
        percent,
        state: value === null ? ('unknown' as const) : value >= target ? ('met' as const) : ('pending' as const),
    }
}

export type ProgressRow = ReturnType<typeof progressRow>

export function characterProgress(draft: CharacterGoal, characters: readonly CharacterProfile[]) {
    const roster = new Map(characters.map((profile) => [profile.draft.id, profile]))
    const rows = draft.memberIds.map((id) => ({
        id,
        metric: draft.metric,
        ...progressRow(roster.get(id), draft.target, draft.metric),
    }))
    const eligible = rows.filter((row) => row.state !== 'inactive')
    const applicable = eligible.length
    const met = eligible.filter((row) => row.state === 'met').length
    const completed = applicable > 0 && met === applicable
    // 普通养成目标沿用旧版：各人按实际值累计，到达目标后封顶。
    const current = eligible.reduce((sum, row) => sum + Math.min(row.value ?? 0, draft.target), 0)
    const percent = applicable
        ? Math.min(completed ? 100 : 99, Math.round((current / (draft.target * applicable)) * 100))
        : 0
    return { rows, applicable, met, completed, percent }
}

export function comboProgress(draft: ComboGoal, characters: readonly CharacterProfile[]) {
    const roster = new Map(characters.map((profile) => [profile.draft.id, profile]))
    const rows = draft.items.map((item) => ({
        ...item,
        ...progressRow(roster.get(item.characterId), item.target, item.metric),
    }))
    const applicable = rows.filter((row) => row.state !== 'inactive').length
    const met = rows.filter((row) => row.state === 'met').length
    const completed = applicable > 0 && met === applicable
    // 组合可混用属性和等级，只数达标项，不把不同量纲相加。
    const percent = applicable ? Math.min(completed ? 100 : 99, Math.round((met / applicable) * 100)) : 0
    const groups = draft.memberIds.map((id) => {
        const items = rows.filter((row) => row.characterId === id)
        return {
            id,
            name: roster.get(id)?.draft.name ?? '不可用角色',
            rows: items,
            met: items.filter((row) => row.state === 'met').length,
            applicable: items.filter((row) => row.state !== 'inactive').length,
        }
    })
    return { groups, applicable, met, completed, percent }
}

export function goalProgress(record: GoalRecord, profiles: readonly CharacterProfile[]) {
    const { draft, progressHundredths } = record
    if (draft.kind === 'manual') {
        const completed = progressHundredths >= draft.targetHundredths
        const percent = Math.max(
            0,
            Math.min(completed ? 100 : 99, Math.round((progressHundredths / draft.targetHundredths) * 100)),
        )
        return { record, completed, percent, category: draft.category ?? 'manual' } as const
    }
    if (draft.kind === 'combo') {
        const combo = comboProgress(draft, profiles)
        return { record, combo, completed: combo.completed, percent: combo.percent, category: 'combo' } as const
    }
    const rule = characterProgress(draft, profiles)
    return {
        record,
        rule,
        completed: rule.completed,
        percent: rule.percent,
        category: draft.metric ? 'metric' : 'level',
    } as const
}

export type GoalEntry = ReturnType<typeof goalProgress>

export function goalRequirements(entry: GoalEntry) {
    return (
        entry.rule?.rows ??
        entry.combo?.groups.flatMap((group) => group.rows.map((row) => ({ ...row, id: group.id }))) ??
        []
    )
}

export function progressFieldKey(id: string, metric: ComboGoalItem['metric']) {
    return JSON.stringify([id, metric?.group, metric?.name])
}
