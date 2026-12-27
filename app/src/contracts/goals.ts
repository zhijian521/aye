import type { CharacterMetric, CharacterProfile } from './characters'

interface GoalBase {
    id: string
    name: string
    memberIds: string[]
}

export interface GoalMetric {
    group: CharacterMetric['group']
    name: string
}

export interface ComboGoalItem {
    characterId: string
    target: number
    metric: GoalMetric | null
}

export type GoalDraft = GoalBase &
    (
        | { kind: 'manual'; category?: 'money' | 'gear'; unit: string; targetHundredths: number }
        | { kind: 'character'; target: number; metric: GoalMetric | null }
        | { kind: 'combo'; items: ComboGoalItem[] }
    )

export interface GoalAdjustment {
    id: string
    deltaHundredths: number
    note: string
    occurredOn: string
}

export interface GoalRecord {
    draft: GoalDraft
    progressHundredths: number
    adjustments: GoalAdjustment[]
}

export interface GoalGrowthUpdate {
    characterId: string
    expectedRevision: number
    changes: { metric: GoalMetric | null; value: number }[]
}

export interface GoalStore {
    readonly spaceId?: string
    updateProgress(goalId: string, updates: GoalGrowthUpdate[]): Promise<CharacterProfile[]>
    list(): Promise<GoalRecord[]>
    create(draft: GoalDraft): Promise<GoalRecord>
    edit(draft: GoalDraft, previous: GoalDraft): Promise<GoalRecord>
    adjust(goalId: string, adjustment: GoalAdjustment): Promise<GoalRecord>
    removeAdjustment(goalId: string, adjustmentId: string): Promise<GoalRecord>
    remove(id: string): Promise<void>
}
