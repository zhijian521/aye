<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { activeLocale, t } from '../../../localization'
import { vTooltip } from '../../../ui'
import { ChartLineIcon } from '../../../ui/icons'
import { clockLabel, coinText } from '../earnings/ledger-report'
import { overviewCoins, type OverviewTrendData, type Period } from './overview'
import { trendScale } from './trend-scale'

const props = defineProps<{ trend: OverviewTrendData; period: Period }>()
const hover = ref('')
const pinned = ref('')
const current = computed(() => props.trend.days.find((row) => row.day === (hover.value || pinned.value)))
watch([() => props.period, () => props.trend.days.at(-1)?.day], () => {
    pinned.value = hover.value = ''
})
const count = computed(() => props.trend.days.length)
function showLabel(i: number) {
    const last = count.value - 1
    const labels = props.trend.days[0].label.length > 6 ? 3 : count.value <= 7 ? 7 : 5
    if (count.value <= labels) return true
    return Array.from({ length: labels }, (_, n) => Math.round((last * n) / (labels - 1))).includes(i)
}
function move(event: KeyboardEvent, step: number) {
    const button = event.currentTarget as HTMLButtonElement
    const next = step > 0 ? button.nextElementSibling : button.previousElementSibling
    if (next instanceof HTMLButtonElement) next.focus()
}
const chart = computed(() => {
    const days = props.trend.days
    const amounts = days.flatMap((row) => [Number(row.net), Number(row.quick)])
    const largest = Math.max(...amounts.map(Math.abs))
    const units =
        activeLocale.value === 'en-US'
            ? ([
                  [1e12, 'T'],
                  [1e9, 'B'],
                  [1e6, 'M'],
                  [1e3, 'K'],
              ] as const)
            : ([
                  [1e12, '万亿'],
                  [1e8, '亿'],
                  [1e4, '万'],
              ] as const)
    const [divisor, unit] = units.find(([n]) => largest >= n) ?? [1, t('fantasy.panorama.coins')]
    const money = trendScale(amounts.map((n) => n / divisor))
    const hours = days.some((row) => row.seconds >= 3600)
    const seconds = hours ? 3600 : 60
    const time = trendScale(days.map((row) => row.seconds / seconds))
    const ticks = money.ticks.map((value, index) => ({ value, duration: time.ticks[index], y: index * 25 }))
    const series = [
        {
            key: 'net',
            label: t('fantasy.panorama.revenue'),
            values: days.map((row) => money.y(Number(row.net) / divisor)),
        },
        {
            key: 'quick',
            label: t('fantasy.desk.quick'),
            values: days.map((row) => money.y(Number(row.quick) / divisor)),
        },
        { key: 'seconds', label: t('fantasy.ledger.hours'), values: days.map((row) => time.y(row.seconds / seconds)) },
    ] as const
    return {
        ticks,
        unit,
        timeUnit: t(hours ? 'fantasy.panorama.hours' : 'fantasy.panorama.minutes'),
        lines: series.map((line, index) => ({
            zero: line.key === 'seconds' ? time.y(0) : money.y(0),
            x: 10 + index * 40,
            ...line,
            // 每段保持在两端数值之间，不引入额外峰谷。
            path: line.values
                .map((y, i) =>
                    i ? `C${i * 100 - 55} ${line.values[i - 1]} ${i * 100 - 45} ${y} ${i * 100} ${y}` : 'M0 ' + y,
                )
                .join(' '),
        })),
    }
})
function description(row: OverviewTrendData['days'][number]) {
    return [
        row.day,
        ...chart.value.lines.map(
            ({ label, key }) => label + ' ' + (key === 'seconds' ? clockLabel(row.seconds, true) : coinText(row[key])),
        ),
    ].join(' · ')
}
</script>

<template>
    <div class="trend">
        <header>
            <h2><ChartLineIcon class="zj-icon" />{{ t('fantasy.desk.trend') }}</h2>
            <span>{{ current?.day ?? t('fantasy.panorama.total') }}</span>
        </header>
        <div class="plot">
            <div
                v-for="tick in chart.ticks"
                :key="tick.y"
                class="guide"
                :class="{ zero: !tick.value }"
                :style="{ top: tick.y + '%' }"
            >
                <span>{{ tick.value }}{{ !tick.y ? chart.unit : '' }}</span>
                <span>{{ tick.duration }}{{ !tick.y ? chart.timeUnit : '' }}</span>
            </div>
            <svg
                v-if="!trend.empty"
                aria-hidden="true"
                :viewBox="'0 0 ' + count * 100 + ' 100'"
                preserveAspectRatio="none"
            >
                <template v-if="count === 1">
                    <rect
                        v-for="line in chart.lines"
                        :key="line.key"
                        :class="line.key"
                        :x="line.x - 4"
                        :y="Math.min(line.zero, line.values[0])"
                        width="8"
                        :height="Math.abs(line.values[0] - line.zero)"
                        rx="1"
                    />
                </template>
                <path
                    v-else
                    v-for="line in chart.lines"
                    :key="line.key"
                    :class="line.key"
                    :d="line.path"
                    transform="translate(50 0)"
                    fill="none"
                    stroke-width="2"
                    vector-effect="non-scaling-stroke"
                />
            </svg>
            <p v-if="trend.empty">{{ t('fantasy.panorama.empty') }}</p>
            <button
                v-for="(row, i) in trend.days"
                :key="row.day"
                type="button"
                :style="{ left: ((i + 0.5) / count) * 100 + '%', width: 100 / count + '%' }"
                :disabled="trend.empty"
                :tabindex="(pinned ? pinned === row.day : i === 0) ? 0 : -1"
                :aria-pressed="pinned === row.day"
                :aria-label="description(row)"
                v-tooltip="trend.empty ? undefined : description(row)"
                :class="{ selected: row.day === current?.day }"
                @mouseenter="!trend.empty && (hover = row.day)"
                @mouseleave="hover = ''"
                @focus="hover = row.day"
                @blur="hover = ''"
                @click="pinned = pinned === row.day ? '' : row.day"
                @keydown.esc="pinned = hover = ''"
                @keydown.left.prevent="move($event, -1)"
                @keydown.right.prevent="move($event, 1)"
            >
                <i
                    v-for="line in trend.empty || (count > 10 && row.day !== current?.day) ? [] : chart.lines"
                    :key="line.key"
                    :class="line.key"
                    :style="{ top: line.values[i] + '%', left: count === 1 ? line.x + '%' : undefined }"
                />
                <span v-if="showLabel(i)">{{ row.label }}</span>
            </button>
        </div>
        <div class="legend">
            <div v-for="line in chart.lines" :key="line.key" :class="line.key">
                <span><i />{{ line.label }}</span>
                <strong>{{
                    line.key === 'seconds'
                        ? clockLabel((current ?? trend.totals).seconds)
                        : overviewCoins((current ?? trend.totals)[line.key])
                }}</strong>
            </div>
        </div>
    </div>
