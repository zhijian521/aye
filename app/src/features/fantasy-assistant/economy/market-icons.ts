import { equipmentIcons, petPortraitIcons, petSkillIcons } from '../game-asset-catalog'
import { fixedCatalog, variableCatalog } from '../quick-catalog'

// 只把名录键写入 SQLite。路径由打包的资源清单决定，手动选图不改物品名称。
export interface MarketIcon {
    id: string
    name: string
    image: string
    category: string
    tags: string[]
}

function itemCategory(name: string) {
    if (/^(金刚石|定魂珠|夜明珠|龙鳞|避水珠|五宝盒子)$/.test(name)) return '珍宝 · 五宝'
    if (/^(黑宝石|红玛瑙|太阳石|月亮石|舍利子|光芒石|星辉石)$/.test(name)) return '宝石'
    if (/珍珠|装备|武器|附魔|铁|指南书|精铁|图册|钟灵石/.test(name)) return '装备 · 材料'
    if (/兽诀|兽要诀|内丹|如意丹|元宵|炼妖/.test(name)) return '召唤兽 · 物品'
    if (/修炼果|九转金丹|柳露|玉露|月华露/.test(name)) return '养成'
    return '物品'
}

const compact = (name: string) =>
    name
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s·（）()【】\-_]+/g, '')
const aliases = new Map([
    ['夜明珠', ['夜光珠']],
    ['金币', ['梦幻币']],
    ['持国巡守', ['持国']],
])
const icons: MarketIcon[] = [
    ...[...fixedCatalog, ...variableCatalog].flatMap((item) =>
        item.image && item.id !== 'catalog-200'
            ? [{ id: item.id, name: item.name, image: item.image, category: itemCategory(item.name), tags: [] }]
            : [],
    ),
    ...petPortraitIcons.map(({ id, name, image }) => ({ id, name, image, category: '召唤兽', tags: ['宠物', '宝宝'] })),
    ...equipmentIcons.map(({ id, name, image, group, level, family }) => ({
        id,
        name,
        image,
        category: '装备 · ' + (family === 'weapon' ? '武器' : family === 'gear' ? '防具' : '灵饰'),
        tags: [group, String(level)],
    })),
    ...petSkillIcons.flatMap(({ id, name, image, displayName }) =>
        image ? [{ id: 'skill-' + id, name: displayName, image, category: '召唤兽 · 技能', tags: [name] }] : [],
    ),
]
const byId = new Map(icons.map((icon) => [icon.id, icon]))
const lookup = icons.map((icon) => ({
    icon,
    names: [icon.name, ...(aliases.get(icon.name) ?? [])].map(compact),
    terms: compact([icon.category, ...icon.tags].join(' ')),
}))
const exact = new Map<string, MarketIcon>()
for (const { icon, names } of lookup) {
    for (const name of names) if (!exact.has(name)) exact.set(name, icon)
}

// 只采用无歧义的召唤兽简称，避免「超级」「进阶」等泛称命中任意头像。
const prefixes = new Map<string, MarketIcon | null>()
for (const pet of icons.filter((icon) => icon.category === '召唤兽')) {
    const name = compact(pet.name)
    for (let length = 2; length < name.length; length++) {
        const key = name.slice(0, length)
        prefixes.set(key, prefixes.has(key) ? null : pet)
    }
}
const keywords = [...exact, ...prefixes]
    .filter(([name, icon]) => icon && name.length >= 2)
    .sort(([a], [b]) => b.length - a.length)

export function marketIcon(name: string, id = '') {
    if (id) return byId.get(id)
    const value = compact(name)
    if (!value) return
    const direct = exact.get(value)
    if (direct) return direct
    const text = value.replace(/(?:lv\.?|等级)?\d+(?:级|阶|段|层|星|万)?/g, '')
    const match = keywords.find(([key]) => value.includes(key) || text.includes(key))
    return match?.[1] ?? undefined
}

export function findMarketIcons(query: string) {
    const key = compact(query)
    if (!key) return icons
    const first = marketIcon(key)
    const matches = lookup.filter(
        ({ icon, names, terms }) => icon !== first && (names.some((name) => name.includes(key)) || terms.includes(key)),
    )
    return [...(first ? [first] : []), ...matches.map(({ icon }) => icon)]
}
