import type { CharacterAsset } from '../../../contracts/characters'
import { t } from '../../../localization'
import { equipmentSlot, gearSlots, slotLabels } from './game-icons'

export type AssetGroup = 'equipment' | 'pets'
export type EditableAsset = {
  name: string
  details: string
  portrait: string
  slot: string
  level: number | '' | null
  skillsInput: string
}

export function editAsset(asset?: CharacterAsset, group: AssetGroup = 'equipment'): EditableAsset {
  const part = asset && group === 'equipment' ? equipmentSlot(asset) : undefined
  const slot = asset?.slot ?? gearSlots.find(s => s.name === part)?.id ?? ''
  return { name: asset?.name ?? '', details: asset?.details ?? '', slot,
    level: asset?.level ?? null, skillsInput: asset?.skills?.join('、') ?? '', portrait: asset?.portrait ?? '' }
}

export function skillNames(input: string) {
  return [...new Set(input.split(/[、，,；;\n]/).map(skill => skill.trim()).filter(Boolean))]
}

export function cleanAsset({ name, details, slot, level, skillsInput, portrait }: EditableAsset): CharacterAsset {
  const skills = skillNames(skillsInput)
  return { name: name.trim(), details: details.trim(), slot: slot || undefined,
    level: level === '' ? undefined : level ?? undefined, skills: skills.length ? skills : undefined, portrait: portrait || undefined }
}

export function assetSummary(asset: CharacterAsset) {
  return [asset.slot && slotLabels[asset.slot], asset.level == null ? '' : t('fantasy.roster.levelValue', { level: asset.level }),
    asset.skills?.join('、')].filter(Boolean).join(' · ')
}
