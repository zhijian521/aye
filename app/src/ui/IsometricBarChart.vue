<script setup lang="ts">
import { computed, useId } from 'vue'

import ChartFrame from './ChartFrame.vue'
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
    }>(),
    {
        categoryLabel: '时段',
        actualLabel: '已发生',
        plannedLabel: '计划',
        currentLabel: '当前时段',
        eventLabel: '事件',
        missingLabel: '缺失',
    },
)

const hatch = useId()
const chartWidth = 752
const baseline = 257
const axisSpan = 696
const origin = 22
const lift = 5.5
const intervals = computed(() => Math.max(0, props.points.length - 1))
const pitch = computed(() => axisSpan / Math.max(7, intervals.value))
const face = computed(() => Math.min(24, pitch.value * 0.59))
const depth = computed(() => Math.min(16, pitch.value * 0.69))
const axisStart = computed(() => origin + (axisSpan - intervals.value * pitch.value) / 2)
const axisEnd = computed(() => axisStart.value + intervals.value * pitch.value)
const floorStart = computed(() => Math.max(1, axisStart.value - face.value))
const floorEnd = computed(() => Math.min(chartWidth - depth.value - 1, axisEnd.value + face.value))
const counts = computed(() =>
    props.points.map((point) => ({
        ...point,
        actualValue: normalizeCount(point.actual),
        plannedValue: normalizeCount(point.planned),
    })),
)
const maxCount = computed(() =>
    counts.value.reduce((max, point) => Math.max(max, (point.actualValue ?? 0) + (point.plannedValue ?? 0)), 0),
)
const heightPerCount = computed(() => 189 / Math.max(1, maxCount.value))
const bars = computed(() =>
    counts.value.map((point, index) => {
        const center = axisStart.value + index * pitch.value
        return {
            ...point,
            center,
            x: center - face.value / 2,
            actual: (point.actualValue ?? 0) * heightPerCount.value,
            planned: (point.plannedValue ?? 0) * heightPerCount.value,
            missing: point.actualValue === null || point.plannedValue === null,
        }
    }),
)
const current = computed(() => bars.value.find((point) => point.current))
const hasEvent = computed(() => bars.value.some((bar) => bar.event))
const hasMissing = computed(() => bars.value.some((bar) => bar.missing))
const ticks = computed(() => {
    const stride = Math.max(1, Math.ceil(bars.value.length / 8))
    return bars.value
        .map((point, index) => ({
            ...point,
            tickLabel: point.tickLabel ?? (index % stride === 0 ? point.label : ''),
        }))
        .filter((point) => point.tickLabel)
})
const annotation = computed(() => props.points.find((point) => point.id === props.highlightedEventId && point.event))
const rows = computed(() =>
    counts.value.map(({ id, label, actualValue, plannedValue, current, event }) => ({
        id,
        label,
        cells: [
            String(actualValue ?? props.missingLabel),
            String(plannedValue ?? props.missingLabel),
            current ? props.currentLabel : '—',
            event || '—',
        ],
    })),
)

function normalizeCount(value: number | null) {
    return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null
}
</script>

