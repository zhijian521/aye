<script setup lang="ts">
import { computed, ref } from 'vue'
import type { TodoArchiveStats } from '../../contracts/project-todos'
import { activeLocale, t } from '../../localization'
import { MetricCard, SurfacePanel, ZhijianIcons } from '../../ui'

const props = defineProps<{ stats?: TodoArchiveStats; loading: boolean }>()
const month = defineModel<string>('month', { required: true })
const project = defineModel<string>('project', { required: true })
const hover = ref('')
const focus = ref('')
const months = computed(() => [...(props.stats?.months ?? [])].reverse())
const step = computed(() => Math.max(1, Math.ceil(Math.max(0, ...months.value.map((item) => item.count)) / 40)))
const highlighted = computed(() =>
    months.value.find((item) => item.month === (hover.value || focus.value || month.value)),
)
const years = computed(() => [...new Set(months.value.map((item) => item.month.slice(0, 4)))])
const number = computed(
    () => new Intl.NumberFormat(activeLocale.value, { notation: 'compact', maximumFractionDigits: 1 }),
)
const projects = computed(() => props.stats?.projects ?? [])
const remainder = computed(() => (props.stats?.total ?? 0) - projects.value.reduce((sum, row) => sum + row.count, 0))
const largest = computed(() => Math.max(1, remainder.value, ...projects.value.map((row) => row.count)))
const emptyLabel = computed(() => t(props.loading ? 'todos.archiveLoading' : 'todos.archiveNoStats'))
</script>

<template>
    <SurfacePanel as="section" class="archive-summary" :aria-label="t('todos.archiveOverview')" :aria-busy="loading">
        <div class="metric">
            <MetricCard
                variant="plain"
                :label="t('todos.archiveCumulative')"
                :title="stats ? String(stats.total) : undefined"
                :value="stats ? number.format(stats.total) : '—'"
                :unit="stats ? t('todos.archiveUnit') : undefined"
            />
            <small v-if="years.length">{{ years.length === 1 ? years[0] : years[0] + ' – ' + years.at(-1) }}</small>
        </div>

        <div v-if="months.length" class="series">
            <header>
                <span>{{ t('todos.archiveMonthly') }}</span>
                <span v-if="highlighted"
                    >{{ highlighted.month }} · {{ t('todos.archiveCount', { count: highlighted.count }) }}</span
                >
                <span v-else>{{
                    step === 1 ? t('todos.archiveSingleDot') : t('todos.archiveScale', { count: step })
                }}</span>
            </header>
            <ol :aria-label="t('todos.archiveMonthly')">
                <li v-for="(item, index) in months" :key="item.month">
                    <button
                        type="button"
                        :aria-pressed="month === item.month"
                        :aria-label="item.month + ' · ' + item.count"
                        @mouseenter="hover = item.month"
                        @mouseleave="hover = ''"
                        @focus="focus = item.month"
                        @blur="focus = ''"
                        @click="month = month === item.month ? '' : item.month"
                    >
                        <svg viewBox="0 0 32 80" aria-hidden="true">
                            <circle
                                v-for="n in 40"
                                :key="n"
                                :cx="4 + ((n - 1) % 4) * 8"
                                :cy="76 - Math.floor((n - 1) / 4) * 8"
                                r="2.7"
                                :class="{ filled: (n - 1) * step < item.count }"
                            />
                        </svg>
                        <span class="tick">{{ item.month.slice(5) }}</span>
                        <small v-if="years.length > 1" class="year">
                            {{
                                months[index - 1]?.month.slice(0, 4) === item.month.slice(0, 4)
                                    ? ''
                                    : '’' + item.month.slice(2, 4)
                            }}
                        </small>
                    </button>
                </li>
            </ol>
        </div>
        <small v-else class="empty">{{ emptyLabel }}</small>

        <ol v-if="projects.length || remainder > 0" class="legend" :aria-label="t('todos.archiveByProject')">
            <li v-for="(item, index) in projects" :key="item.id" :style="{ '--tone': 'var(--project-' + index + ')' }">
                <button
                    type="button"
                    :aria-pressed="project === item.id"
                    :title="item.title + ' · ' + item.count"
                    @click="project = project === item.id ? '' : item.id"
                >
                    <ZhijianIcons.CheckIcon v-if="project === item.id" aria-hidden="true" /><i v-else />
                    <span>{{ item.title }}</span>
                    <span class="track" aria-hidden="true"
                        ><i :style="{ width: (item.count / largest) * 100 + '%' }"
                    /></span>
                    <span>{{ item.count }}</span>
                </button>
            </li>
            <li v-if="remainder > 0" class="other">
                <i /><span>{{ t('todos.archiveOthers') }}</span>
                <span class="track" aria-hidden="true"
                    ><i :style="{ width: (remainder / largest) * 100 + '%' }"
                /></span>
                <span>{{ remainder }}</span>
            </li>
        </ol>
        <small v-else-if="months.length" class="empty">{{ emptyLabel }}</small>
    </SurfacePanel>
