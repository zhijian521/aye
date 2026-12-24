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
