<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { t } from '../../../localization'
import { DataTable, Dialog, IconButton, SegmentedControl, vTooltip } from '../../../ui'
import { ChartLineIcon, NotebookIcon } from '../../../ui/icons'
import { clockLabel, coinText, ledgerCoins } from '../earnings/ledger-report'
import type { OverviewWeek } from './overview'

const props = defineProps<{ week: OverviewWeek }>()
const fill = useId()
const metric = ref('net')
const details = ref(false)
const hover = ref('')
const pinned = ref('')
const options = computed(() => [
  { value: 'net', label: t('fantasy.panorama.revenue') },
  { value: 'quick', label: t('fantasy.desk.quick') },
  { value: 'seconds', label: t('fantasy.ledger.hours') },
])
const time = computed(() => metric.value === 'seconds')
const value = (row: OverviewWeek['totals']) => time.value ? BigInt(row.seconds) : metric.value === 'quick' ? row.quick : row.net
const format = (n: bigint, exact = false) => time.value ? clockLabel(Number(n)) : exact ? coinText(n) : ledgerCoins(n)
const date = (day: string) => day.slice(5).replace('-', '/')
const chart = computed(() => {
  const values = props.week.days.map(value)
  const min = values.reduce((a, b) => a < b ? a : b, 0n)
  const max = values.reduce((a, b) => a > b ? a : b, 0n)
  const y = (n: bigint) => max === min ? 91 : 8 + 83 * Number(max - n) / Number(max - min)
  const points = props.week.days.map(({ day }, i) => ({ day, x: i * 100, y: y(values[i]), amount: values[i] }))
  // 每段都停在两个端点范围内，避免曲线凭空产生峰谷。
  const path = points.map((p, i) => i
    ? 'C' + (p.x - 55) + ' ' + points[i - 1].y + ' ' + (p.x - 45) + ' ' + p.y + ' ' + p.x + ' ' + p.y
    : 'M0 ' + p.y).join(' ')
  const ticks = [...new Set([max, (max + min) / 2n, min])].filter((n, i, all) =>
    i === 0 || i === all.length - 1 || (format(n) !== format(max) && format(n) !== format(min)))
  return { points, path, zero: y(0n), ticks: ticks.map(n => ({ y: y(n), text: format(n) })) }
})
const current = computed(() => chart.value.points.find(p => p.day === (hover.value || pinned.value)) ?? chart.value.points.at(-1))
const empty = computed(() => !(time.value ? props.week.totals.seconds : metric.value === 'quick' ? props.week.totals.quickCount : props.week.totals.count))
const columns = computed(() => [{ key: 'day', label: t('fantasy.desk.date') }, ...options.value.map(o => ({ key: o.value, label: o.label, numeric: true })),
  { key: 'cost', label: t('fantasy.desk.estimate'), numeric: true }])
const rows = computed(() => props.week.days.map(row => ({ id: row.day, cells: {
  day: row.day, net: coinText(row.net), quick: coinText(row.quick), seconds: clockLabel(row.seconds), cost: coinText(row.cost),
} })))
</script>

