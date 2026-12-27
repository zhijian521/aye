import type { AccountEntry } from '../../../contracts/economy'
import gear from '../goals/icons/armor.svg'
import pet from '../goals/icons/companion.svg'
import gold from '../goals/icons/money.svg'
import topup from '../goals/icons/experience.svg'
import training from '../goals/icons/tome.svg'
import other from '../goals/icons/crystal.svg'
import card from './icons/daily.svg'
import goods from './icons/goods.svg'

// 分类是已存流水的业务值，名称和操作文案随界面语言切换。
export const shortcuts = [
    { key: 'gear', icon: gear, categories: ['装备交易'], currency: 'cny', channel: '藏宝阁', direction: 'expense' },
    { key: 'pet', icon: pet, categories: ['召唤兽交易'], currency: 'cny', channel: '藏宝阁', direction: 'expense' },
    {
        key: 'coinTrade',
        icon: gold,
        categories: ['游戏币买入', '游戏币卖出'],
        currency: 'cny',
        channel: '藏宝阁',
        direction: 'expense',
    },
    {
        key: 'cardTopup',
        icon: topup,
        categories: ['点卡充值'],
        currency: 'cny',
        channel: '官方充值',
        direction: 'expense',
    },
    { key: 'buyCard', icon: card, categories: ['点卡购买'], currency: 'coin', channel: '游戏内', direction: 'expense' },
    {
        key: 'training',
        icon: training,
        categories: ['养成投入'],
        currency: 'coin',
        channel: '游戏内',
        direction: 'expense',
    },
    { key: 'yield', icon: goods, categories: ['游戏产出'], currency: 'coin', channel: '游戏内', direction: 'income' },
    { key: 'other', icon: other, categories: ['其他收支'], currency: 'cny', channel: '', direction: 'expense' },
] as const
export type Shortcut = (typeof shortcuts)[number]
const fallback = shortcuts.find((item) => item.key === 'other')!
const categories = new Map<string, Shortcut>()
for (const preset of shortcuts) {
    for (const name of preset.categories) categories.set(name, preset)
}

export function accountCategory(name: string) {
    return categories.get(name) ?? fallback
}

type Direction = AccountEntry['direction']
export type ShortcutDraft = Pick<AccountEntry, 'category' | 'direction' | 'currency' | 'channel'> & {
    feeSource: 'coin' | 'item'
    name: string
}

function action(key: Shortcut['key'], direction: Direction) {
    const sell = direction === 'income'
    if (key === 'gear') return sell ? 'sellGear' : 'buyGear'
    if (key === 'pet') return sell ? 'sellPet' : 'buyPet'
    if (key === 'coinTrade') return sell ? 'sellCoins' : 'buyCoins'
    return key
}

export const quickActions = shortcuts.flatMap((preset) => {
    const { key, icon, channel, currency } = preset
    const directions: Direction[] =
        key === 'gear' || key === 'pet' || key === 'coinTrade' ? ['expense', 'income'] : [preset.direction]
    return directions.map((direction) => {
        const category = key === 'coinTrade' && direction === 'income' ? preset.categories[1] : preset.categories[0]
        const draft: ShortcutDraft = {
            category,
            name: key === 'gear' || key === 'pet' || key === 'other' ? '' : category,
            direction,
            channel,
            currency,
            feeSource: key === 'gear' || key === 'pet' ? 'item' : 'coin',
        }
        return { key: action(key, direction), icon, draft } as const
    })
})

// 同一分类下的买入、卖出各记一次。单向预设以外的流水并入其他收支。
export function shortcutKey(row: AccountEntry) {
    const preset = accountCategory(row.category)
    if (preset.key === 'gear' || preset.key === 'pet' || preset.key === 'coinTrade')
        return action(preset.key, row.direction)
    return row.direction === preset.direction ? preset.key : 'other'
}
