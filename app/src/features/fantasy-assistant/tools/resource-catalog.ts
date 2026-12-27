import {
    equipmentIcons,
    lifeSkillIcons,
    petPortraitIcons,
    petSkillIcons,
    schoolSkillIcons,
    storySkillIcons,
} from '../game-asset-catalog'
import textResources from './resources.json'

export const categoryNames = {
    gear: '装备',
    weapon: '武器',
    lingshi: '灵饰',
    petSkill: '召唤兽技能',
    pet: '召唤兽',
    school: '门派',
    schoolSkill: '师门技能',
    lifeSkill: '辅助技能',
    storySkill: '剧情技能',
} as const

export type ResourceCategory = keyof typeof categoryNames

export interface GameResource {
    id: string
    category: ResourceCategory
    name: string
    group: string
    aliases?: readonly string[]
    level?: number
    levelMax?: number
    image?: string
}

const equipmentGroups: Record<string, string> = {
    toukui: '头盔',
    fachai: '发钗',
    kaijia: '铠甲',
    nvyi: '女衣',
    xiezi: '鞋子',
    xianglian: '项链',
    yaodai: '腰带',
    jiezhi: '戒指',
    ershi: '耳饰',
    peishi: '配饰',
    shouzhuo: '手镯',
}

const textCategories: Record<string, ResourceCategory> = {
    召唤兽: 'pet',
    门派: 'school',
    师门技能: 'schoolSkill',
    辅助技能: 'lifeSkill',
    剧情技能: 'storySkill',
}

const imagesByName: Partial<Record<ResourceCategory, ReadonlyMap<string, string>>> = {
    pet: new Map(petPortraitIcons.map(({ name, image }) => [name, image])),
    schoolSkill: schoolSkillIcons,
    lifeSkill: lifeSkillIcons,
    storySkill: storySkillIcons,
}

export const resourceCatalog: readonly GameResource[] = [
    ...equipmentIcons.map(({ id, family, group, name, level, level_hi, image }) => ({
        id,
        category: family,
        name,
        group: equipmentGroups[group] ?? group,
        level,
        levelMax: level_hi,
        image,
    })),
    ...petSkillIcons.map(({ id, name, displayName, subgroup, image }) => ({
        id: `pet-skill-${id}`,
        category: 'petSkill' as const,
        name: displayName,
        group: subgroup,
        aliases: name === displayName ? undefined : [name],
        image,
    })),
    ...textResources.flatMap(([kind, name, detail]) => {
        const category = textCategories[kind]
        if (!category) return []
        const group = name === detail ? '' : detail
        return [{ id: `${category}-${group}-${name}`, category, name, group, image: imagesByName[category]?.get(name) }]
    }),
]

export const normalizeResourceSearch = (value: string) => value.normalize('NFKC').toLowerCase().trim()

const searchableText = new Map(
    resourceCatalog.map((item) => [
        item.id,
        normalizeResourceSearch(
            [
                item.id,
                item.name,
                categoryNames[item.category],
                item.group,
                item.level === undefined ? '' : `${item.level} 级`,
                ...(item.aliases ?? []),
            ].join(' '),
        ),
    ]),
)

function includesLevel(item: GameResource, level: number) {
    return item.level !== undefined && level >= item.level && level <= (item.levelMax ?? item.level)
}

export function matchesResource(item: GameResource, search: string, group: string, level: string) {
    const searchLevel = /^(\d+)\s*级$/.exec(search)
    return (
        (!group || item.group === group) &&
        (!level || includesLevel(item, Number(level))) &&
        (!search ||
            (searchLevel
                ? includesLevel(item, Number(searchLevel[1]))
                : searchableText.get(item.id)?.includes(search) === true))
    )
}