<template>
  <section class="trend" :aria-label="t('fantasy.desk.week')">
    <header>
      <h2><ChartLineIcon class="zj-icon" />{{ t('fantasy.desk.trend') }}</h2>
      <SegmentedControl v-model="metric" :options="options" :label="t('fantasy.desk.trend')" />
      <IconButton size="sm" :icon="NotebookIcon" :label="t('fantasy.panorama.weekly')" v-tooltip="t('fantasy.panorama.weekly')" @click="details = true" />
    </header>
    <div class="readout">
      <span>{{ t('fantasy.panorama.week') }}</span>
      <strong v-tooltip="format(value(week.totals), true)">{{ format(value(week.totals)) }}</strong>
      <span v-if="current" class="point-label">{{ date(current.day) }}　{{ format(current.amount, true) }}</span>
    </div>
    <div class="plot">
      <div v-for="tick in chart.ticks" :key="tick.y" class="guide" :style="{ top: tick.y + '%' }"><span>{{ tick.text }}</span></div>
      <div class="baseline" :style="{ top: chart.zero + '%' }"></div>
      <svg aria-hidden="true" viewBox="0 0 600 100" preserveAspectRatio="none">
        <defs><linearGradient :id="fill" x1="0" x2="0" y1="0" y2="1">
          <stop stop-color="currentColor" stop-opacity=".32" /><stop offset="1" stop-color="currentColor" stop-opacity=".025" />
        </linearGradient></defs>
        <path :d="chart.path + ' V' + chart.zero + ' H0 Z'" :fill="'url(#' + fill + ')'" />
        <path :d="chart.path" fill="none" stroke="currentColor" stroke-width="2.2" vector-effect="non-scaling-stroke" />
      </svg>
      <p v-if="empty">{{ t(time ? 'fantasy.panorama.noTime' : metric === 'quick' ? 'fantasy.overview.noRecentTrades' : 'fantasy.panorama.empty') }}</p>
      <button v-for="p in chart.points" :key="p.day" type="button" :style="{ left: p.x / 6 + '%' }"
        :aria-pressed="pinned === p.day" :aria-label="t('fantasy.panorama.dateMetric', { day: p.day, value: format(p.amount, true) })"
        :class="{ selected: p.day === current?.day, loss: p.amount < 0n }"
        @mouseenter="hover = p.day" @mouseleave="hover = ''" @focus="hover = p.day" @blur="hover = ''"
        @click="pinned = pinned === p.day ? '' : p.day">
        <i :style="{ top: p.y + '%' }"></i><span>{{ date(p.day) }}</span>
      </button>
    </div>
    <footer>
      <span v-tooltip="t('fantasy.panorama.finished')">{{ t('fantasy.panorama.time') }}　{{ clockLabel(week.totals.seconds) }}</span>
      <span>{{ t('fantasy.desk.estimate') }}　{{ ledgerCoins(week.totals.cost) }}</span>
    </footer>
    <Dialog v-model:open="details" :title="t('fantasy.panorama.weekly')" size="lg" :description="t('fantasy.panorama.finished')" :close-label="t('common.closeDialog')">
      <DataTable :label="t('fantasy.desk.weekDetail')" :columns="columns" :rows="rows" />
    </Dialog>
  </section>
</template>

<style scoped>
.trend { display: grid; grid-template-rows: auto auto 1fr auto; height: 100%; min-width: 0; gap: 8px; --line: var(--zj-status-success-ink); }
header, h2, .readout, footer { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
h2 { margin: 0 auto 0 0; font-weight: 400; font-size: var(--zj-text-section); }
.readout, footer, .plot { font-size: var(--zj-text-caption); color: var(--zj-muted); }
strong { font-weight: 400; color: var(--zj-ink); font-size: 18px; }
.point-label { margin-left: auto; }
.plot { position: relative; min-height: clamp(94px, 15vh, 176px); margin: 0 24px 21px 54px; }
.plot svg, .plot p { position: absolute; inset: 0; width: 100%; height: 100%; color: var(--line); overflow: visible; }
.plot p { margin: 0; display: grid; place-items: center; color: var(--zj-muted); }
.guide, .baseline { position: absolute; width: 100%; border-top: 1px dashed var(--zj-border); }
.guide span { position: absolute; right: calc(100% + 9px); translate: 0 -50%; max-width: 57px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.baseline { border-top-style: solid; }
.plot button { position: absolute; width: min(16.6%, 48px); height: 100%; translate: -50% 0; top: 0; padding: 0; border: 0; cursor: pointer; background: none; color: inherit; font: inherit; }
.plot button span { white-space: nowrap; position: absolute; top: 100%; left: 50%; translate: -50% 0; }
.plot button i { position: absolute; left: 50%; translate: -50% -50%; border-radius: 50%; width: 7px; height: 7px; background: var(--line); }
.plot button.loss { --line: var(--zj-status-danger-ink); }
.plot button.selected { color: var(--line); }
.plot button.selected::before { content: ''; position: absolute; inset: 0 auto 9% 50%; border-left: 1px dashed currentColor; opacity: .52; }
.plot button.selected i { width: 10px; height: 10px; border: 2px solid var(--zj-surface); box-shadow: 0 0 0 1px currentColor; }
footer { justify-content: space-between; border-top: 1px solid var(--zj-border); padding-top: 9px; }
@container overview (max-width: 840px) {
  .trend :deep(.segment-face) { padding-inline: 6px; }
}
@media (max-height: 700px) { .plot { min-height: 78px; } .trend { gap: 4px; } }
</style>
