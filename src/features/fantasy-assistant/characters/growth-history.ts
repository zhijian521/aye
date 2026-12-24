import type { CharacterAsset, CharacterDraft } from '../../../contracts/characters'
import { t } from '../../../localization'
import type { AssetGroup } from './assets'
import { equipmentSlot } from './game-icons'
import { metricKey, type MetricKey } from './metrics'

type Value = string | number | null | undefined
type GrowthRow = { label: string; before: Value; after: Value; delta?: number; metric?: MetricKey }
type AssetChange = { group: AssetGroup; label: string; before: CharacterAsset[]; after: CharacterAsset[] }

// Assets have no stable IDs. Cancel out identical entries one at a time, including duplicates.
function assetChanges(before: CharacterAsset[], after: CharacterAsset[]) {
    const remaining = after.slice()
    const removed = before.filter((a) => {
        const i = remaining.findIndex(
            (b) =>
                a.name === b.name &&
                a.slot === b.slot &&
                a.level === b.level &&
                a.portrait === b.portrait &&
                a.details === b.details &&
                JSON.stringify(a.skills ?? []) === JSON.stringify(b.skills ?? []),
        )
        if (i === -1) return true
        remaining.splice(i, 1)
        return false
    })
    return [removed, remaining]
}

export function compareProfiles(before: CharacterDraft, after: CharacterDraft) {
    const rows: GrowthRow[] = []
    function add(label: string, a: Value, b: Value, metric?: MetricKey) {
        if ((a ?? '') === (b ?? '')) return
        const delta = typeof a === 'number' && typeof b === 'number' ? b - a : undefined
        rows.push({ label, before: a, after: b, delta, metric })
    }
    for (const field of ['name', 'server', 'gameId', 'guild', 'school'] as const) {
        add(t(`fantasy.roster.${field}`), before[field], after[field])
    }
    add(t('fantasy.growth.level'), before.level, after.level)
    const first = new Map(before.metrics.map((row) => [metricKey(row), row]))
    const last = new Map(after.metrics.map((row) => [metricKey(row), row]))
    for (const key of new Set([...first.keys(), ...last.keys()])) {
        const row = last.get(key) ?? first.get(key)!
        add(row.name, first.get(key)?.value, last.get(key)?.value, row)
    }
    const assets: AssetChange[] = []
    // 同一格的更换并排展示。保留旧版重复或无部位的条目，不用名称猜测召唤兽身份。
    const [removed, added] = assetChanges(before.equipment, after.equipment)
    for (const slot of new Set([...removed, ...added].map(equipmentSlot))) {
        assets.push({
            group: 'equipment',
            label: slot || t('fantasy.roster.equipment'),
            before: removed.filter((item) => equipmentSlot(item) === slot),
            after: added.filter((item) => equipmentSlot(item) === slot),
        })
    }
    const [oldPets, newPets] = assetChanges(before.pets, after.pets)
    if (oldPets.length || newPets.length) {
        assets.push({ group: 'pets', label: t('fantasy.roster.pets'), before: oldPets, after: newPets })
    }
    return { rows, assets }
}
