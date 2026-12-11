import type { CharacterAsset, CharacterMetric } from '../../../contracts/characters'
import characterRules from './icon-catalog/character-rules.json'
import gear from './icon-catalog/gear-icons.json'
import accessories from './icon-catalog/lingshi-icons.json'
import weapons from './icon-catalog/weapon-icons.json'
import school from './icon-catalog/school-icons.json'
import skills from './icon-catalog/skills.json'
import petPortraits from './icon-catalog/pet-portraits.json'
import petSkills from './icon-catalog/pet-skills.json'

export const slotLabels: Record<string, string> = {
  weapon: '武器', helmet: '头', armor: '衣服', necklace: '项链', belt: '腰带', shoes: '鞋子',
  ring: '戒指', earring: '耳饰', bracelet: '手镯', pendant: '配饰', 'jade-yin': '玉魄·阴', 'jade-yang': '玉魄·阳',
}
export const gearSlots = characterRules.gear.slots.map(({ name, ...slot }) => ({
  ...slot, name, id: Object.entries(slotLabels).find(([, label]) => label === name)?.[0] ?? name,
})).sort((a, b) => a.row - b.row || a.col - b.col)

const urls = (file: string) => `${import.meta.env.BASE_URL}game/icons/${file}`
const compact = (value: string) => value.normalize('NFKC').replace(/\s/g, '')
const schoolIcons = new Map(school.groups.skill.map(({ name, id }) => [name, urls(`school/${id}.webp`)]))
const lifeIcons = indexedIcons('skill', skills.life)
const storyIcons = indexedIcons('story', skills.story)
const petIcons = new Map(petPortraits.icons.flatMap(({ id, aliases, img }) =>
  [id, ...(aliases ?? [])].map(key => [key, urls(`pet-portrait/${img}`)])))
export const portraitOptions = petPortraits.icons.map(({ id, name }) => ({ value: id, label: name }))
const petSkillIcons = new Map(petSkills.icons.flatMap(({ name, displayName, categoryId, img, iconDir }) => {
  const icon = urls(`${iconDir ?? `pet-${categoryId}`}/${img}`)
  return [[name, icon], [displayName, icon]]
}))

function indexedIcons(prefix: 'skill' | 'story', names: string[]) {
  return new Map(names.map((name, index) => [name, urls(`${prefix}/${prefix}-${String(index + 1).padStart(2, '0')}.webp`)]))
}

export function metricIcon(row: CharacterMetric) {
  if (row.group === 'school-skills') return schoolIcons.get(row.name)
  if (row.group === 'life-skills') return lifeIcons.get(row.name)
  if (row.group === 'story-skills') return storyIcons.get(row.name)
}

export const petIcon = (pet: CharacterAsset) => pet.portrait ? petIcons.get(pet.portrait) : undefined
export const petSkillIcon = (name: string) => petSkillIcons.get(name)
export function equipmentSlot(asset: CharacterAsset) {
  if (asset.slot && slotLabels[asset.slot]) return slotLabels[asset.slot]
  // 上次验收导入的玉魄部位在详情里，读取它不改写档案。
  const name = /^部位：(.+)$/m.exec(asset.details)?.[1] ?? asset.name
  if (Object.values(slotLabels).includes(name)) return name
}

type EquipmentEntry = { group: string; name: string; img: string; level: number; family: string }
const equipment = [
  ...equipmentEntries('gear', gear.groups), ...equipmentEntries('weapon', weapons.groups),
  ...equipmentEntries('lingshi', accessories.groups),
]
const gearCandidates = new Map(gearSlots.map(slot => [slot.id, equipment.filter(entry => slot.id === 'weapon'
  ? entry.family === 'weapon' : slot.groups.some(group => group.id === entry.group))]))

function equipmentEntries(family: string, groups: Record<string, Omit<EquipmentEntry, 'family' | 'group'>[]>) {
  return Object.entries(groups).flatMap(([group, entries]) => entries.map(entry => ({ ...entry, group, family })))
}

// 沿用旧版装备识图：先匹配名称和部位，再按类型、性别取 60 级示意图。
export function equipmentIcon(slot: typeof gearSlots[number], asset?: CharacterAsset) {
  const candidates = gearCandidates.get(slot.id) ?? []
  if (!asset || !candidates.length) return urls(slot.icon)
  const kind = compact(/^类别：(.+)$/m.exec(asset.details)?.[1] ?? '')
  const female = /女|发钗|发冠/.test(`${kind}${asset.details}`)
  const group = slot.id === 'weapon'
    ? [...new Set(candidates.map(entry => entry.group))].sort((a, b) => b.length - a.length).find(group => kind.includes(compact(group)))
    : slot.groups[female && (slot.id === 'helmet' || slot.id === 'armor') ? 1 : 0]?.id
  const exact = candidates.filter(entry => compact(entry.name) === compact(asset.name))
  const match = (exact.length === 1 ? exact[0] : exact.find(entry => entry.group === group))
    ?? candidates.find(entry => entry.level === 60 && entry.group === group)
  return urls(match ? `${match.family}/${match.img}` : slot.icon)
}
