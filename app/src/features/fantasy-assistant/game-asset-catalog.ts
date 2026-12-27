import gear from './characters/icon-catalog/gear-icons.json'
import accessories from './characters/icon-catalog/lingshi-icons.json'
import weapons from './characters/icon-catalog/weapon-icons.json'
import petSkills from './characters/icon-catalog/pet-skills.json'
import petPortraits from './characters/icon-catalog/pet-portraits.json'
import schoolIcons from './characters/icon-catalog/school-icons.json'
import schoolCatalog from './characters/icon-catalog/schools.json' with { type: 'json' }
import skills from './characters/icon-catalog/skills.json' with { type: 'json' }

export const gameIconUrl = (file: string) => `${import.meta.env.BASE_URL}game/icons/${file}`

interface EquipmentIcon {
    id: string
    img: string
    name: string
    level: number
    level_hi?: number
}

function equipmentEntries(family: 'gear' | 'weapon' | 'lingshi', groups: Record<string, EquipmentIcon[]>) {
    return Object.entries(groups).flatMap(([group, entries]) =>
        entries.map((entry) => ({
            ...entry,
            family,
            group,
            image: gameIconUrl(`${family}/${entry.img}`),
        })),
    )
}

export const equipmentIcons = [
    ...equipmentEntries('gear', gear.groups),
    ...equipmentEntries('weapon', weapons.groups),
    ...equipmentEntries('lingshi', accessories.groups),
]

const skillFolders = new Map(petSkills.categories.map(({ id, iconDir }) => [id, iconDir]))

export const petSkillIcons = [
    ...petSkills.icons.map(({ img, ...skill }) => ({
        ...skill,
        image: gameIconUrl(`${skillFolders.get(skill.categoryId) ?? `pet-${skill.categoryId}`}/${img}`),
    })),
    ...petSkills.missing.map((skill) => ({ ...skill, image: undefined })),
]

export const petPortraitIcons = petPortraits.icons.map(({ id, name, aliases, img }) => ({
    id,
    name,
    aliases,
    image: gameIconUrl(`pet-portrait/${img}`),
}))

export const schoolEmblems = new Map(
    schoolCatalog.schools.map(({ name, id }) => [name, gameIconUrl(`school/school-${id}.png`)]),
)
export const schoolSkillIcons = new Map(
    schoolIcons.groups.skill.map(({ name, id }) => [name, gameIconUrl(`school/${id}.webp`)]),
)

function indexedIcons(prefix: 'skill' | 'story', names: string[]) {
    return new Map(
        names.map((name, index) => [
            name,
            gameIconUrl(`${prefix}/${prefix}-${String(index + 1).padStart(2, '0')}.webp`),
        ]),
    )
}

export const lifeSkillIcons = indexedIcons('skill', skills.life)
export const storySkillIcons = indexedIcons('story', skills.story)
