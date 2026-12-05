<script setup lang="ts">
import { computed } from 'vue'

import ChartFrame from './ChartFrame.vue'
import type { BarChartPoint } from './types'

const props = withDefaults(defineProps<{
  label: string
  points: readonly BarChartPoint[]
  categoryLabel?: string
  valueLabel?: string
  missingLabel?: string
  dataLabel?: string
  emptyLabel?: string
  formatValue?: (value: number) => string
}>(), { categoryLabel: '分类', valueLabel: '数值', missingLabel: '缺失', formatValue: (value: number) => String(value) })

const points = computed(() => props.points.map((point) => ({
  ...point, value: point.value !== null && Number.isFinite(point.value) ? point.value : null,
})))
const bounds = computed(() => points.value.reduce(({ min, max }, { value }) => ({
  min: Math.min(min, value ?? 0), max: Math.max(max, value ?? 0),
}), { min: 0, max: 0 }))
const magnitude = computed(() => Math.max(bounds.value.max, -bounds.value.min) || 1)
const span = computed(() => (bounds.value.max / magnitude.value - bounds.value.min / magnitude.value) || 1)
const baseline = computed(() => bounds.value.min === 0 ? 100 : 100 * (bounds.value.max / magnitude.value) / span.value)
const rows = computed(() => points.value.map(({ id, label, value }) => ({
  id, label, cells: [value === null ? props.missingLabel : props.formatValue(value)],
})))
const plots = computed(() => points.value.map(({ value }) => {
  const height = Math.abs((value ?? 0) / magnitude.value) / span.value * 100
  return { height: `${height}%`, top: `${baseline.value - (value !== null && value > 0 ? height : 0)}%` }
}))
const zeroAxisStyle = computed(() => ({ '--_zero': `${baseline.value}%` }))
</script>

<template>
  <ChartFrame :label="label" :rows="rows" :headers="[categoryLabel, valueLabel]" :data-label="dataLabel" :empty-label="emptyLabel">
    <template #legend>
      <div class="chart-legend">
        <span class="chart-legend-item"><i class="bar-key"></i>{{ valueLabel }}</span>
        <span v-if="points.some(({ value }) => value === null)" class="chart-legend-item"><span>×</span>{{ missingLabel }}</span>
      </div>
    </template>
    <div class="bar-plot" :style="zeroAxisStyle">
      <div class="bar-axis">
        <span v-if="bounds.max > 0 && baseline >= 15" class="axis-max">{{ formatValue(bounds.max) }}</span>
        <span class="axis-zero">{{ formatValue(0) }}</span>
        <span v-if="bounds.min < 0 && baseline <= 85" class="axis-min">{{ formatValue(bounds.min) }}</span>
      </div>
      <div class="chart-series">
        <div v-for="(point, index) in points" :key="point.id" class="chart-column" :title="`${point.label} · ${rows[index].cells[0]}`">
          <div class="bar-cell">
            <span v-if="point.value === null" class="bar-missing">×</span>
            <span v-else-if="point.value === 0" class="bar-zero"></span>
            <span v-else class="bar-value" :class="{ 'is-negative': point.value < 0 }" :style="plots[index]"></span>
          </div>
          <span class="chart-category">{{ point.label }}</span>
        </div>
      </div>
    </div>
  </ChartFrame>
</template>

<style scoped>
.bar-plot { display: grid; grid-template-columns: max-content minmax(min-content, 1fr); gap: 7px; padding-block: 3px; }
.bar-axis { display: grid; grid-template-rows: repeat(3, minmax(0, 1fr)); align-items: center; position: relative; block-size: var(--_plot-height); min-inline-size: 16px; line-height: 1; text-align: end; }
.axis-max { align-self: start; grid-area: 1 / 1; }
.axis-min { align-self: end; grid-area: 3 / 1; }
.axis-zero { position: relative; grid-area: 1 / 1 / -1; align-self: start; inset-block-start: clamp(.5em, var(--_zero), calc(100% - .5em)); translate: 0 -50%; }
.bar-key { display: inline-block; inline-size: 8px; block-size: 9px; background: var(--_chart-ink); border: 1px solid var(--_chart-ink); border-radius: 2px; }
.bar-cell { position: relative; }
.bar-cell::before { content: ''; position: absolute; inset-block-start: var(--_zero); inset-inline: 0; border-block-start: 1px solid var(--zj-chart-axis, #53605980); }
.bar-value, .bar-zero, .bar-missing { position: absolute; inset-inline: 0; margin-inline: auto; inline-size: min(63%, 34px); }
.bar-value { min-block-size: 1px; border-radius: 3px 3px 0 0; background: var(--_chart-ink); }
.bar-value.is-negative { border-radius: 0 0 3px 3px; background: var(--zj-chart-negative, #90614d); }
.bar-zero { inset-block-start: var(--_zero); block-size: 3px; translate: 0 -1px; border-radius: 2px; background: var(--_chart-ink); }
.bar-missing { inset-block-start: clamp(0px, calc(var(--_zero) - 7px), calc(100% - 14px)); border-radius: 3px; background: var(--zj-chart-hollow, #edf2ee); line-height: 14px; }
@media (forced-colors: active) {
  .bar-key, .bar-value, .bar-zero { forced-color-adjust: none; border-color: CanvasText; background: CanvasText; }
  .bar-value.is-negative { background: repeating-linear-gradient(135deg, CanvasText 0 2px, Canvas 2px 4px); }
}
</style>
