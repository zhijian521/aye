<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import type { PricePoint } from '../../../contracts/economy'
import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { Button, Dialog, IconButton, Pagination, SegmentedControl, SurfacePanel, vTooltip } from '../../../ui'
import { PencilIcon, TrashIcon } from '../../../ui/icons'
import { today, validName } from '../earnings/earnings-ledger'
import { marketAmount, marketLabel, pastDays, priceChange, type MarketSeries } from './market'
import MarketIcon from './MarketIcon.vue'

const props = defineProps<{ row: MarketSeries }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{
    record: []
    edit: [p: PricePoint]
    remove: [p: PricePoint]
    icon: []
    quick: []
    forget: []
}>()
const period = ref('14')
const page = ref(1)
const size = 5
const gradientId = useId()
const pages = computed(() => Math.ceil(props.row.history.length / size))
const rows = computed(() => props.row.history.slice((page.value - 1) * size, page.value * size))
watch(pages, (count) => {
    page.value = Math.max(1, Math.min(page.value, count))
})
const options = computed(() =>
    ['7', '14', 'all'].map((value) => ({
        value,
        label: value === 'all' ? t('fantasy.market.all') : t('fantasy.market.days', { count: value }),
    })),
)
const chart = computed(() => {
    const history = props.row.history
    const data = pastDays(history, period.value === 'all' ? '' : today(1 - Number(period.value)))
    if (!data.length) return
    let min = data[0].amount,
        max = min,
        total = 0n
    for (const p of data) {
        min = Math.min(min, p.amount)
        max = Math.max(max, p.amount)
        total += BigInt(p.amount)
    }
    const mean = Number((total + BigInt(Math.floor(data.length / 2))) / BigInt(data.length))
    const start = Date.parse(data[0].day)
    const span = Date.parse(data.at(-1)!.day) - start
    const dots = data.map((p) => ({
        x: span ? 8 + (544 * (Date.parse(p.day) - start)) / span : 280,
        y: min === max ? 51 : 94 - (86 * (p.amount - min)) / (max - min),
        label: p.day + ' · ' + marketAmount(p.amount, p.currency),
        day: p.day,
    }))
    const stats = [
        ['minimum', min],
        ['maximum', max],
        ['mean', mean],
    ] as const
    return {
        dots,
        points: dots.map((p) => p.x + ',' + p.y).join(' '),
        stats,
        start: data[0].day,
        end: data.at(-1)!.day,
    }
})
</script>

