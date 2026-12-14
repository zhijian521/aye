import type { CharacterAsset, CharacterMetric } from '../../../contracts/characters'
import characterRules from './icon-catalog/character-rules.json' with { type: 'json' }
import { equipmentIcons, gameIconUrl as urls, lifeSkillIcons, petPortraitIcons, petSkillIcons, schoolSkillIcons, storySkillIcons } from '../game-asset-catalog'

export const slotLabels: Record<string, string> = {
  weapon: '武器', helmet: '头', armor: '衣服', necklace: '项链', belt: '腰带', shoes: '鞋子',
  ring: '戒指', earring: '耳饰', bracelet: '手镯', pendant: '配饰', 'jade-yin': '玉魄·阴', 'jade-yang': '玉魄·阳',
}
export const gearSlots = characterRules.gear.slots.map(({ name, ...slot }) => ({
  ...slot, name, id: Object.entries(slotLabels).find(([, label]) => label === name)?.[0] ?? name,
})).sort((a, b) => a.row - b.row || a.col - b.col)

const compact = (value: string) => value.normalize('NFKC').replace(/\s/g, '')
const portraits = new Map(petPortraitIcons.flatMap(entry =>
  [entry.id, ...(entry.aliases ?? [])].map(key => [key, entry] as const)))
export const portraitName = (id: string) => portraits.get(id)?.name
export const portraitOptions = petPortraitIcons.map(({ id, name }) => ({ value: id, label: name }))
const petSkillImages = new Map(petSkillIcons.flatMap(({ name, displayName, image }) =>
  image ? [[name, image], [displayName, image]] as const : []))

export function metricIcon(row: Pick<CharacterMetric, 'group' | 'name'>) {
  if (row.group === 'school-skills') return schoolSkillIcons.get(row.name)
  if (row.group === 'life-skills') return lifeSkillIcons.get(row.name)
  if (row.group === 'story-skills') return storySkillIcons.get(row.name)
}

export const petIcon = (pet: Pick<CharacterAsset, 'portrait'>) => pet.portrait ? portraits.get(pet.portrait)?.image : undefined
export const petSkillIcon = (name: string) => petSkillImages.get(name)
export function equipmentSlot(asset: CharacterAsset) {
  if (asset.slot && slotLabels[asset.slot]) return slotLabels[asset.slot]
  // 上次验收导入的玉魄部位在详情里，读取它不改写档案。
  const name = /^部位：(.+)$/m.exec(asset.details)?.[1] ?? asset.name
  if (Object.values(slotLabels).includes(name)) return name
}

const gearCandidates = new Map(gearSlots.map(slot => [slot.id, equipmentIcons.filter(entry => slot.id === 'weapon'
  ? entry.family === 'weapon' : slot.groups.some(group => group.id === entry.group))]))

export const gearOptions = (slot: string) => gearCandidates.get(slot) ?? []

// 沿用旧版装备识图：先匹配名称和部位，再按类型、性别取 60 级示意图。
export function equipmentIcon(slot: typeof gearSlots[number], asset?: Pick<CharacterAsset, 'name' | 'details'>) {
  const candidates = gearOptions(slot.id)
  if (!asset || !candidates.length) return urls(slot.icon)
  const kind = compact(/^类别：(.+)$/m.exec(asset.details)?.[1] ?? '')
  const female = /女|发钗|发冠/.test(`${kind}${asset.details}`)
  const group = slot.id === 'weapon'
    ? [...new Set(candidates.map(entry => entry.group))].sort((a, b) => b.length - a.length).find(group => kind.includes(compact(group)))
    : slot.groups[female && (slot.id === 'helmet' || slot.id === 'armor') ? 1 : 0]?.id
  const exact = candidates.filter(entry => compact(entry.name) === compact(asset.name))
  const match = (exact.length === 1 ? exact[0] : exact.find(entry => entry.group === group))
    ?? candidates.find(entry => entry.level === 60 && entry.group === group)
  return match?.image ?? urls(slot.icon)
}
