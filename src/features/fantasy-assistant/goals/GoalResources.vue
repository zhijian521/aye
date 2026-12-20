<script setup lang="ts">
import { t } from '../../../localization'
import { Button } from '../../../ui'
import { ChartLineIcon } from '../../../ui/icons'
import money from './icons/money.svg'
import experience from './icons/experience.svg'
import spentContribution from './icons/spent-contribution.svg'
import material from './icons/material.svg'
import { resourceAmount, resourceKeys, resourceNumber, summaryKeys, type Estimate } from './goal-resources'

defineProps<{ estimate: Estimate; compact?: boolean; before?: Estimate; inline?: boolean }>()
const emit = defineEmits<{ details: [] }>()
const icons = { money, experience, spentContribution, material }
</script>

<template>
  <div class="resources" :class="{ compact, inline }">
    <component :is="compact ? Button : 'div'"
      v-for="key in (compact ? summaryKeys : resourceKeys.filter(key => estimate.totals[key] || before?.totals[key]))" :key="key"
      class="resource" v-bind="compact ? { variant: 'ghost', 'aria-haspopup': 'dialog', onClick: () => emit('details') } : {}">
      <ChartLineIcon v-if="key === 'cultivation' || key === 'petCultivation'" class="resource-icon zj-icon" aria-hidden="true" />
      <img v-else class="resource-icon" :src="icons[key]" alt="" />
      <span>{{ t(`fantasy.goals.resource.${key}`) }}</span>
      <span class="amount" :class="{ money: key === 'money' }">
        <span v-if="before && before.totals[key] !== estimate.totals[key]" class="before" :title="resourceNumber(before.totals[key])">{{ resourceAmount(key, before.totals[key]) }} → </span>
        <span :title="resourceNumber(estimate.totals[key])">{{ resourceAmount(key, estimate.totals[key], compact || inline) }}</span>
      </span>
    </component>
  </div>
</template>

<style scoped>
.resources { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 115px), 1fr)); gap: 8px; }
.resource { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 8px; align-items: center; text-align: start; padding: 6px; font-size: var(--zj-text-caption); color: var(--zj-muted); }
.resource-icon { grid-row: span 2; color: var(--zj-control-on); inline-size: 26px; block-size: 26px; }
.amount { overflow-wrap: anywhere; font-size: var(--zj-text-section); font-variant-numeric: tabular-nums; color: var(--zj-ink); }
.amount.money { color: var(--zj-status-warning-ink); }
.before { font-size: var(--zj-text-control); color: var(--zj-muted); }
.compact { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; }
.compact .resource { position: relative; padding: 4px 0 4px clamp(10px, 1.6cqi, 24px); font-size: var(--zj-text-control); color: var(--zj-ink); }
.compact .resource:first-child { padding-inline-start: 0; }
.compact .resource + .resource::before { content: ''; position: absolute; inset: 12% auto 12% 0; border-inline-start: 1px solid var(--zj-border); }
.compact .amount { font-size: clamp(17px, 1.85cqi, 23px); }
.compact .resource-icon { inline-size: clamp(30px, 3cqi, 39px); block-size: auto; }
.inline { display: flex; flex-wrap: wrap; gap: 3px 8px; }
.inline .resource { padding: 0; gap: 3px; }
.inline .resource-icon { grid-row: auto; inline-size: 17px; block-size: 17px; }
.inline .resource > span:first-of-type { position: absolute; clip-path: inset(50%); }
.inline .amount { font-size: var(--zj-text-caption); }
.inline .resource:nth-child(n+3) { display: none; }
@container card (min-width: 300px) {
  .inline .resource:nth-child(3) { display: grid; }
}
@container goals (max-width: 730px) {
  .compact { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 6px; }
  .compact .resource:nth-child(odd) { padding-inline-start: 0; }
  .compact .resource:nth-child(odd)::before { display: none; }
}
</style>
