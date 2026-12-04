import type { CharacterProfile } from '../../../contracts/characters'
import type { GoalDraft } from '../../../contracts/goals'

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

type CharacterGoal = Extract<GoalDraft, { kind: 'character' }>

export function characterProgress(draft: CharacterGoal, characters: readonly CharacterProfile[]) {
  const metric = draft.metric
  const rows = draft.memberIds.map((id) => {
    const profile = characters.find((character) => character.draft.id === id)?.draft
    const name = profile?.name ?? '不可用角色'
    if (!profile || profile.archived) return { id, name, state: 'inactive' as const, value: null }
    const value = metric
      ? profile.metrics.find(({ group, name }) => group === metric.group && name === metric.name)?.value ?? null
      : profile.level
    return { id, name, state: value === null ? 'unknown' as const : value >= draft.target ? 'met' as const : 'pending' as const, value }
  })
  const applicable = rows.filter(({ state }) => state !== 'inactive').length
  const met = rows.filter(({ state }) => state === 'met').length
  return { rows, applicable, met, completed: applicable > 0 && met === applicable }
}