<template>
    <ChartFrame
        class="isometric-chart"
        :label="label"
        :annotation="annotation"
        :rows="rows"
        :data-label="dataLabel"
        :empty-label="emptyLabel"
        :headers="[categoryLabel, actualLabel, plannedLabel, currentLabel, eventLabel]"
    >
        <template #legend>
            <div class="chart-legend">
                <span class="chart-legend-item"><i class="iso-key"></i>{{ actualLabel }}</span>
                <span class="chart-legend-item"><i class="iso-key planned-key"></i>{{ plannedLabel }}</span>
                <span v-if="current" class="chart-legend-item"><i class="now-key"></i>{{ currentLabel }}</span>
                <span v-if="hasEvent" class="chart-legend-item"><i class="iso-key event-key"></i>{{ eventLabel }}</span>
                <span v-if="hasMissing" class="chart-legend-item"><span>×</span>{{ missingLabel }}</span>
            </div>
        </template>
        <div class="iso-plot">
            <span
                v-if="current"
                class="now-marker"
                :class="{ 'is-end': current.center > chartWidth / 2 }"
                :style="{ left: `${(100 * current.center) / chartWidth}%` }"
            >
                <span>{{ currentMarker ?? current.label }}</span>
            </span>
            <svg :viewBox="`0 0 ${chartWidth} 289`" aria-hidden="true">
                <defs>
                    <pattern
                        :id="hatch"
                        width="4"
                        height="4"
                        patternUnits="userSpaceOnUse"
                        patternTransform="rotate(40)"
                    >
                        <path d="M0 0v4" class="hatch-line" />
                    </pattern>
                </defs>
                <path
                    :d="`M${floorStart} ${baseline}H${floorEnd}l${depth} ${-lift}H${floorStart + depth}Z`"
                    class="floor"
                />
                <path
                    v-for="tick in ticks"
                    :key="tick.id"
                    :d="`M${tick.center} ${baseline}l${depth} ${-lift}`"
                    class="floor-rule"
                />
                <path v-if="current" :d="`M${current.center} 28V${baseline}`" class="now-rule" />
                <g v-for="bar in bars" :key="bar.id" class="iso-column" :transform="`translate(${bar.x} ${baseline})`">
                    <title>
                        {{ bar.label }} · {{ actualLabel }} {{ bar.actualValue ?? missingLabel }} · {{ plannedLabel }}
                        {{ bar.plannedValue ?? missingLabel }}{{ bar.event ? ` · ${bar.event}` : '' }}
                    </title>
                    <template v-if="bar.actual">
                        <path :d="`M0 0h${face}v${-bar.actual}H0Z`" class="front" />
                        <path :d="`M${face} 0l${depth} ${-lift}v${-bar.actual}l${-depth} ${lift}Z`" class="side" />
                        <path
                            :d="`M0 ${-bar.actual}h${face}l${depth} ${-lift}H${depth}Z`"
                            :class="bar.event ? 'event-top' : 'top'"
                        />
                    </template>
                    <path
                        v-if="bar.planned"
                        :d="`M0 ${-bar.actual}v${-bar.planned}l${depth} ${-lift}h${face}v${bar.planned}l${-depth} ${lift}H0l${depth} ${-lift}v${-bar.planned}m${-depth} ${lift}h${face}v${bar.planned}m0 ${-bar.planned}l${depth} ${-lift}`"
                        :fill="bar.actual ? `url(#${hatch})` : 'none'"
                        class="planned"
                    />
                    <path
                        v-else-if="!bar.actual && !bar.missing"
                        :d="`M0 0h${face}l${depth} ${-lift}H${depth}Z`"
                        class="zero"
                    />
                    <path v-if="bar.missing" d="M1 -7l5 5m0 -5l-5 5" class="missing" />
                    <circle
                        v-if="bar.event && !bar.actual"
                        :cx="face / 2"
                        :cy="-bar.planned - lift - 4"
                        r="2.5"
                        class="event-top"
                    />
                </g>
                <path :d="`M${floorStart} ${baseline}H${floorEnd}`" class="axis" />
                <g v-for="tick in ticks" :key="tick.id" class="axis-tick">
                    <path :d="`M${tick.center} ${baseline}v4`" />
                    <text :x="tick.center" :y="baseline + 18" text-anchor="middle">{{ tick.tickLabel }}</text>
                </g>
                <g v-if="current">
                    <circle :cx="current.center" :cy="baseline" r="7.5" class="now-halo" />
                    <circle :cx="current.center" :cy="baseline" r="3.5" class="now-point" />
                </g>
            </svg>
        </div>
    </ChartFrame>
</template>

