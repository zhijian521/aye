<script setup lang="ts">
import { computed } from 'vue'
import { t, formatDateKey } from '../../../localization'
import { habitAmount, habitUnitLabel, type HabitUnit, type weeklyTotals } from './habits'
import { SurfacePanel } from '../../../ui'
const props = defineProps<{
    weeks: ReturnType<typeof weeklyTotals>
    unit: HabitUnit
    eyebrow: string
    title: string
    stats: { label: string; value: number; unit: string }[]
}>()
const peak = computed(() => Math.max(1, ...props.weeks.map((week) => week.amount)))
const label = computed(() => t('habits.weekly', { unit: habitUnitLabel(props.unit) }))
function range(week: (typeof props.weeks)[number]) {
    return formatDateKey(week.start) + ' – ' + formatDateKey(week.end) + ' · ' + habitAmount(props.unit, week.amount)
}
</script>
<template>
    <SurfacePanel class="plan-banner">
        <svg class="ag-scene" viewBox="0 0 500 152" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
            <defs>
                <linearGradient id="ag-haze" x1="0" x2="1">
                    <stop stop-color="white" stop-opacity="0" />
                    <stop offset=".38" stop-color="white" />
                </linearGradient>
                <mask id="ag-fade"><rect width="500" height="152" fill="url(#ag-haze)" /></mask>
                <g id="ag-pine">
                    <path
                        d="M0 0 -6 14 -3 13 -10 23 -5 22 -13 34 -6 32 -16 45 -2 42 -2 49 2 49 2 42 16 45 6 32 13 34 5 22 10 23 3 13 6 14Z"
                    />
                </g>
            </defs>
            <g mask="url(#ag-fade)">
                <circle cx="343" cy="58" r="32" fill="var(--sun)" />
                <path d="M-2 83Q71 48 142 84L236 39 274 58 306 50 386 78 465 28 522 39V152H0" fill="var(--far)" />
                <path
                    d="M0 90Q82 110 162 72L180 75 231 51 291 83 328 81 420 51 503 84V153H0"
                    fill="var(--hill)"
                    opacity=".65"
                />
                <path d="M0 106Q88 68 186 93T363 85Q451 45 510 53V160H0" fill="var(--hill)" />
                <path d="M0 87Q104 73 184 106T365 118Q446 114 510 75V153H0" fill="var(--forest)" />
                <path
                    d="M193 153Q214 136 308 125T316 104Q295 100 316 95Q299 100 324 103Q404 112 318 125Q263 135 250 153Z"
                    fill="var(--water)"
                />
                <g fill="var(--forest)">
                    <use href="#ag-pine" transform="translate(407 74) scale(.83)" />
                    <use href="#ag-pine" transform="translate(427 52) scale(1.26)" />
                    <use href="#ag-pine" transform="translate(449 68) scale(.8)" />
                    <use href="#ag-pine" transform="translate(465 30) scale(1.6)" />
                    <use href="#ag-pine" transform="translate(491 49) scale(1.1)" />
                    <use href="#ag-pine" transform="translate(182 72) scale(.73)" />
                    <use href="#ag-pine" transform="translate(203 62) scale(1.12)" />
                    <use href="#ag-pine" transform="translate(222 85) scale(.66)" />
                </g>
                <path
                    d="M256 25q5-1 8 4 3-6 9-6m4 12q4 0 6 3 2-5 7-5"
                    fill="none"
                    stroke="var(--forest)"
                    stroke-width="1.5"
                    stroke-linecap="round"
                />
            </g>
        </svg>
        <div class="caption">
            <div class="eyebrow">
                <h2 :title="title">{{ title }}</h2>
                <span>{{ eyebrow }}</span>
            </div>
            <dl>
                <div v-for="item in stats" :key="item.label">
                    <dt>{{ item.label }}</dt>
                    <dd>
                        {{ item.value }} <small>{{ item.unit }}</small>
                    </dd>
                </div>
            </dl>
        </div>
        <figure :aria-label="label">
            <figcaption>{{ label }}</figcaption>
            <ol>
                <li v-for="(week, i) in weeks" :key="week.start" :title="range(week)" :aria-label="range(week)">
                    <span class="value">{{ week.amount }}</span>
                    <span class="track"><i :style="{ height: (week.amount / peak) * 100 + '%' }" /></span>
                    <time :datetime="week.start">{{
                        i === weeks.length - 1
                            ? t('habits.thisWeek')
                            : Number(week.start.slice(5, 7)) + '/' + Number(week.start.slice(8))
                    }}</time>
                </li>
            </ol>
        </figure>
    </SurfacePanel>