</template>

<style scoped>
.archive-summary {
    --space: clamp(12px, 2vw, 28px);
    --zj-panel-padding: clamp(10px, 1.6dvh, 16px) var(--space);
    --zj-metric-number-size: clamp(36px, 4vw, 52px);
    --zj-metric-plain-ink: var(--zj-display-ink);
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(98px, 0.9fr) minmax(0, 3.6fr) minmax(190px, 2.3fr);
    gap: var(--space);
    block-size: clamp(150px, 21dvh, 172px);
}
.metric {
    align-self: center;
    min-inline-size: 0;
    display: grid;
    gap: 9px;
}
small,
header,
.series button {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
}
.empty {
    place-self: center;
}
.metric + .empty:last-child {
    grid-column: 2 / -1;
}
.year {
    font-size: var(--zj-text-fine);
    line-height: 1;
    height: 1em;
}
ol {
    padding: 0;
    margin: 0;
    min-inline-size: 0;
    list-style: none;
}
button {
    font: inherit;
    color: inherit;
    border: 0;
    background: transparent;
    padding: 0;
    border-radius: 6px;
}
button:focus-visible {
    outline-offset: -2px;
}
button:hover,
button[aria-pressed='true'] {
    background: var(--zj-row-hover);
}
.series,
.legend {
    min-block-size: 0;
    min-inline-size: 0;
    padding-inline-start: var(--space);
    border-inline-start: 1px solid var(--zj-border);
}
.series {
    display: flex;
    flex-direction: column;
    gap: 6px;
}
header {
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 6px;
    padding-inline: 4px;
}
.series ol {
    display: flex;
    min-block-size: 0;
    flex: 1;
    overflow-x: auto;
    justify-content: safe center;
}
.series li {
    flex: 1 0 23px;
    max-inline-size: 60px;
    min-block-size: 0;
}
.series button {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    justify-items: center;
    gap: 4px;
    inline-size: 100%;
    block-size: 100%;
    padding-block: 3px;
}
.series svg {
    min-block-size: 0;
    inline-size: 82%;
    block-size: 100%;
    max-inline-size: 30px;
}
.series circle {
    fill: var(--zj-control-track);
}
.series .filled {
    fill: var(--project-0);
}
.series [aria-pressed='true'] .tick {
    text-decoration: underline;
    text-underline-offset: 2px;
}
.legend {
    overflow-y: auto;
    align-self: center;
    max-block-size: min(100%, 125px);
    align-content: safe center;
}
.legend button,
.other {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr) minmax(0, 1.5fr) minmax(2em, auto);
    gap: 7px;
    align-items: center;
    padding: 3px 5px;
    text-align: end;
    width: 100%;
    font-size: var(--zj-text-control);
    min-block-size: 25px;
}
.legend span:first-of-type {
    text-align: start;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.legend i {
    background: var(--tone, var(--zj-control-off));
    border-radius: 3px;
}
.legend :not(.track) > i {
    inline-size: 8px;
    block-size: 8px;
    justify-self: center;
}
.legend svg {
    width: 12px;
    height: 12px;
}
.track {
    height: 6px;
    background: var(--zj-control-track);
    border-radius: 3px;
}
.track i {
    display: block;
    height: 100%;
    min-width: 2px;
}
@media (max-width: 1000px) {
    .archive-summary {
        --space: 12px;
        grid-template-columns: 84px minmax(0, 1fr) minmax(165px, 0.65fr);
    }
    .series button {
        font-size: var(--zj-text-fine);
    }
    .legend button,
    .other {
        grid-template-columns: 12px minmax(0, 1.45fr) minmax(0, 1fr) auto;
        font-size: var(--zj-text-caption);
        gap: 4px;
        padding-inline: 2px;
    }
}
@media (max-height: 730px) {
    .legend {
        max-block-size: min(100%, 115px);
    }
    .legend button,
    .other {
        min-block-size: 23px;
        padding-block: 2px;
    }
}
@media (max-width: 665px) {
    .archive-summary {
        grid-template-columns: 84px minmax(0, 1fr);
        grid-template-rows: 120px auto;
        block-size: auto;
    }
    .metric + .empty:last-child {
        grid-column: 2;
    }
    .legend {
        grid-column: 1 / -1;
        max-block-size: 100px;
        padding: 0;
        border: 0;
    }
}
</style>
