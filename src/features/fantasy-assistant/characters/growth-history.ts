import { characterMetricGroups, type CharacterAsset, type CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import { assetSummary, type AssetGroup } from './assets'
import { portraitName } from './game-icons'
import { metricKey } from './metrics'

type Value = string | number | null | undefined
export type GrowthRow = { label: string; before: Value; after: Value; delta?: number }

export function profileStatus(draft: CharacterDraft) {
  return t(draft.archived ? 'fantasy.roster.archivedState' : 'fantasy.roster.active')
}

export function assetText(item: CharacterAsset) {
  const portrait = item.portrait && (portraitName(item.portrait) ?? t('fantasy.assets.unknown'))
  return [item.name, assetSummary(item), portrait, item.details].filter(Boolean).join(' · ')
}

// Assets have no stable IDs. Cancel out identical entries one at a time, including duplicates.
function assetChanges(before: CharacterAsset[], after: CharacterAsset[]) {
  const remaining = after.slice()
  const removed = before.filter(a => {
    const i = remaining.findIndex(b => a.name === b.name && a.slot === b.slot && a.level === b.level
      && a.portrait === b.portrait && a.details === b.details && JSON.stringify(a.skills ?? []) === JSON.stringify(b.skills ?? []))
    if (i === -1) return true
    remaining.splice(i, 1)
    return false
  })
  return [removed, remaining].map(items => items.map(assetText).join('\n'))
}

export function compareProfiles(before: CharacterDraft, after: CharacterDraft) {
  const rows: GrowthRow[] = []
  function add(label: string, a: Value, b: Value) {
    if ((a ?? '') === (b ?? '')) return
    const delta = typeof a === 'number' && typeof b === 'number' ? b - a : undefined
    rows.push({ label, before: a, after: b, delta })
  }
  for (const field of ['name', 'server', 'gameId', 'guild', 'school'] as const) {
    add(t(`fantasy.roster.${field}`), before[field], after[field])
  }
  add(t('fantasy.growth.level'), before.level, after.level)
  add(t('fantasy.roster.status'), profileStatus(before), profileStatus(after))
  const first = new Map(before.metrics.map(row => [metricKey(row), row]))
  const last = new Map(after.metrics.map(row => [metricKey(row), row]))
  for (const key of new Set([...first.keys(), ...last.keys()])) {
    const row = last.get(key) ?? first.get(key)!
    const group = characterMetricGroups.find(g => g.value === row.group)
    add(`${group?.label} · ${row.name}`, first.get(key)?.value, last.get(key)?.value)
  }
  for (const group of ['equipment', 'pets'] satisfies AssetGroup[]) {
    const [a, b] = assetChanges(before[group], after[group])
    add(t(`fantasy.roster.${group}`), a, b)
  }
  return rows
}
