<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ChartFrame from './ChartFrame.vue'
import type { TrendPoint } from './types'

const props = withDefaults(
    defineProps<{
        label: string
        points: readonly TrendPoint[]
        lineLabel: string
        barLabel: string
        categoryLabel?: string
        dataLabel?: string
        emptyLabel?: string
        missingLabel?: string
    }>(),
    { categoryLabel: '日期', missingLabel: '缺失' },
)

const series = ['line', 'bar'] as const
type Series = (typeof series)[number]
const solo = ref<Series>()
const selected = ref<number>()
const hover = ref<number>()
const labels = computed(() => ({ line: props.lineLabel, bar: props.barLabel }))
function count(value: number | null) {
    return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null
}
const rows = computed(() =>
    props.points.map((point) => {
        const line = count(point.line)
        const bar = count(point.bar)
        return {
            id: point.id,
            label: point.label,
            tick: point.tickLabel ?? point.label,
            line,
            bar,
            cells: [line, bar].map((value) => (value === null ? props.missingLabel : String(value))),
        }
    }),
)
const size = computed(() => rows.value.length)
watch(size, () => {
    selected.value = hover.value = undefined
})
const cursor = computed(() => hover.value ?? selected.value ?? size.value - 1)
const current = computed(() => rows.value[cursor.value])
const readout = computed(() =>
    current.value
        ? [current.value.label, ...series.map((key, i) => labels.value[key] + ' ' + current.value.cells[i])].join(' · ')
        : '',
)
const scale = computed(() => {
    let peak = 0
    for (const row of rows.value) {
        for (const key of series) if (!solo.value || key === solo.value) peak = Math.max(peak, row[key] ?? 0)
    }
    const divisions = Math.min(3, Math.max(1, peak))
    const unit = 10 ** Math.floor(Math.log10(Math.max(1, peak / divisions)))
    const step = Math.max(1, Math.ceil(peak / divisions / unit)) * unit
    return { max: step * divisions, ticks: Array.from({ length: divisions + 1 }, (_, i) => i * step) }
})
const percent = (value: number) => (value / scale.value.max) * 100
const position = (index: number) => ((index + 0.5) / size.value) * 100
const path = computed(() =>
    rows.value
        .map((row, i, all) => {
            if (row.line === null) return ''
            return (i && all[i - 1].line !== null ? 'L' : 'M') + position(i) + ' ' + (100 - percent(row.line))
        })
        .join(' '),
)
const ticks = computed(() => {
    const count = Math.min(size.value, size.value > 7 ? 5 : 7)
    return Array.from({ length: count }, (_, i) => Math.round((i * (size.value - 1)) / Math.max(1, count - 1)))
})
function pointAt(event: PointerEvent) {
    if (event.pointerType === 'touch') return
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    hover.value = Math.max(
        0,
        Math.min(size.value - 1, Math.floor(((event.clientX - box.left) / box.width) * size.value)),
    )
}
function choose(event: Event) {
    hover.value = undefined
    selected.value = (event.currentTarget as HTMLInputElement).valueAsNumber
}
</script>

<template>
    <ChartFrame
        class="trend-chart"
        :label="label"
        :rows="rows"
        :headers="[categoryLabel, lineLabel, barLabel]"
        :data-label="dataLabel"
        :empty-label="emptyLabel"
    >
        <template #interactive>
            <div class="legend">
                <button
                    v-for="(key, i) in series"
                    :key="key"
                    type="button"
                    :aria-label="labels[key]"
                    :aria-pressed="solo === key"
                    :class="{ muted: solo && solo !== key }"
                    @click="solo = solo === key ? undefined : key"
                >
                    <i :class="key" aria-hidden="true" />{{ labels[key] }}<span>{{ current.cells[i] }}</span>
                </button>
                <span class="date">{{ current.tick || current.label }}</span>
            </div>
            <div class="plot" :class="{ dense: size > 7 }" :style="{ '--_tick-width': 100 / ticks.length + '%' }">
                <div class="axis" aria-hidden="true">
                    <span v-for="tick in scale.ticks" :key="tick">{{ tick }}</span>
                </div>
                <div class="canvas">
                    <div class="marks" aria-hidden="true">
                        <i
                            v-for="tick in scale.ticks"
                            :key="tick"
                            class="grid"
                            :style="{ bottom: percent(tick) + '%' }"
                        />
                        <i class="guide" :style="{ left: position(cursor) + '%' }" />
                        <div v-if="solo !== 'line'" class="bars">
                            <div v-for="(row, i) in rows" :key="row.id">
                                <i
                                    v-if="row.bar !== null"
                                    :class="{ active: i === cursor }"
                                    :style="{ height: percent(row.bar) + '%' }"
                                />
                            </div>
                        </div>
                        <template v-if="solo !== 'bar'">
                            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                                <path :d="path" vector-effect="non-scaling-stroke" />
                            </svg>
                            <template v-for="(row, i) in rows" :key="row.id">
                                <i
                                    v-if="
                                        row.line !== null &&
                                        (size <= 7 ||
                                            i === cursor ||
                                            (rows[i - 1]?.line == null && rows[i + 1]?.line == null))
                                    "
                                    class="point"
                                    :class="{ active: i === cursor }"
                                    :style="{ left: position(i) + '%', bottom: percent(row.line) + '%' }"
                                />
                            </template>
                        </template>
                        <span v-for="i in ticks" :key="rows[i].id" class="tick" :style="{ left: position(i) + '%' }">{{
                            rows[i].tick
                        }}</span>
                    </div>
                    <input
                        type="range"
                        min="0"
                        :max="size - 1"
                        :value="cursor"
                        :aria-label="label"
                        :aria-valuetext="readout"
                        @pointermove="pointAt"
                        @pointerleave="hover = undefined"
                        @input="choose"
                        @change="choose"
                    />
                </div>
            </div>
        </template>
    </ChartFrame>
