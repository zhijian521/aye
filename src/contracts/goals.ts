import type { CharacterMetric } from './characters'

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

export type GoalDraft = GoalBase & (
  | { kind: 'manual'; unit: string; targetHundredths: number }
  | { kind: 'character'; target: number; metric: GoalMetric | null }
  | { kind: 'combo'; items: ComboGoalItem[] }
)

export interface GoalAdjustment {
  id: string
  deltaHundredths: number
  note: string
}

export interface GoalRecord {
  draft: GoalDraft
  progressHundredths: number
  adjustments: GoalAdjustment[]
}

export interface GoalStore {
  list(): Promise<GoalRecord[]>
  create(draft: GoalDraft): Promise<GoalRecord>
  adjust(goalId: string, adjustment: GoalAdjustment): Promise<GoalRecord>
  removeAdjustment(goalId: string, adjustmentId: string): Promise<GoalRecord>
  remove(id: string): Promise<void>
}
