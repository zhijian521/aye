<script setup lang="ts">
import { computed } from 'vue'

import ChartFrame from './ChartFrame.vue'
import type { DotDistributionPoint } from './types'

const props = withDefaults(defineProps<{
  label: string
  points: readonly DotDistributionPoint[]
  categoryLabel?: string
  actualLabel?: string
  plannedLabel?: string
  currentLabel?: string
  eventLabel?: string
  missingLabel?: string
  dataLabel?: string
  emptyLabel?: string
  scaleLabel?: (countPerDot: number) => string
}>(), {
  categoryLabel: '时段', actualLabel: '已发生', plannedLabel: '计划', currentLabel: '当前时段', eventLabel: '事件', missingLabel: '缺失',
  scaleLabel: (count: number) => count === 1 ? '每点 1 次' : `每点最多 ${count} 次`,
})

const TARGET_STACK = 12
const counts = computed(() => props.points.map((point) => ({
  ...point,
  actual: normalizeCount(point.actual),
  planned: normalizeCount(point.planned),
})))
const step = computed(() => Math.max(1, Math.ceil(counts.value.reduce((highest, { actual, planned }) =>
  Math.max(highest, (actual ?? 0) + (planned ?? 0)), 0) / TARGET_STACK)))
const flags = computed(() => ({
  hasCurrent: counts.value.some((point) => point.current),
  hasEvent: counts.value.some((point) => point.event),
  hasMissing: counts.value.some(({ actual, planned }) => actual === null || planned === null),
}))
const rows = computed(() => counts.value.map(({ id, label, actual, planned, current, event }) => ({
  id, label, cells: [
    String(actual ?? props.missingLabel), String(planned ?? props.missingLabel),
    current ? props.currentLabel : '—', event || '—',
  ],
})))

function normalizeCount(value: number | null) {
  return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null
}
</script>

<template>
  <ChartFrame class="dot-chart" :label="label" :rows="rows" :data-label="dataLabel" :empty-label="emptyLabel"
    :headers="[categoryLabel, actualLabel, plannedLabel, currentLabel, eventLabel]">
    <template #legend>
      <div class="chart-legend">
        <span class="chart-legend-item"><i class="mark"></i>{{ actualLabel }}</span>
        <span class="chart-legend-item"><i class="mark is-planned"></i>{{ plannedLabel }}</span>
        <span v-if="flags.hasCurrent" class="chart-legend-item"><i class="current-key"></i>{{ currentLabel }}</span>
        <span v-if="flags.hasEvent" class="chart-legend-item"><i class="event-key"></i>{{ eventLabel }}</span>
        <span v-if="flags.hasMissing" class="chart-legend-item"><span>×</span>{{ missingLabel }}</span>
        <span class="scale-label">{{ scaleLabel(step) }}</span>
      </div>
    </template>
    <div class="chart-series">
      <div v-for="(point, index) in counts" :key="point.id" class="chart-column"
        :title="[point.label, `${actualLabel} ${rows[index].cells[0]}`, `${plannedLabel} ${rows[index].cells[1]}`, ...rows[index].cells.slice(2).filter((cell) => cell !== '—')].join(' · ')">
        <div class="dot-stack" :class="{ 'is-current': point.current }">
          <span v-if="point.event" class="event-key event-marker"></span>
          <span v-if="point.actual === null || point.planned === null" class="missing-marker">×</span>
          <i v-for="index in Math.ceil((point.actual ?? 0) / step)" :key="`actual-${index}`" class="mark"></i>
          <i v-for="index in Math.ceil((point.planned ?? 0) / step)" :key="`planned-${index}`" class="mark is-planned"></i>
        </div>
        <span class="chart-category" :class="{ 'current-label': point.current }">{{ point.tickLabel ?? point.label }}</span>
      </div>
    </div>
  </ChartFrame>
</template>

<style scoped>
.dot-chart { --zj-chart-column-size: var(--zj-dot-column-size, 36px); }
.mark { display: inline-block; inline-size: 6px; block-size: 6px; border: 1px solid var(--_chart-ink); border-radius: 50%; background: var(--_chart-ink); }
.mark.is-planned { background: var(--zj-chart-hollow, #edf2ee); }
.current-key { inline-size: 1px; block-size: 10px; border-inline-start: 1px dashed var(--_chart-ink); }
.event-key { inline-size: 6px; block-size: 6px; border: 1px solid var(--_chart-issue); background: var(--_chart-issue); rotate: 45deg; }
.scale-label { margin-inline-start: auto; }
.dot-stack {
  position: relative;
  display: flex;
  flex-direction: column-reverse;
  align-items: center;
  gap: 2px;
  padding-block-end: 5px;
  border-block-end: 1px solid var(--_chart-edge);
}
.dot-stack.is-current::before { content: ''; position: absolute; inset-block: 8px 0; inset-inline-start: 50%; z-index: 0; border-inline-start: 1px dashed var(--_chart-ink); opacity: .45; }
.dot-stack .mark { z-index: 1; }
.event-marker, .missing-marker { position: absolute; inset-block-start: 4px; z-index: 1; }
.missing-marker { inset-block-start: 11px; line-height: 12px; }
.current-label { color: var(--zj-ink, #101011); text-decoration: underline; text-underline-offset: 2px; }
@media (forced-colors: active) {
  .mark, .event-key { forced-color-adjust: none; border-color: CanvasText; background: CanvasText; }
  .mark.is-planned { background: Canvas; }
}
</style>
