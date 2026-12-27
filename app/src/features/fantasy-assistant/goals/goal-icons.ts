import type { GoalDraft, GoalMetric } from '../../../contracts/goals'
import { metricKey } from '../characters/metrics'
import type { Resource } from './goal-resources'
import armor from './icons/armor.svg'
import attack from './icons/attack.svg'
import combo from './icons/combo.svg'
import companion from './icons/companion.svg'
import craft from './icons/craft.svg'
import crystal from './icons/crystal.svg'
import defense from './icons/defense.svg'
import elixir from './icons/elixir.svg'
import experience from './icons/experience.svg'
import feather from './icons/feather.svg'
import fruit from './icons/fruit.svg'
import herbs from './icons/herbs.svg'
import hunt from './icons/hunt.svg'
import magic from './icons/magic.svg'
import material from './icons/material.svg'
import meditation from './icons/meditation.svg'
import money from './icons/money.svg'
import rank from './icons/rank.svg'
import spentContribution from './icons/spent-contribution.svg'
import target from './icons/target.svg'
import tome from './icons/tome.svg'
import vitality from './icons/vitality.svg'
import ward from './icons/ward.svg'

export const resourceIcons = {
    money,
    experience,
    spentContribution,
    material,
    cultivation: tome,
    petCultivation: companion,
} satisfies Record<Resource, string>

// 按档案中的指标匹配，改目标名或切换界面语言不影响图标。自定义项目使用所属分组的图标。
const groups = {
    attributes: crystal,
    training: tome,
    'pet-training': companion,
    'school-skills': experience,
    'life-skills': herbs,
    'story-skills': tome,
} satisfies Record<GoalMetric['group'], string>

const metrics = new Map([
    ['attributes:乾元丹', elixir],
    ['attributes:潜能果', fruit],
    ['attributes:人物经验', experience],
    ['attributes:升级所需经验', experience],
    ['attributes:帮贡', spentContribution],
    ['attributes:气血', vitality],
    ['training:攻击修炼', attack],
    ['training:防御修炼', defense],
    ['training:法术修炼', magic],
    ['training:抗法修炼', ward],
    ['training:猎术修炼', hunt],
    ['life-skills:冥想', meditation],
    ['life-skills:强身术', vitality],
    ['life-skills:强壮', vitality],
    ['life-skills:健身术', vitality],
    ['life-skills:神速', feather],
    ['life-skills:逃离技巧', feather],
    ['life-skills:追捕技巧', hunt],
    ['life-skills:暗器技巧', attack],
    ['life-skills:打造技巧', craft],
    ['life-skills:巧匠之术', craft],
    ['life-skills:熔炼技巧', craft],
    ['life-skills:裁缝技巧', armor],
    ['life-skills:炼金术', elixir],
    ['life-skills:灵石技巧', crystal],
    ['life-skills:淬灵之术', crystal],
])

export function goalIcon(draft: GoalDraft) {
    if (draft.kind === 'combo') return combo
    if (draft.kind === 'manual') return draft.category === 'money' ? money : draft.category === 'gear' ? armor : target
    if (!draft.metric) return rank
    return metrics.get(metricKey(draft.metric)) ?? groups[draft.metric.group]
}