</template>
<style scoped>
.plan-banner {
    --zj-panel-padding: 18px clamp(18px, 3cqi, 38px);
    --tone: var(--zj-button-primary-surface);
    --forest: color-mix(in srgb, var(--tone) 75%, var(--zj-surface));
    --hill: color-mix(in srgb, var(--tone) 49%, var(--zj-surface));
    --far: color-mix(in srgb, var(--tone) 30%, var(--zj-surface));
    --sun: color-mix(in srgb, #ffc562 83%, var(--zj-surface));
    --water: color-mix(in srgb, #ffefcb 80%, var(--zj-surface));
    --zj-panel-background: linear-gradient(
        110deg,
        color-mix(in srgb, var(--tone) 9%, var(--zj-surface)),
        color-mix(in srgb, var(--tone) 16%, var(--zj-surface))
    );
    overflow: hidden;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(300px, 42%);
    gap: clamp(20px, 4cqi, 60px);
    align-items: center;
    min-block-size: clamp(126px, 15cqi, 158px);
}
.ag-scene {
    position: absolute;
    inset: auto 34% 0 auto;
    height: 100%;
    width: 37%;
    opacity: 0.39;
    max-height: 165px;
    mask-image: linear-gradient(to right, transparent, black 45%, black 61%, transparent 92%);
    pointer-events: none;
}
.caption {
    position: relative;
    min-width: 0;
}
.eyebrow,
dl {
    display: flex;
    align-items: center;
    gap: 14px;
}
.eyebrow {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.eyebrow span {
    flex: none;
}
h2 {
    font-weight: 400;
    font-size: var(--zj-text-subtitle, 16px);
    color: var(--zj-ink);
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
dl {
    margin: 16px 0 0;
    gap: 0;
    align-items: start;
}
dl div {
    min-width: 0;
    padding-inline: clamp(14px, 2.5cqi, 42px);
    border-inline-start: 1px solid var(--zj-border);
}
dl div:first-child {
    border: 0;
    padding-inline-start: 0;
}
dl div:last-child {
    padding-inline-end: 0;
}
dt,
small {
    color: var(--zj-muted);
    font-size: var(--zj-text-control);
}
dd {
    margin: 3px 0 0;
    font-size: clamp(25px, 3.1cqi, 36px);
    line-height: 1.2;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
}
small {
    white-space: nowrap;
}
figure {
    position: relative;
    margin: 0;
    min-width: 0;
    display: grid;
    gap: 7px;
    --accent: color-mix(in srgb, var(--tone) 84%, var(--zj-ink));
}
figcaption {
    font-size: var(--zj-text-control);
    color: var(--zj-ink);
}
ol {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    margin: 0;
    list-style: none;
    padding: 0;
}
li {
    display: grid;
    justify-items: center;
    gap: 4px;
    min-width: 0;
    font-size: var(--zj-text-fine, 11px);
    font-variant-numeric: tabular-nums;
    color: var(--zj-muted);
}
.track {
    height: clamp(32px, 4.5cqi, 54px);
    width: clamp(10px, 1.6cqi, 21px);
    display: flex;
    align-items: flex-end;
    border-radius: 5px;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.track i {
    width: 100%;
    border-radius: inherit;
    background: color-mix(in srgb, var(--accent) 58%, transparent);
}
.value {
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--zj-ink);
}
li:last-child time,
li:hover time {
    color: var(--accent);
}
li:last-child i,
li:hover i {
    background: var(--accent);
}
li:last-child .track {
    outline: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
    outline-offset: 1px;
}
@media (max-height: 760px) {
    .plan-banner {
        --zj-panel-padding: 11px 22px;
        min-block-size: 0;
    }
    .track {
        height: 26px;
    }
    figure,
    li {
        gap: 3px;
    }
    dl {
        margin-top: 9px;
    }
}
@container plans (max-width:800px) {
    dl div {
        padding-inline: 12px;
    }
    .ag-scene {
        opacity: 0.22;
    }
}
@container plans (max-width:670px) {
    .plan-banner {
        grid-template-columns: minmax(0, 1fr);
        gap: 14px;
    }
    .ag-scene {
        display: none;
    }
}
</style>
