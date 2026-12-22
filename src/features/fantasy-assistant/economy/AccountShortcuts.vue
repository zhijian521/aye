<script setup lang="ts">
import { computed, useId } from 'vue'
import type { AccountEntry, Currency } from '../../../contracts/economy'
import { t } from '../../../localization'
import { SurfacePanel, vTooltip } from '../../../ui'
import { ArrowDownLeftIcon, ArrowUpRightIcon, PlusIcon } from '../../../ui/icons'
import gear from '../goals/icons/armor.svg'
import pet from '../goals/icons/companion.svg'
import gold from '../goals/icons/money.svg'
import topup from '../goals/icons/experience.svg'
import training from '../goals/icons/tome.svg'
import other from '../goals/icons/crystal.svg'
import card from './icons/daily.svg'
import goods from './icons/goods.svg'
import { accountTotals, formatMoney } from './money'

type Direction = AccountEntry['direction']
type Draft = Pick<AccountEntry, 'category' | 'direction' | 'currency' | 'channel'> & { feeSource: 'coin' | 'item' }
const props = defineProps<{ entries: AccountEntry[]; busy: boolean; unavailable: boolean }>()
const emit = defineEmits<{ record: [draft: Draft] }>()

// 分类是已存流水的业务值，名称和操作文案随界面语言切换。
const shortcuts = [
  { key: 'gear', icon: gear, categories: ['装备交易'], currency: 'cny', channel: '藏宝阁', direction: 'expense' },
  { key: 'pet', icon: pet, categories: ['召唤兽交易'], currency: 'cny', channel: '藏宝阁', direction: 'expense' },
  { key: 'coinTrade', icon: gold, categories: ['游戏币买入', '游戏币卖出'], currency: 'cny', channel: '藏宝阁', direction: 'expense' },
  { key: 'cardTopup', icon: topup, categories: ['点卡充值'], currency: 'cny', channel: '官方充值', direction: 'expense' },
  { key: 'buyCard', icon: card, categories: ['点卡购买'], currency: 'coin', channel: '游戏内', direction: 'expense' },
  { key: 'training', icon: training, categories: ['养成投入'], currency: 'coin', channel: '游戏内', direction: 'expense' },
  { key: 'yield', icon: goods, categories: ['游戏产出'], currency: 'coin', channel: '游戏内', direction: 'income' },
  { key: 'other', icon: other, categories: ['其他收支'], currency: 'cny', channel: '', direction: 'expense' },
] as const
type Shortcut = typeof shortcuts[number]
const categories = new Map<string, Shortcut['key']>()
for (const preset of shortcuts) {
  for (const name of preset.categories) categories.set(name, preset.key)
}
const id = useId()
const flows = ['income', 'expense'] as const
const cards = computed(() => {
  const grouped = new Map<Shortcut['key'], AccountEntry[]>()
  for (const entry of props.entries) {
    const key = categories.get(entry.category) ?? 'other'
    const rows = grouped.get(key) ?? []
    rows.push(entry)
    grouped.set(key, rows)
  }
  return shortcuts.map(preset => {
    const totals = accountTotals(grouped.get(preset.key) ?? [])
    const currencies: Currency[] = []
    for (const unit of ['cny', 'coin'] as const) {
      if (totals[unit].income || totals[unit].expense) currencies.push(unit)
    }
    if (!currencies.length) currencies.push(preset.currency)
    return { preset, totals, currencies }
  })
})
function actionName(preset: Shortcut, flow: Direction) {
  const sell = flow === 'income'
  if (preset.key === 'gear') return sell ? t('fantasy.accounts.sellGear') : t('fantasy.accounts.buyGear')
  if (preset.key === 'pet') return sell ? t('fantasy.accounts.sellPet') : t('fantasy.accounts.buyPet')
  if (preset.key === 'coinTrade') return sell ? t('fantasy.accounts.sellCoins') : t('fantasy.accounts.buyCoins')
  return t('fantasy.accounts.addFlow', {
    category: t(`fantasy.accounts.${preset.key}`), flow: sell ? t('fantasy.accounts.income') : t('fantasy.accounts.expense'),
  })
}
function record(preset: Shortcut, direction: Direction) {
  if (props.busy || props.unavailable) return
  emit('record', {
    category: preset.key === 'coinTrade' && direction === 'income' ? preset.categories[1] : preset.categories[0],
    currency: preset.currency, channel: preset.channel, direction,
    feeSource: preset.key === 'gear' || preset.key === 'pet' ? 'item' : 'coin',
  })
}
</script>