<template>
    <Dialog
        v-model:open="open"
        size="lg"
        class="market-history"
        :close-label="t('common.closeDialog')"
        :title="t('fantasy.market.historyOf', { name: row.item.name })"
        :description="marketLabel(row.item)"
    >
        <template #icon><MarketIcon :name="row.item.name" :icon-id="row.item.iconId" /></template>
        <SurfacePanel v-if="row.latest" class="chart" variant="quiet">
            <header>
                <span>{{ marketAmount(row.latest.amount, row.item.currency) }}</span>
                <small>{{ priceChange(row) }}</small>
                <SegmentedControl v-model="period" :label="t('fantasy.market.trend')" :options="options" />
            </header>
            <template v-if="chart">
                <svg viewBox="0 0 560 104" role="img" :aria-label="t('fantasy.market.daily')">
                    <defs>
                        <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
                            <stop stop-color="currentColor" stop-opacity=".2" />
                            <stop offset="1" stop-color="currentColor" stop-opacity="0" />
                        </linearGradient>
                    </defs>
                    <path d="M8 8H552M8 51H552M8 94H552" stroke="var(--zj-border)" stroke-dasharray="4 4" />
                    <template v-if="chart.dots.length > 1">
                        <polygon :points="'8,103 ' + chart.points + ' 552,103'" :fill="'url(#' + gradientId + ')'" />
                        <polyline
                            :points="chart.points"
                            stroke="currentColor"
                            stroke-width="2"
                            stroke-linejoin="round"
                            fill="none"
                        />
                    </template>
                    <circle
                        v-for="point in chart.dots"
                        :key="point.day"
                        :cx="point.x"
                        :cy="point.y"
                        :r="chart.dots.length > 45 ? 1.6 : 3.6"
                        stroke="currentColor"
                        stroke-width="1.8"
                        fill="var(--zj-dialog-surface)"
                    >
                        <title>{{ point.label }}</title>
                    </circle>
                </svg>
                <div class="dates">
                    <span>{{ chart.start }}</span><span v-if="chart.start !== chart.end">{{ chart.end }}</span>
                </div>
                <div class="stats">
                    <span v-for="[key, value] in chart.stats" :key="key"
                        >{{ t(`fantasy.market.${key}`) }} {{ marketAmount(value, row.item.currency, true) }}</span
                    >
                </div>
            </template>
            <p v-else>{{ t('fantasy.market.noPeriod') }}</p>
        </SurfacePanel>
        <header class="records">
            <span>{{ t('fantasy.market.points', { count: row.history.length }) }}</span>
            <Pagination
                v-if="pages > 1"
                v-model="page"
                size="sm"
                :label="t('fantasy.market.history')"
                :page-count="pages"
                v-bind="paginationLabels"
            />
        </header>
        <ul v-if="rows.length" :aria-label="t('fantasy.market.history')">
            <li v-for="point in rows" :key="point.id">
                <span>{{ point.day }} {{ point.time }}</span>
                <span>{{ marketAmount(point.amount, point.currency) }}</span>
                <small>{{ point.note }}</small>
                <IconButton
                    :icon="PencilIcon"
                    :label="t('fantasy.market.correct')"
                    v-tooltip="t('fantasy.market.correct')"
                    size="sm"
                    @click="emit('edit', point)"
                />
                <IconButton
                    :icon="TrashIcon"
                    :label="t('fantasy.market.delete')"
                    v-tooltip="t('fantasy.market.delete')"
                    size="sm"
                    @click="emit('remove', point)"
                />
            </li>
        </ul>
        <p v-else>{{ t('fantasy.market.noPrice') }}</p>
        <template #footer>
            <Button @click="emit('icon')">{{ t('fantasy.market.pickIcon') }}</Button>
            <Button v-if="!row.latest && row.registered" variant="ghost" @click="emit('forget')">{{
                t('fantasy.market.forget')
            }}</Button>
            <span class="space" />
            <Button
                v-if="row.latest && row.item.currency === 'coin' && validName(row.item.name)"
                @click="emit('quick')"
                >{{ t('fantasy.market.quick') }}</Button
            >
            <Button variant="primary" @click="emit('record')">{{ t('fantasy.market.record') }}</Button>
        </template>
    </Dialog>
</template>

<style scoped>
.market-history.is-lg {
    --_dialog-width: 45rem;
}
.chart {
    --zj-panel-padding: 12px 16px;
}
.chart svg {
    display: block;
    color: var(--zj-control-on);
    width: 100%;
    margin-block: 12px 4px;
}
header,
.dates,
.stats {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
}
.chart header {
    font-size: var(--zj-text-heading);
}
.chart header small {
    margin-inline-end: auto;
}
.stats,
.dates,
small {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.stats {
    color: var(--zj-ink);
    margin-top: 10px;
}
.records {
    margin: 12px 0 6px;
    font-size: var(--zj-text-control);
}
ul {
    list-style: none;
    padding: 0;
    margin: 0;
}
li {
    display: grid;
    grid-template-columns: minmax(132px, 1fr) minmax(94px, 1fr) minmax(0, 1.2fr) auto auto;
    align-items: center;
    gap: 7px;
    border-top: 1px solid var(--zj-border);
    padding: 6px 0;
    overflow-wrap: anywhere;
    font-size: var(--zj-text-control);
    font-variant-numeric: tabular-nums;
}
.records .zj-pagination {
    flex: 1 1 305px;
    --zj-pagination-align: end;
}
.market-history :deep(.zj-dialog-footer) {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}
.space {
    flex: 1;
}
</style>
