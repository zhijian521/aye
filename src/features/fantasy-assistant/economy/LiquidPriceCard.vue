<script setup lang="ts">
import { HistoryIcon, PencilIcon } from '../../../ui/icons'
import { computed } from 'vue'

import type { PricePoint } from '../../../contracts/economy'
import { Button, SurfacePanel, vTooltip } from '../../../ui'
import { compactCoins } from '../earnings/earnings-ledger'
import { quickItemImage } from '../quick-catalog'
import { formatMoney } from './money'
import { sparkLinePoints } from './price-chart-path'

const props = defineProps<{ point: PricePoint; history: readonly PricePoint[] }>()
const emit = defineEmits<{ history: []; record: []; reference: [] }>()
const recent = computed(() => props.history.slice(0, 8).reverse())
const spark = computed(() => sparkLinePoints(recent.value.map(row => row.amount), 58, 18))
const percentage = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })
const change = computed(() => {
  // 与旧版相同：优先和上一交易日比较，而不是被同一天的补价影响。
  const base = props.history.find(row => row.day !== props.point.day) ?? props.history[1]
  if (!base) return
  const delta = props.point.amount - base.amount
  return { tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
    text: delta === 0 ? '持平' : `${delta > 0 ? '▲' : '▼'} ${percentage.format(Math.abs(delta / base.amount))}`,
    comparison: `与 ${base.day} 的 ${formatMoney(base.amount, base.currency)} 相比` }
})
const image = computed(() => quickItemImage(props.point.name))
const price = computed(() => props.point.currency === 'coin' ? compactCoins(props.point.amount) : formatMoney(props.point.amount, 'cny'))
</script>

<template>
  <SurfacePanel as="article" variant="glass" class="market-card">
    <header class="market-head">
      <img v-if="image" :src="image" alt="" width="28" height="28" loading="lazy" />
      <div class="market-heading"><h2>{{ point.name }}</h2><p>{{ point.category }} / {{ point.server }} · {{ point.currency === 'coin' ? '梦幻币' : '人民币' }}</p></div>
      <Button size="sm" variant="ghost" class="market-history" aria-haspopup="dialog" aria-label="历史" v-tooltip="'价格历史'" @click="emit('history')">
        <template #icon><HistoryIcon class="zj-icon" aria-hidden="true" /></template>
      </Button>
    </header>
    <div class="market-quote" :data-tone="change?.tone">
      <div>
        <span class="market-price" v-tooltip="formatMoney(point.amount, point.currency)">{{ price }}</span>
        <span v-if="change" class="market-change" v-tooltip="change.comparison">{{ change.text }}</span>
      </div>
      <svg v-if="spark" class="market-spark" viewBox="0 0 58 18" role="img"
        :aria-label="`最近 ${recent.length} 笔价格，由早到晚：${recent.map(row => formatMoney(row.amount, row.currency)).join('、')}`">
        <polyline :points="spark" />
      </svg>
    </div>
    <p v-if="point.note" class="market-note" v-tooltip="point.note">{{ point.note }}</p>
    <footer class="market-foot">
      <small><time :datetime="point.day" v-tooltip="point.day">{{ point.day.slice(5).replace('-', '/') }}</time> · {{ history.length }} 条</small>
      <div class="market-actions">
        <Button v-if="point.currency === 'coin' && [...point.name].length <= 60" size="sm" variant="ghost" @click="emit('reference')">
          带入物品速记
        </Button>
        <Button size="sm" aria-haspopup="dialog" @click="emit('record')"><template #icon><PencilIcon class="zj-icon" aria-hidden="true" /></template>记价</Button>
      </div>
    </footer>
  </SurfacePanel>
</template>

<style scoped>
.market-card { --zj-panel-padding: 9px 10px 8px; --zj-panel-radius: 15px; display: flex; flex-direction: column; gap: 6px; overflow-wrap: anywhere; }
.market-head, .market-quote, .market-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.market-head { align-items: start; }
.market-head img { object-fit: contain; flex: none; }
.market-heading { flex: 1; min-width: 0; }
.market-heading h2 { font-size: var(--zj-text-section, 15px); font-weight: 400; margin: 0; }
.market-heading p, .market-note, .market-foot small { margin: 0; font-size: var(--zj-text-caption, 12px); color: var(--zj-muted); }
.market-history { border-radius: 50%; padding-inline: 6px; flex: none; }
.market-quote { border-radius: var(--zj-radius); background: var(--zj-control-track); padding: 6px 8px; font-variant-numeric: tabular-nums; }
.market-quote > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 6px; }
.market-price { font-size: var(--zj-text-heading, 18px); }
.market-change { font-size: var(--zj-text-caption, 12px); color: var(--zj-muted); }
.market-quote[data-tone='up'] { --quote-color: var(--zj-status-danger-ink); }
.market-quote[data-tone='down'] { --quote-color: var(--zj-status-success-ink); }
.market-change, .market-spark { color: var(--quote-color, var(--zj-muted)); }
.market-spark { inline-size: 58px; flex: 0 1 58px; }
.market-spark polyline { fill: none; stroke: currentColor; stroke-width: 1.4; }
.market-note { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.market-foot { margin-block-start: auto; flex-wrap: wrap; }
.market-actions { display: flex; flex-wrap: wrap; gap: 4px; margin-inline-start: auto; }
</style>
