<script setup lang="ts">
import { computed } from 'vue'

import ChartFrame from './ChartFrame.vue'
import { vTooltip } from './tooltip'
import type { DotDistributionPoint } from './types'

const props = withDefaults(
    defineProps<{
        label: string
        points: readonly DotDistributionPoint[]
        categoryLabel?: string
        actualLabel?: string
        plannedLabel?: string
        currentLabel?: string
        currentMarker?: string
        highlightedEventId?: string
        eventLabel?: string
        missingLabel?: string
        dataLabel?: string
        emptyLabel?: string
        scaleLabel?: (countPerDot: number) => string
    }>(),
    {
        categoryLabel: '时段',
        actualLabel: '已发生',
        plannedLabel: '计划',
        currentLabel: '当前时段',
        eventLabel: '事件',
        missingLabel: '缺失',
        scaleLabel: (count: number) => (count === 1 ? '每点 1 次' : `每点最多 ${count} 次`),
    },
)

const TARGET_STACK = 15
const counts = computed(() =>
    props.points.map((point) => ({
        ...point,
        actual: normalizeCount(point.actual),
        planned: normalizeCount(point.planned),
    })),
)
const sparseTicks = computed(() => counts.value.some(({ tickLabel }) => tickLabel === ''))
const step = computed(() =>
    Math.max(
        1,
        Math.ceil(
            counts.value.reduce(
                (highest, { actual, planned }) => Math.max(highest, (actual ?? 0) + (planned ?? 0)),
                0,
            ) / TARGET_STACK,
        ),
    ),
)
const flags = computed(() => ({
    hasCurrent: counts.value.some((point) => point.current),
    hasEvent: counts.value.some((point) => point.event),
    hasMissing: counts.value.some(({ actual, planned }) => actual === null || planned === null),
}))
const annotation = computed(() => props.points.find((point) => point.id === props.highlightedEventId && point.event))
const rows = computed(() =>
    counts.value.map(({ id, label, actual, planned, current, event }) => {
        const actualValue = String(actual ?? props.missingLabel)
        const plannedValue = String(planned ?? props.missingLabel)
        const tooltip = [label, `${props.actualLabel}：${actualValue}`, `${props.plannedLabel}：${plannedValue}`]
        if (current) tooltip.push(props.currentMarker ?? props.currentLabel)
        if (event) tooltip.push(`${props.eventLabel}：${event}`)
        return {
            id,
            label,
            cells: [actualValue, plannedValue, current ? props.currentLabel : '—', event || '—'],
            tooltip: tooltip.join('\n'),
        }
    }),
)

function normalizeCount(value: number | null) {
    return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null
}
</script>

<template>
    <ChartFrame
        class="dot-chart"
        :label="label"
        :annotation="annotation"
        :rows="rows"
        :data-label="dataLabel"
        :empty-label="emptyLabel"
        :headers="[categoryLabel, actualLabel, plannedLabel, currentLabel, eventLabel]"
    >
        <template #legend>
            <div class="chart-legend">
                <span class="chart-legend-item"><i class="mark"></i>{{ actualLabel }}</span>
                <span class="chart-legend-item"><i class="mark is-planned"></i>{{ plannedLabel }}</span>
                <span v-if="flags.hasCurrent" class="chart-legend-item"
                    ><i class="current-key"></i>{{ currentLabel }}</span
                >
                <span v-if="flags.hasEvent" class="chart-legend-item"><i class="event-key"></i>{{ eventLabel }}</span>
                <span v-if="flags.hasMissing" class="chart-legend-item"><span>×</span>{{ missingLabel }}</span>
                <span class="scale-label">{{ scaleLabel(step) }}</span>
            </div>
        </template>
        <div
            class="chart-series dot-series"
            :class="{ 'has-sparse-ticks': sparseTicks }"
            :style="{ '--_count': counts.length }"
        >
            <div v-for="(point, index) in counts" :key="point.id" class="chart-column" v-tooltip="rows[index].tooltip">
                <div class="dot-stack" :class="{ 'is-current': point.current }">
                    <span
                        v-if="point.current"
                        class="current-marker"
                        :class="{ 'align-end': index > (counts.length - 1) / 2 }"
                    >
                        <span>{{ currentMarker ?? point.label }}</span>
                    </span>
                    <i v-for="index in Math.ceil((point.actual ?? 0) / step)" :key="`actual-${index}`" class="mark"></i>
                    <i
                        v-for="index in Math.ceil((point.planned ?? 0) / step)"
                        :key="`planned-${index}`"
                        class="mark is-planned"
                    ></i>
                    <span v-if="point.actual === null || point.planned === null" class="missing-marker">×</span>
                    <span v-if="point.event" class="event-key event-marker"></span>
                </div>
                <span class="chart-category">{{ point.tickLabel ?? point.label }}</span>
            </div>
        </div>
    </ChartFrame>