<template>
  <section class="shortcut-grid" :aria-label="t('fantasy.accounts.shortcuts')">
    <SurfacePanel v-for="{ preset, totals, currencies } in cards" :key="preset.key" variant="glass"
      class="shortcut fantasy-panel" role="group" :aria-label="t(`fantasy.accounts.${preset.key}`)">
      <button type="button" class="shortcut-title" aria-haspopup="dialog" :aria-disabled="busy || unavailable"
        @click="record(preset, preset.direction)">
        <img :src="preset.icon" alt="" />
        <span>{{ t(`fantasy.accounts.${preset.key}`) }}</span>
        <PlusIcon aria-hidden="true" class="add" />
      </button>
      <button v-for="flow in flows" :key="flow" type="button" class="flow" :class="flow" aria-haspopup="dialog"
        :aria-label="actionName(preset, flow)" v-tooltip="actionName(preset, flow)" :aria-disabled="busy || unavailable"
        :aria-describedby="`${id}-${preset.key}-${flow}`" @click="record(preset, flow)">
        <component :is="flow === 'income' ? ArrowDownLeftIcon : ArrowUpRightIcon" aria-hidden="true" />
        <span>{{ flow === 'income' ? t('fantasy.accounts.income') : t('fantasy.accounts.expense') }}</span>
        <span :id="`${id}-${preset.key}-${flow}`" class="amount">
          <template v-if="unavailable">—</template>
          <template v-else>
            <span v-for="unit in currencies" :key="unit" :class="{ zero: !totals[unit][flow] }">{{ formatMoney(totals[unit][flow], unit) }}</span>
          </template>
        </span>
      </button>
    </SurfacePanel>
  </section>
</template>

<style scoped>
.shortcut-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.shortcut { --zj-panel-padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; }
button {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 4px;
  border: 0;
  border-radius: 7px;
  color: inherit;
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
button:hover { background: var(--zj-row-hover); }
button:focus-visible { outline: 2px solid var(--zj-focus); outline-offset: 1px; }
button[aria-disabled='true'] { cursor: default; }
.shortcut-title::after { content: ''; position: absolute; inset: 0; border-radius: var(--zj-panel-radius); }
.shortcut-title { font-size: var(--zj-text-body); margin-block-end: 4px; }
img { width: 30px; height: 30px; object-fit: contain; }
svg { flex: none; width: 14px; height: 14px; }
.add { color: var(--zj-ui-muted); margin-inline-start: auto; width: 16px; height: 16px; }
.flow { position: relative; flex: 1; gap: 4px; min-height: 25px; font-size: var(--zj-text-caption); color: var(--zj-ui-muted); }
.flow > span:first-of-type { white-space: nowrap; }
.amount { display: flex; flex-wrap: wrap; justify-content: end; gap: 2px 8px; margin-inline-start: auto; color: var(--zj-ink); font-size: var(--zj-text-control); overflow-wrap: anywhere; text-align: end; }
.income .amount, .income svg { color: var(--zj-status-success-ink); }
.expense svg { color: var(--zj-status-danger-ink); }
.zero { color: var(--zj-ui-muted); }
@container economy (max-width: 700px) {
  .shortcut-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-height: 720px) {
  .shortcut-grid { gap: 8px; }
  .shortcut { --zj-panel-padding: 6px 9px; gap: 0; }
  .shortcut-title { margin-block-end: 2px; }
  img { width: 24px; height: 24px; }
  .flow { min-height: 22px; }
}
</style>
