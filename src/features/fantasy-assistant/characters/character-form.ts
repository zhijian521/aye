import type { CharacterDraft, WarehouseTransfers } from '../../../contracts/characters'
import { t } from '../../../localization'
import { cleanAsset, editAsset, isBlankAsset, sameAsset, type EditableAsset } from './assets'
import { equippedGear } from './game-icons'
import { metricKey, metricLimit, metricPanes, type MetricInput, type MetricKey } from './metrics'

type EditableDraft = Omit<CharacterDraft, 'level' | 'metrics' | 'equipment' | 'pets'> & {
    level: number | null | ''
    guild: string
    gameId: string
    metrics: MetricInput[]
    equipment: EditableAsset[]
    pets: EditableAsset[]
}

export function createForm(draft?: CharacterDraft): EditableDraft {
    if (!draft)
        return {
            id: crypto.randomUUID(),
            name: '',
            server: '',
            school: '',
            guild: '',
            gameId: '',
            level: null,
            metrics: [],
            equipment: [],
            pets: [],
        }
    return {
        ...draft,
        gameId: draft.gameId ?? '',
        guild: draft.guild ?? '',
        metrics: draft.metrics.map((row) => ({ ...row })),
        equipment: equippedGear(draft.equipment).map((item) => ({
            ...editAsset(item),
            sourceIndex: draft.equipment.indexOf(item),
        })),
        pets: draft.pets.map((item, sourceIndex) => ({ ...editAsset(item, 'pets'), sourceIndex })),
    }
}

type FormResult =
    | { draft: CharacterDraft; transfers?: WarehouseTransfers }
    | {
          error: string
          pane?: string
          metric?: MetricKey
          field?: 'gameId' | 'name' | 'level'
          assetIndex?: number
      }

export function validateForm(form: EditableDraft, original?: CharacterDraft): FormResult {
    if (!form.name.trim()) return { error: t('fantasy.roster.required'), pane: 'attrs', field: 'name' }
    const rawId = form.gameId.trim()
    const gameId = rawId.replace(/^0+/, '')
    if (rawId && !/^[1-9][0-9]{0,19}$/.test(gameId)) {
        return { error: t('fantasy.roster.invalidId'), pane: 'attrs', field: 'gameId' }
    }
    const level = form.level === '' ? null : form.level
    if (level !== null && (!Number.isInteger(level) || level < 1 || level > 200)) {
        return { error: t('fantasy.roster.invalidLevel'), pane: 'attrs', field: 'level' }
    }
    // 辅助技能行保留空输入，便于连续编辑。保存时清空表示移除，显式的 0 仍保留。
    const metrics = form.metrics.filter((row) => row.value !== '' || row.custom || metricPanes[row.group] !== 'assist')
    if (metrics.length > 150) return { error: t('fantasy.metrics.limit') }
    const seen = new Set<string>()
    for (const metric of metrics) {
        const key = metricKey(metric)
        const focus = { pane: metricPanes[metric.group], metric }
        if (!metric.name.trim()) return { error: t('fantasy.roster.required'), ...focus }
        if (seen.has(key)) return { error: t('fantasy.roster.duplicateMetric'), ...focus }
        seen.add(key)
        const limit = metricLimit(metric)
        const value = Number(metric.value)
        const changedAboveLimit =
            value > limit && !original?.metrics.some((old) => metricKey(old) === key && old.value === value)
        if (!/^\d{1,9}$/.test(String(metric.value)) || changedAboveLimit) {
            return { error: t('fantasy.metrics.invalid', { name: metric.name, limit }), ...focus }
        }
    }
    const assets: Pick<CharacterDraft, 'equipment' | 'pets'> = { equipment: [], pets: [] }
    const moves: WarehouseTransfers = { take: [], put: [] }
    for (const pane of ['equipment', 'pets'] as const) {
        const retained = new Set<number>()
        for (const [assetIndex, row] of form[pane].entries()) {
            if (pane === 'equipment' && isBlankAsset(row)) continue
            const item = cleanAsset(row)
            const focus = { pane, assetIndex }
            if (!item.name) return { error: t('fantasy.roster.required'), ...focus }
            if (Array.from(item.details).length > 1000) return { error: t('fantasy.assets.detailsLimit'), ...focus }
            if (item.level != null && (!Number.isInteger(item.level) || item.level < 0 || item.level > 200)) {
                return { error: t('fantasy.roster.assetLevel'), ...focus }
            }
            if (item.skills && (item.skills.length > 40 || item.skills.some((skill) => [...skill].length > 60))) {
                return { error: t('fantasy.roster.skillLimit'), ...focus }
            }
            if (row.sourceIndex !== undefined) retained.add(row.sourceIndex)
            if (row.warehouse)
                moves.take.push({ ...row.warehouse, target: { group: pane, index: assets[pane].length } })
            assets[pane].push(item)
        }
        // 只退回当前格子的原件。旧档案中未占格的条目不参与仓库移交。
        if (original) {
            const worn = pane === 'equipment' ? equippedGear(original.equipment) : original.pets
            for (const asset of worn) {
                const index = original[pane].indexOf(asset)
                if (!retained.has(index) && (pane === 'pets' || asset.slot)) moves.put.push({ group: pane, index })
            }
        }
    }
    // 比较尚未 trim 的草稿，避免旧详情末尾的空行触发装备清理。
    if (original) {
        const previous = equippedGear(original.equipment)
        const current = form.equipment.filter((row) => !isBlankAsset(row))
        if (
            current.length === previous.length &&
            current.every(
                (row, i) =>
                    row.sourceIndex === original.equipment.indexOf(previous[i]) &&
                    sameAsset(row, editAsset(previous[i])),
            )
        ) {
            assets.equipment = original.equipment
        }
    }
    return {
        transfers: moves.take.length || moves.put.length ? moves : undefined,
        draft: {
            ...form,
            ...assets,
            level,
            gameId: gameId || undefined,
            guild: form.guild.trim() || undefined,
            name: form.name.trim(),
            server: form.server.trim(),
            school: form.school.trim(),
            metrics: metrics.map(({ group, name, value }) => ({ group, name: name.trim(), value: Number(value) })),
        },
    }
}