<style scoped>
.isometric-chart {
    container-type: inline-size;
    --_iso-edge: var(--zj-iso-edge, #666f6c);
    --_iso-accent: var(--zj-chart-current-accent, #d3e778);
}
.iso-key {
    inline-size: 8px;
    block-size: 8px;
    border: 1px solid var(--zj-chart-planned-edge, #646d69);
    background: var(--zj-iso-front, #a1aaa6);
}
.planned-key {
    border-style: dashed;
    background: transparent;
}
.event-key {
    background: var(--zj-chart-time-event, #ad6152);
}
.now-key {
    inline-size: 1px;
    block-size: 10px;
    background: var(--zj-chart-time-ink, #22272a);
}
.iso-plot {
    position: relative;
    padding-block-start: 8px;
    border-radius: var(--zj-radius, 10px);
    background: var(--zj-chart-reference-surface, #f2f4f5);
}
.iso-plot svg {
    display: block;
    inline-size: 100%;
}
.floor {
    fill: var(--zj-iso-floor, #afb5b2);
    stroke: var(--_iso-edge);
}
.floor-rule,
.axis,
.axis-tick path {
    fill: none;
    stroke: var(--_iso-edge);
}
.front {
    fill: var(--zj-iso-front, #a1aaa6);
}
.side {
    fill: var(--zj-iso-side, #7b8581);
}
.top {
    fill: var(--zj-iso-top, #b8c1bc);
}
.event-top {
    fill: var(--zj-chart-time-event, #ad6152);
}
.iso-column path {
    stroke: var(--_iso-edge);
    stroke-width: 0.75;
    stroke-linejoin: round;
}
.iso-column .planned {
    stroke: var(--zj-chart-planned-edge, #646d69);
    stroke-dasharray: 2 1.5;
}
.hatch-line {
    stroke: var(--_iso-edge);
    stroke-width: 0.75;
}
.iso-column .zero {
    fill: var(--zj-iso-top, #b8c1bc);
}
.iso-column .missing {
    stroke: var(--zj-chart-time-event, #ad6152);
}
.axis-tick text {
    fill: var(--_chart-muted);
    font-size: 11px;
}
.now-rule {
    fill: none;
    stroke: var(--zj-chart-time-ink, #22272a);
    stroke-dasharray: 2.5 2.5;
}
.now-halo {
    fill: var(--_iso-accent);
    opacity: 0.52;
}
.now-point {
    fill: var(--_iso-accent);
    stroke: #69763c;
}
.now-marker {
    position: absolute;
    inset-block-start: 6px;
    margin-left: 4px;
    max-inline-size: calc(50% - 4px);
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
    border-radius: 10px;
    background: var(--zj-chart-time-label-surface, var(--zj-chart-time-ink, #22272a));
    color: var(--zj-chart-time-label-ink, #f3f5f4);
    font-size: 10px;
    line-height: 14px;
    white-space: nowrap;
}
.now-marker.is-end {
    margin-left: -4px;
    transform: translateX(-100%);
}
.now-marker span {
    overflow: hidden;
    text-overflow: ellipsis;
}
.now-marker::before {
    flex: none;
    content: '';
    inline-size: 5px;
    block-size: 5px;
    border-radius: 50%;
    background: var(--_iso-accent);
}
@container (max-width: 620px) {
    .axis-tick text {
        font-size: 16px;
    }
}
@container (max-width: 460px) {
    .axis-tick text {
        font-size: 22px;
    }
}
@media (forced-colors: active) {
    .iso-plot svg,
    .iso-key,
    .now-key {
        forced-color-adjust: none;
    }
    .iso-key {
        border-color: CanvasText;
    }
    .iso-key,
    .now-key {
        background: CanvasText;
    }
    .planned-key {
        background: Canvas;
    }
    .event-key {
        background: Highlight;
    }
    .floor,
    .front,
    .top,
    .iso-column .zero {
        fill: Canvas;
    }
    .side,
    .axis-tick text {
        fill: CanvasText;
    }
    .event-top {
        fill: Highlight;
    }
    .floor,
    .floor-rule,
    .axis,
    .axis-tick path,
    .iso-column path,
    .iso-column .planned,
    .now-rule,
    .hatch-line {
        stroke: CanvasText;
    }
    .now-marker {
        forced-color-adjust: none;
        background: CanvasText;
        color: Canvas;
    }
    .now-marker::before,
    .now-point {
        background: Highlight;
        fill: Highlight;
    }
}
</style>