</template>

<style scoped>
.trend {
    --time: var(--zj-status-warning-ink);
    display: grid;
    grid-template-rows: auto 1fr auto;
    flex: 1;
    min-width: 0;
    gap: 10px;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
    font-variant-numeric: tabular-nums;
}
.net {
    --line: var(--zj-status-success-ink);
}
.quick {
    --line: var(--zj-focus);
}
.seconds {
    --line: var(--time);
}
header,
h2,
.legend span {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
}
header {
    min-height: var(--zj-control-height-sm);
}
h2 {
    margin: 0 auto 0 0;
    color: var(--zj-ink);
    font-weight: 400;
    font-size: var(--zj-text-section);
}
.legend {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    width: min(100%, 30rem);
    justify-self: center;
    text-align: center;
    padding-block: 4px;
}
.legend > div + div {
    border-inline-start: 1px solid var(--zj-border);
}
.legend span {
    justify-content: center;
}
.legend i {
    position: relative;
    width: 20px;
    border-top: 2px solid var(--line);
}
.legend i::after {
    content: '';
    position: absolute;
    top: -1px;
    left: 50%;
    translate: -50% -50%;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--line);
}
.quick i {
    border-top-style: dashed;
}
.quick i::after {
    border-radius: 1px;
}
.seconds i {
    border-top-style: dotted;
}
.seconds i::after {
    border-radius: 0;
    rotate: 45deg;
    width: 6px;
    height: 6px;
}
strong {
    display: block;
    margin-top: 2px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-weight: 400;
    color: var(--zj-ink);
    font-size: var(--zj-text-subtitle);
}
.plot {
    position: relative;
    min-height: 78px;
    margin: 6px 40px 21px 46px;
    font-size: var(--zj-text-fine);
}
.plot svg,
.plot p {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
}
.plot p {
    margin: 0;
    display: grid;
    place-items: center;
}
rect {
    fill: var(--line);
    opacity: 0.42;
}
path {
    stroke: var(--line);
}
path.quick {
    stroke-dasharray: 6 4;
}
path.seconds {
    stroke-dasharray: 1 4;
    stroke-linecap: round;
}
.guide {
    position: absolute;
    width: 100%;
    border-top: 1px dashed var(--zj-border);
}
.guide.zero {
    border-top-style: solid;
}
.guide span {
    position: absolute;
    right: calc(100% + 8px);
    translate: 0 -50%;
    white-space: nowrap;
}
.guide span + span {
    right: auto;
    left: calc(100% + 8px);
    color: var(--time);
}
.plot button {
    position: absolute;
    height: 100%;
    translate: -50% 0;
    top: 0;
    padding: 0;
    border: 0;
    cursor: pointer;
    background: none;
    color: inherit;
    font: inherit;
}
.plot button:focus-visible {
    outline: 1px dashed var(--zj-focus);
    outline-offset: 2px;
    border-radius: var(--zj-radius);
}
.plot button:disabled {
    cursor: default;
    opacity: 1;
}
.plot button span {
    white-space: nowrap;
    position: absolute;
    top: calc(100% + 8px);
    left: 50%;
    translate: -50% 0;
}
.plot button i {
    position: absolute;
    left: 50%;
    translate: -50% -50%;
    border-radius: 50%;
    width: 8px;
    height: 8px;
    background: var(--line);
}
.plot button .quick {
    width: 6px;
    height: 6px;
    border-radius: 1px;
}
.plot button .seconds {
    width: 5px;
    height: 5px;
    border-radius: 0;
    rotate: 45deg;
}
.plot button.selected {
    color: var(--zj-ink);
}
.plot button.selected:not(:only-of-type)::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 50%;
    border-left: 1px dashed currentColor;
    opacity: 0.52;
}
.plot button.selected i {
    scale: 1.35;
    box-shadow: 0 0 0 1px var(--zj-surface);
}
@media (max-height: 740px) {
    .plot {
        min-height: 65px;
    }
    .trend {
        gap: 6px;
    }
    .legend {
        padding-block: 0;
    }
    strong {
        font-size: var(--zj-text-body);
    }
}
</style>