</template>

<style scoped>
.trend-chart {
    --_line: var(--zj-chart-current-edge);
    --_bar: var(--zj-chart-time-event);
    container-type: inline-size;
}
.legend,
button {
    display: flex;
    align-items: center;
    gap: 6px;
}
.legend {
    flex-wrap: wrap;
    gap: 4px 14px;
    font-size: var(--zj-text-caption);
}
button {
    min-height: 26px;
    padding: 0;
    background: none;
    border: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    border-radius: 3px;
}
button:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
}
button.muted i {
    opacity: 0.28;
}
button[aria-pressed='true'] {
    box-shadow: 0 2px var(--_line);
}
button:nth-child(2)[aria-pressed='true'] {
    box-shadow: 0 2px var(--_bar);
}
button span {
    font-size: var(--zj-text-subtitle);
    color: var(--zj-ink);
}
.date {
    margin-inline-start: auto;
    overflow-wrap: anywhere;
}
.line {
    position: relative;
    width: 17px;
    height: 2px;
    background: var(--_line);
}
.line::after,
.point {
    content: '';
    position: absolute;
    border-radius: 50%;
    background: var(--_line);
    width: 6px;
    height: 6px;
    transform: translate(-50%, 50%);
}
.line::after {
    left: 50%;
    bottom: 50%;
}
.bar {
    background: var(--_bar);
    width: 9px;
    height: 11px;
    border-radius: 2px 2px 0 0;
}
.plot {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 9px;
    margin: 16px 4px 22px 0;
    height: var(--_plot-height);
}
.axis {
    display: flex;
    flex-direction: column-reverse;
    justify-content: space-between;
    text-align: end;
    line-height: 0;
}
.canvas {
    position: relative;
}
.marks,
svg,
.bars,
input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
}
.grid {
    position: absolute;
    inset-inline: 0;
    border-top: 1px dashed var(--zj-chart-grid);
}
.grid:first-child {
    border-top: 1px solid var(--zj-border);
}
.guide {
    position: absolute;
    height: 100%;
    border-left: 1px dashed var(--zj-border);
}
.bars {
    display: flex;
}
.bars div {
    flex: 1;
    display: flex;
    justify-content: center;
    align-items: end;
}
.bars i {
    width: 46%;
    max-width: 24px;
    border-radius: 3px 3px 0 0;
    background: var(--_bar);
    opacity: 0.58;
}
.dense .bars i {
    width: 62%;
}
.bars .active {
    opacity: 1;
}
svg {
    overflow: visible;
    fill: none;
    stroke: var(--_line);
    stroke-width: 2;
    stroke-linejoin: round;
}
.point.active {
    width: 8px;
    height: 8px;
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--_line) 18%, transparent);
}
.tick {
    position: absolute;
    top: calc(100% + 7px);
    transform: translateX(-50%);
    max-width: var(--_tick-width);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.dense .tick:first-of-type {
    transform: translateX(-5%);
}
.dense .tick:last-of-type {
    transform: translateX(-95%);
}
input {
    margin: 0;
    opacity: 0;
    cursor: crosshair;
}
button:focus-visible,
.canvas:has(input:focus-visible) {
    outline: 2px solid var(--zj-focus);
    outline-offset: 4px;
}
@container (width < 320px) {
    .legend {
        gap: 4px 9px;
    }
    .plot:not(.dense) .tick:nth-of-type(even):not(:last-child) {
        display: none;
    }
}
@media (forced-colors: active) {
    .trend-chart {
        --_line: CanvasText;
        --_bar: Highlight;
    }
    .marks,
    .legend i {
        forced-color-adjust: none;
    }
}
</style>
