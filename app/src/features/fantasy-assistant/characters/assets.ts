import type { CharacterAsset, WarehouseItem } from '../../../contracts/characters'
import { t } from '../../../localization'
import { equipmentSlot, gearSlots, portraitName, slotLabels } from './game-icons'

export type AssetGroup = 'equipment' | 'pets'

export function matchesAsset(asset: CharacterAsset, query: string, server: string, owner?: string) {
    if (!query) return true
    const species = asset.portrait && portraitName(asset.portrait)
    return [asset.name, species, equipmentSlot(asset), asset.details, asset.skills?.join(' '), server, owner].some(
        (field) => field?.toLocaleLowerCase().includes(query),
    )
}

export type EditableAsset = {
    assetId?: string
    sourceIndex?: number
    warehouse?: Pick<WarehouseItem, 'id' | 'revision'>
    name: string
    details: string
    portrait: string
    slot: string
    level: number | '' | null
    skillsInput: string
}

export function editAsset(asset?: CharacterAsset, group: AssetGroup = 'equipment'): EditableAsset {
    const part = asset && group === 'equipment' ? equipmentSlot(asset) : undefined
    const slot = asset?.slot ?? gearSlots.find((s) => s.name === part)?.id ?? ''
    return {
        assetId: asset?.assetId,
        name: asset?.name ?? '',
        details: asset?.details ?? '',
        slot,
        level: asset?.level ?? null,
        skillsInput: asset?.skills?.join('、') ?? '',
        portrait: asset?.portrait ?? '',
    }
}

export function isBlankAsset(row: EditableAsset) {
    return !row.name && !row.details && !row.portrait && !row.skillsInput && (row.level == null || row.level === '')
}

export function sameAsset(row: EditableAsset, other: EditableAsset) {
    return (
        row.warehouse?.id === other.warehouse?.id &&
        row.name === other.name &&
        row.slot === other.slot &&
        row.level === other.level &&
        row.details === other.details &&
        row.portrait === other.portrait &&
        row.skillsInput === other.skillsInput
    )
}

export function skillNames(input: string) {
    return [
        ...new Set(
            input
                .split(/[、，,；;\n]/)
                .map((skill) => skill.trim())
                .filter(Boolean),
        ),
    ]
}

export function cleanAsset({
    assetId,
    warehouse,
    name,
    details,
    slot,
    level,
    skillsInput,
    portrait,
}: EditableAsset): CharacterAsset {
    const skills = skillNames(skillsInput)
    return {
        assetId: assetId ?? warehouse?.id,
        name: name.trim(),
        details: details.trim(),
        slot: slot || undefined,
        level: level === '' ? undefined : (level ?? undefined),
        skills: skills.length ? skills : undefined,
        portrait: portrait || undefined,
    }
}

export function assetSummary(asset: CharacterAsset) {
    return [
        asset.slot && slotLabels[asset.slot],
        asset.level == null ? '' : t('fantasy.roster.levelValue', { level: asset.level }),
        asset.skills?.join('、'),
    ]
        .filter(Boolean)
        .join(' · ')
}