</template>

<style scoped>
.dot-chart {
    --_dot-ink: var(--zj-chart-time-ink, #22272a);
    --_dot-event: var(--zj-chart-time-event, #ad6152);
    --_now-accent: var(--zj-chart-current-accent, #d3e778);
    container-type: inline-size;
}
.mark {
    display: inline-block;
    inline-size: var(--_dot-size, 7px);
    block-size: var(--_dot-size, 7px);
    border: 1px solid var(--_dot-ink);
    border-radius: 50%;
    background: var(--_dot-ink);
}
.mark.is-planned {
    border-color: var(--zj-chart-planned-edge, #7b878c);
    background: transparent;
}
.current-key {
    inline-size: 1px;
    block-size: 10px;
    background: var(--_dot-ink);
}
.event-key {
    inline-size: 6px;
    block-size: 6px;
    border-radius: 50%;
    background: var(--_dot-event);
}
.scale-label {
    margin-inline-start: auto;
}
.dot-series {
    --zj-chart-column-size: var(--zj-dot-column-size, 28px);
    --_dot-size: clamp(4px, calc((100cqi - 16px) / var(--_count) - 2px), 7px);
    --_dot-pitch: clamp(8px, 1.7cqi, 13px);
    --_plot-height: var(--zj-chart-height, calc(18 * var(--_dot-pitch) + 22px));
    padding: 3px 8px 4px;
}
.has-sparse-ticks {
    --zj-chart-column-size: var(--zj-dot-column-size, 6px);
}
.dot-series .chart-column {
    gap: 6px;
}
.dot-series .chart-category {
    padding: 0;
    font-size: 10px;
}
.has-sparse-ticks .chart-category {
    overflow: visible;
}
.chart-column:hover .dot-stack {
    background-color: var(--zj-chart-hover, #34423914);
}
.dot-stack {
    position: relative;
    display: flex;
    flex-direction: column-reverse;
    align-items: center;
    gap: calc(var(--_dot-pitch) - var(--_dot-size));
    padding-block-end: 5px;
    border-block-end: 1px solid var(--_chart-edge);
    background-image: radial-gradient(circle at center, var(--zj-chart-grid, #7785912c) 0.65px, transparent 0.9px);
    background-size: 100% var(--_dot-pitch);
    background-position: center bottom;
    background-repeat: repeat-y;
}
.dot-stack.is-current {
    z-index: 1;
}
.dot-stack.is-current::before {
    content: '';
    position: absolute;
    z-index: -1;
    inset-block: 17px 0;
    inset-inline-start: 50%;
    border-inline-start: 1px solid var(--_dot-ink);
}
.dot-stack.is-current::after {
    content: '';
    position: absolute;
    inset-block-end: -4px;
    inset-inline-start: calc(50% - 3px);
    inline-size: 7px;
    block-size: 7px;
    border: 1px solid var(--zj-chart-current-edge, #69763c);
    border-radius: 50%;
    background: var(--_now-accent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--_now-accent), transparent 48%);
}
.current-marker {
    position: absolute;
    inset-block-start: 0;
    inset-inline-start: 50%;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    inline-size: max-content;
    max-inline-size: 50cqi;
    padding: 2px 6px;
    border-radius: 10px;
    color: var(--zj-chart-time-label-ink, #f3f5f4);
    background: var(--zj-chart-time-label-surface, var(--_dot-ink));
    font-size: 10px;
    line-height: 14px;
    white-space: nowrap;
}
.current-marker span {
    overflow: hidden;
    text-overflow: ellipsis;
}
.current-marker::before {
    content: '';
    flex: none;
    inline-size: 5px;
    block-size: 5px;
    border-radius: 50%;
    background: var(--_now-accent);
}
.current-marker.align-end {
    inset-inline: auto 50%;
}
.dot-stack > :not(.current-marker) {
    flex: none;
}
.event-marker {
    inline-size: var(--_dot-size);
    block-size: var(--_dot-size);
}
.missing-marker {
    line-height: 8px;
}
@media (forced-colors: active) {
    .mark,
    .event-key,
    .current-marker {
        forced-color-adjust: none;
        border-color: CanvasText;
        background: CanvasText;
    }
    .current-marker {
        color: Canvas;
    }
    .mark.is-planned {
        background: Canvas;
    }
    .dot-stack.is-current::before {
        border-color: CanvasText;
    }
    .dot-stack.is-current::after,
    .current-marker::before {
        background: Highlight;
    }
}
</style>
