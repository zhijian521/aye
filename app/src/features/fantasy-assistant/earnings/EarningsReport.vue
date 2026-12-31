<script setup lang="ts">
import FantasySummary from '../FantasySummary.vue'
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { EarningsEntry, EarningsStore, PointCardRole, PointCardSession } from '../../../contracts/earnings'
import { activeLocale, t } from '../../../localization'
import { Button, DateTimeField, Dialog, SegmentedControl, SelectField, SurfacePanel, vTooltip } from '../../../ui'
import { ChartLineIcon, NotebookIcon, PackageIcon } from '../../../ui/icons'
import LedgerEntryPreview from './LedgerEntryPreview.vue'
import ReceiptDetails from './ReceiptDetails.vue'
import MarketIcon from '../economy/MarketIcon.vue'
import goodsIcon from '../economy/icons/goods.svg'
import clockIcon from '../economy/icons/daily.svg'
import moneyIcon from '../goals/icons/money.svg'
import cardIcon from '../goals/icons/experience.svg'
import { isEarningsMonth, numberFormat, today } from './earnings-ledger'
import {
    clockLabel,
    harvestRows,
    harvestSeries,
    ledgerCoins,
    rankHarvest,
    receiptGroups,
    reportSeries,
} from './ledger-report'

const props = defineProps<{
    store: EarningsStore
    roles: readonly PointCardRole[]
    day: string
    now: number
    liveSessions?: readonly PointCardSession[]
    timerError?: boolean
}>()
const emit = defineEmits<{ retryTimers: [] }>()
const open = defineModel<boolean>('open', { required: true })
const period = ref('7')
const role = ref('')
const month = ref(props.day.slice(0, 7))
const compare = ref(false)
const calendar = computed(() => (period.value === 'month' && isEarningsMonth(month.value) ? month.value : ''))
const metric = ref('amount')
const order = ref('amount')
const filterDay = ref('')
const filterItem = ref('')
const hover = ref('')
const grid = ref<HTMLElement>()
const detail = shallowRef<ReturnType<typeof receiptGroups>[number]>()
onUnmounted(() => {
    sequence++
})
const report = shallowRef<{ entries: EarningsEntry[]; sessions: PointCardSession[] }>()
const failed = ref(false)
const loading = ref(false)
const dayOptions = computed(() => [
    ...[7, 14, 30].map((n) => ({ value: String(n), label: t('fantasy.ledger.days', { n }) })),
    { value: 'month', label: t('fantasy.biz.calendar') },
])
const roleOptions = computed(() => [
    { value: '', label: t('fantasy.ledger.all') },
    { value: ':unassigned', label: t('fantasy.ledger.unknown') },
    ...props.roles.map(({ id, name }) => ({ value: id, label: name })),
])
const names = computed(() => new Map(props.roles.map((r) => [r.id, r.name])))
const days = computed(() => {
    if (period.value === 'month') {
        const key = calendar.value || props.day.slice(0, 7)
        const last = new Date(key + '-01T12:00:00')
        last.setMonth(last.getMonth() + 1, 0)
        return Array.from({ length: last.getDate() }, (_, i) => key + '-' + String(i + 1).padStart(2, '0'))
    }
    const end = Date.parse(props.day + 'T12:00:00')
    return Array.from({ length: Number(period.value) }, (_, i) => today(i - Number(period.value) + 1, end))
})
const inRange = computed(() =>
    (report.value?.entries ?? []).filter(
        (row) => row.occurredOn >= days.value[0] && row.occurredOn <= days.value[days.value.length - 1],
    ),
)
const rows = computed(() => harvestRows(inRange.value, role.value))
// 月查询包含跨月段以及所有活跃段。历史只取已结算记录，当月快照按 ID 覆盖。
const allSessions = computed(() => {
    const all = new Map(report.value?.sessions.map((s) => [s.id, s]))
    for (const session of props.liveSessions ?? []) all.set(session.id, session)
    return [...all.values()]
})
const sessions = computed(() => allSessions.value.filter((s) => !role.value || s.roleId === role.value))
// 计时每秒更新，逐笔分账只随账本、日期和角色变化。
const income = computed(() => harvestSeries(days.value, rows.value))
const comparisonIncome = computed(() =>
    roleOptions.value.slice(1).map((option) => ({
        option,
        daily: harvestSeries(days.value, harvestRows(inRange.value, option.value)),
    })),
)
const comparisons = computed(() =>
    comparisonIncome.value.map(({ option, daily }) => {
        const timers = allSessions.value.filter((s) => s.roleId === option.value)
        return { ...option, ...sum(reportSeries(daily, timers, props.now)) }
    }),
)
const series = computed(() => reportSeries(income.value, sessions.value, props.now))
const totals = computed(() => sum(series.value))
function sum(values: ReturnType<typeof reportSeries>) {
    return values.reduce(
        (r, d) => ({
            amount: r.amount + d.amount,
            quantity: r.quantity + d.quantity,
            seconds: r.seconds + d.seconds,
            cost: r.cost + d.cost,
        }),
        { amount: 0n, quantity: 0n, seconds: 0, cost: 0n },
    )
}
const ranked = computed(() => rankHarvest(rows.value, order.value))
const records = computed(() =>
    rows.value.filter(
        (row) =>
            (!filterDay.value || row.entry.occurredOn === filterDay.value) &&
            (!filterItem.value || (row.quantity > 0n && row.name === filterItem.value)),
    ),
)
const cards = computed(() => receiptGroups(records.value, 'item'))
watch(cards, () => grid.value?.scrollTo({ top: 0 }))
const dayText = (key: string) => key.slice(5).replace('-', '/')
const pieces = (n: bigint) => t('fantasy.ledger.pieces', { n: numberFormat.format(n) })
function clear() {
    filterDay.value = ''
    filterItem.value = ''
    hover.value = ''
}
watch([period, month, role], clear)
watch(order, () => {
    filterItem.value = ''
})

let sequence = 0
async function load() {
    const id = ++sequence
    failed.value = false
    loading.value = true
    const end = Date.parse(props.day + 'T12:00:00')
    const months = calendar.value
        ? new Set([calendar.value])
        : new Set(Array.from({ length: 30 }, (_, i) => today(-i, end).slice(0, 7)))
    try {
        const blocks = await Promise.all(
            [...months].map((month) =>
                Promise.all([
                    props.store.listMonth(month),
                    month === props.day.slice(0, 7) ? undefined : props.store.listPointCards(month),
                ]),
            ),
        )
        if (id !== sequence) return
        const entries = blocks.flatMap(([list]) => list)
        const sessions = blocks.flatMap(([, cards]) => cards?.sessions.filter((s) => s.seconds !== null) ?? [])
        report.value = { entries, sessions }
    } catch {
        if (id === sequence) failed.value = true
    } finally {
        if (id === sequence) loading.value = false
    }
}
function retry() {
    if (props.timerError) emit('retryTimers')
    if (failed.value) void load()
}
watch(
    [() => props.day, calendar],
    () => {
        clear()
        void load()
    },
    { immediate: true },
)

const chart = computed(() => {
    const biggest = Math.max(...series.value.map((d) => Number(d.amount)))
    const [divisor, label] =
        activeLocale.value === 'en-US'
            ? biggest >= 1e9
                ? [1e9, 'B']
                : biggest >= 1e6
                  ? [1e6, 'M']
                  : biggest >= 1e3
                    ? [1e3, 'K']
                    : [1, '']
            : biggest >= 1e8
              ? [1e8, '亿']
              : biggest >= 1e4
                ? [1e4, '万']
                : [1, '币']
    const unit = metric.value === 'amount' ? label : metric.value === 'hours' ? 'h' : t('fantasy.ledger.quantity')
    const data = series.value.map((d) => {
        const value =
            metric.value === 'amount'
                ? Number(d.amount) / divisor
                : metric.value === 'quantity'
                  ? Number(d.quantity)
                  : d.seconds / 3600
        const text =
            metric.value === 'amount'
                ? ledgerCoins(d.amount)
                : metric.value === 'quantity'
                  ? pieces(d.quantity)
                  : clockLabel(d.seconds)
        return { day: d.day, value, text }
    })
    const max = Math.max(...data.map((d) => d.value)) || 3
    const step = Math.max(metric.value === 'quantity' ? 1 : 0.0001, 10 ** Math.floor(Math.log10(max / 3)))
    const cap = Math.ceil(max / 3 / step) * step * 3
    const points = data.map((d, i) => ({
        ...d,
        x: ((i + 0.5) * 600) / data.length,
        y: 100 * (1 - d.value / cap),
        tick:
            data.length === 7 || i === data.length - 1 || (i % Math.ceil(data.length / 7) === 0 && i < data.length - 2),
    }))
    const path = points
        .map((p, i) => {
            if (!i) return 'M' + p.x + ' ' + p.y
            const prev = points[i - 1]
            const mid = (p.x + prev.x) / 2
            return 'C' + [mid, prev.y, mid, p.y, p.x, p.y].join(' ')
        })
        .join(' ')
    return {
        unit,
        points,
        path,
        area: path + ' L' + points[points.length - 1].x + ' 100 H' + points[0].x + ' Z',
        ticks: [3, 2, 1, 0].map((n) =>
            new Intl.NumberFormat(undefined, {
                maximumFractionDigits: 4,
                notation: cap >= 100000 ? 'compact' : 'standard',
            }).format((cap * n) / 3),
        ),
    }
})
const selected = computed(
    () =>
        chart.value.points.find((p) => p.day === (hover.value || filterDay.value || props.day)) ??
        chart.value.points.at(-1),
)
function bar(index: number) {
    const key = order.value === 'amount' ? 'amount' : 'quantity'
    return (Number(ranked.value[index][key]) * 100) / Math.max(1, Number(ranked.value[0][key])) + '%'
}

function pickComparison(value: (typeof comparisons.value)[number]['value']) {
    role.value = value
    compare.value = false
}
</script>

<template>
    <Dialog
        :close-label="t('common.closeDialog')"
        v-model:open="open"
        class="report-dialog"
        :title="t('fantasy.ledger.report')"
        size="lg"
        chrome="floating-close"
    >
        <header class="report-tools">
            <h2 aria-hidden="true">{{ t('fantasy.ledger.report') }}</h2>
            <SegmentedControl v-model="period" :label="t('fantasy.ledger.period')" :options="dayOptions" />
            <DateTimeField
                v-if="period === 'month'"
                v-model="month"
                type="month"
                :label="t('fantasy.biz.reportMonth')"
            />
            <Button
                size="sm"
                :disabled="loading || failed || !report || timerError || !liveSessions"
                @click="compare = true"
                >{{ t('fantasy.biz.compare') }}</Button
            >
            <div class="inline-select">
                <SelectField v-model="role" :label="t('fantasy.ledger.role')" :options="roleOptions" truncate />
            </div>
        </header>
        <p v-if="period === 'month' && !calendar" role="alert">{{ t('fantasy.accounts.invalidMonth') }}</p>
        <div v-else-if="failed || timerError" role="alert">
            {{ t('fantasy.ledger.retry') }} <Button @click="retry">{{ t('common.retry') }}</Button>
        </div>
        <div v-else-if="report && liveSessions" class="report" :aria-busy="loading">
            <FantasySummary class="report-summary">
                <div class="summary-stats">
                    <div class="stat">
                        <img :src="moneyIcon" alt="" />{{ t('fantasy.ledger.total')
                        }}<span class="amount">{{ ledgerCoins(totals.amount) }}</span
                        ><small>{{ dayText(days[0]) }} — {{ dayText(days[days.length - 1]) }}</small>
                    </div>
                    <div class="stat">
                        <img :src="goodsIcon" alt="" />{{
                            t(role && role !== ':unassigned' ? 'fantasy.ledger.roleCount' : 'fantasy.ledger.units')
                        }}
                        <span class="amount">{{ pieces(totals.quantity) }}</span><small>{{
                            t('fantasy.ledger.kinds', { n: ranked.length })
                        }}</small>
                    </div>
                    <div class="stat">
                        <img :src="clockIcon" alt="" />{{ t('fantasy.ledger.duration')
                        }}<span class="amount">{{ clockLabel(totals.seconds) }}</span>
                        <small
                            >{{ t('fantasy.ledger.avg') }}
                            {{ clockLabel(Math.round(totals.seconds / days.length)) }}</small
                        >
                    </div>
                    <div class="stat">
                        <img :src="cardIcon" alt="" />{{ t('fantasy.ledger.cost')
                        }}<span class="amount">{{ ledgerCoins(totals.cost) }}</span>
                        <small>{{ t('fantasy.ledger.net') }} {{ ledgerCoins(totals.amount - totals.cost) }}</small>
                    </div>
                </div>
            </FantasySummary>
            <SurfacePanel variant="quiet" class="chart-pane">
                <header>
                    <h3><ChartLineIcon class="zj-icon" />{{ t('fantasy.ledger.trend') }}</h3>
                    <SegmentedControl
                        v-model="metric"
                        :label="t('fantasy.ledger.trend')"
                        :options="[
                            { value: 'amount', label: t('fantasy.ledger.amount') },
                            { value: 'quantity', label: t('fantasy.ledger.quantity') },
                            { value: 'hours', label: t('fantasy.ledger.hours') },
                        ]"
                    />
                </header>
                <div class="chart-caption">
                    <span>{{ chart.unit }}</span>
                    <span v-if="selected && !hover">{{ dayText(selected.day) }}　{{ selected.text }}</span>
                </div>
                <div class="curve">
                    <div v-for="(tick, i) in chart.ticks" :key="i" class="axis" :style="{ top: (i * 100) / 3 + '%' }">
                        <span>{{ tick }}</span>
                    </div>
                    <svg aria-hidden="true" viewBox="0 0 600 100" preserveAspectRatio="none">
                        <defs>
                            <linearGradient id="harvest-fill" x1="0" x2="0" y1="0" y2="1">
                                <stop stop-color="currentColor" stop-opacity=".36" />
                                <stop offset="1" stop-color="currentColor" stop-opacity=".02" />
                            </linearGradient>
                        </defs>
                        <path :d="chart.area" fill="url(#harvest-fill)" />
                        <path
                            :d="chart.path"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2.5"
                            vector-effect="non-scaling-stroke"
                        />
                    </svg>
                    <div
                        v-if="selected && hover"
                        aria-hidden="true"
                        class="curve-marker"
                        :style="{ left: selected.x / 6 + '%' }"
                    ></div>
                    <span
                        v-if="selected && hover"
                        class="curve-hint"
                        aria-hidden="true"
                        :style="{ left: 'clamp(68px, ' + selected.x / 6 + '%, 100% - 68px)' }"
                        >{{ dayText(selected.day) }} · {{ selected.text }}</span
                    >
                    <button
                        v-for="p in chart.points"
                        :key="p.day"
                        :aria-pressed="p.day === filterDay"
                        :aria-label="p.day + ' · ' + p.text"
                        @mouseenter="hover = p.day"
                        @mouseleave="hover = ''"
                        @focus="hover = p.day"
                        @blur="hover = ''"
                        @click="filterDay = filterDay === p.day ? '' : p.day"
                    >
                        <i :style="{ top: p.y + '%' }"></i><span v-if="p.tick">{{ dayText(p.day) }}</span>
                    </button>
                </div>
            </SurfacePanel>
            <SurfacePanel variant="quiet" class="ranking">
                <header>
                    <h3><PackageIcon class="zj-icon" />{{ t('fantasy.ledger.rank') }}</h3>
                    <SegmentedControl
                        v-model="order"
                        :label="t('fantasy.ledger.rank')"
                        :options="[
                            { value: 'amount', label: t('fantasy.ledger.value') },
                            { value: 'quantity', label: t('fantasy.ledger.count') },
                        ]"
                    />
                </header>
                <p v-if="!ranked.length">{{ t('fantasy.ledger.noData') }}</p>
                <button
                    v-for="(row, i) in ranked.slice(0, 5)"
                    :key="row.name"
                    :aria-pressed="filterItem === row.name"
                    @click="filterItem = filterItem === row.name ? '' : row.name"
                >
                    <small>0{{ i + 1 }}</small
                    ><MarketIcon :name="row.name" />
                    <span
                        ><span v-tooltip="row.name">{{ row.name }}</span
                        ><i><b :style="{ width: bar(i) }"></b></i
                    ></span>
                    <span>{{ order === 'amount' ? ledgerCoins(row.amount) : pieces(row.quantity) }}</span>
                </button>
            </SurfacePanel>
            <SurfacePanel variant="quiet" class="recent-harvest">
                <header>
                    <h3>
                        <NotebookIcon class="zj-icon" />{{ t('fantasy.ledger.recent') }}
                        <small>{{ t('fantasy.ledger.entries', { n: records.length }) }}</small>
                    </h3>
                    <Button
                        v-if="filterDay || filterItem"
                        size="sm"
                        :aria-label="t('fantasy.filters.clear')"
                        @click="clear"
                        >{{ filterDay }} {{ filterItem }} ×</Button
                    >
                </header>
                <div ref="grid" class="harvest-grid" role="group" :aria-label="t('fantasy.ledger.recent')">
                    <p v-if="!cards.length">{{ t('fantasy.ledger.noData') }}</p>
                    <button
                        v-for="card in cards"
                        :key="card.entry.id"
                        type="button"
                        class="harvest-card"
                        aria-haspopup="dialog"
                        :aria-description="card.quantity ? ledgerCoins(card.amount) : undefined"
                        @click="detail = card"
                    >
                        <MarketIcon v-if="card.entry.quick" :name="card.name" />
                        <img v-else :src="moneyIcon" alt="" />
                        <span v-tooltip="(card.name || t('fantasy.ledger.note')) + ' · ' + ledgerCoins(card.amount)">{{
                            card.name || t('fantasy.ledger.note')
                        }}</span>
                        <strong>{{
                            card.quantity ? '×' + numberFormat.format(card.quantity) : ledgerCoins(card.amount)
                        }}</strong>
                    </button>
                </div>
            </SurfacePanel>
        </div>
        <p v-else role="status">{{ t('fantasy.ledger.loading') }}</p>
        <Dialog v-model:open="compare" :title="t('fantasy.biz.allRoles')" size="lg">
            <div v-if="compare" class="comparison">
                <header>
                    <span>{{ t('fantasy.ledger.role') }}</span><span>{{ t('fantasy.ledger.amount') }}</span
                    ><span>{{ t('fantasy.ledger.duration') }}</span
                    ><span>{{ t('fantasy.ledger.cost') }}</span
                    ><span>{{ t('fantasy.ledger.net') }}</span>
                </header>
                <button v-for="r in comparisons" :key="r.value" @click="pickComparison(r.value)">
                    <span>{{ r.label }}</span><span>{{ ledgerCoins(r.amount) }}</span
                    ><span>{{ clockLabel(r.seconds) }}</span> <span>{{ ledgerCoins(r.cost) }}</span><span>{{
                        ledgerCoins(r.amount - r.cost)
                    }}</span>
                </button>
            </div>
        </Dialog>
        <ReceiptDetails v-if="detail" :parts="detail.parts" @close="detail = undefined">
            <template #summary>
                <div v-if="detail.parts.length > 1" class="harvest-total">
                    <span>{{ t('fantasy.ledger.entries', { n: detail.parts.length }) }}</span>
                    <span v-if="detail.quantity">{{ pieces(detail.quantity) }}</span>
                    <span>{{
                        role && role !== ':unassigned'
                            ? t('fantasy.ledger.share', { amount: ledgerCoins(detail.amount) })
                            : ledgerCoins(detail.amount)
                    }}</span>
                </div>
            </template>
            <template #default="{ entries }">
                <div class="harvest-detail">
                    <LedgerEntryPreview
                        v-for="entry in entries"
                        :key="entry.id"
                        :entry="entry"
                        :names="names"
                        :selected-role="role"
                    />
                </div>
            </template>
        </ReceiptDetails>
    </Dialog>
</template>

<style scoped>
.report-dialog.is-lg {
    --_dialog-width: 68rem;
    --_dialog-close-inset: 14px;
}
.report-dialog.is-lg :deep(.zj-dialog-body) {
    padding: 12px 16px 16px;
}
.comparison > * {
    display: grid;
    grid-template-columns: 1.4fr 1fr 0.9fr 1fr 1fr;
    padding: 12px;
    gap: 8px;
    text-align: end;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.comparison > * > :first-child {
    text-align: start;
}
.comparison header {
    color: var(--zj-muted);
}
.comparison button {
    width: 100%;
    background: none;
    color: inherit;
    font: inherit;
    border: none;
    border-top: 1px solid var(--zj-border);
    cursor: pointer;
}
.comparison button:hover {
    background: var(--zj-row-hover);
}
.report-tools > :deep(.zj-field) {
    width: 162px;
}
.report-tools > :deep(.zj-field .zj-field-label) {
    position: absolute;
    clip-path: inset(50%);
}
.report-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin: 0 46px 12px 0;
}
.report-tools h2 {
    margin-inline-end: auto;
}
.report {
    display: grid;
    grid-template-columns: minmax(0, 1.7fr) minmax(284px, 1fr);
    gap: 12px;
    font-variant-numeric: tabular-nums;
}
.report-summary,
.recent-harvest {
    grid-column: 1 / -1;
}
.report header,
.report h3,
.chart-caption {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
.report header {
    justify-content: space-between;
    margin-block-end: 8px;
}
.report h3 {
    font-size: var(--zj-text-body);
    margin: 0;
}
.report h3 small,
.report p,
.chart-caption {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.report-summary {
    --summary-art: url('./waterfront.svg');
    --summary-size: 100% 100%;
    --summary-width: 100%;
}
.report :is(.chart-pane, .ranking, .recent-harvest) {
    min-inline-size: 0;
    --zj-panel-padding: 12px 15px;
}
.report {
    --art-size: 26px;
    --line: var(--zj-status-success-ink);
    --gold: var(--zj-status-warning-ink);
}
.chart-caption {
    justify-content: space-between;
    min-height: 16px;
}
.curve-marker,
.curve-hint {
    position: absolute;
    pointer-events: none;
}
.curve-marker {
    border-inline-start: 1px dashed currentColor;
    inset-block: 0;
}
.curve-hint {
    top: -5px;
    translate: -50% -100%;
    background: var(--zj-button-primary-surface);
    color: var(--zj-button-primary-ink);
    padding: 4px 9px;
    border-radius: 7px;
    white-space: nowrap;
    z-index: 1;
    box-shadow: var(--zj-compact-shadow);
}
.curve {
    margin: 14px 9px 30px 45px;
    height: 122px;
    position: relative;
    display: flex;
    color: var(--line);
    font-size: var(--zj-text-fine);
}
.curve svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
}
.axis {
    position: absolute;
    inset-inline: 0;
    border-top: 1px dashed var(--zj-border);
}
.axis span {
    position: absolute;
    right: calc(100% + 6px);
    translate: 0 -50%;
    color: var(--zj-muted);
}
.curve button,
.ranking > button {
    color: inherit;
    cursor: pointer;
    background: none;
    border: none;
    padding: 0;
    font: inherit;
}
.curve button {
    flex: 1;
    position: relative;
    min-width: 0;
}
.curve button i {
    position: absolute;
    left: 50%;
    translate: -50% -50%;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--line);
}
.curve button:is([aria-pressed='true'], :hover, :focus-visible) i {
    background: var(--gold);
    box-shadow: 0 0 0 3px var(--zj-accent);
}
.curve button span {
    position: absolute;
    top: calc(100% + 9px);
    left: 50%;
    translate: -50% 0;
    color: var(--zj-muted);
}
.ranking button {
    display: grid;
    align-items: center;
    gap: 9px;
    width: 100%;
    grid-template-columns: 18px auto 1fr auto;
    text-align: start;
    min-height: 37px;
    border-radius: 7px;
}
.ranking button > span:nth-child(3) {
    display: grid;
    min-width: 0;
    gap: 5px;
}
.ranking i,
.ranking b {
    display: block;
    height: 4px;
    border-radius: 5px;
    background: var(--zj-control-track);
}
.ranking b {
    background: var(--line);
}
.ranking button:nth-of-type(1) {
    --medal: var(--gold);
}
.ranking button:nth-of-type(2) {
    --medal: var(--zj-muted);
}
.ranking button:nth-of-type(3) {
    --medal: color-mix(in srgb, var(--gold) 55%, var(--zj-status-danger-ink));
}
.ranking button:nth-of-type(-n + 3) b {
    background: var(--medal);
}
.ranking button small {
    text-align: center;
    color: var(--medal, var(--zj-muted));
    border-radius: 5px;
    line-height: 18px;
}
.ranking button:nth-of-type(-n + 3) small {
    background: color-mix(in srgb, var(--medal) 14%, transparent);
}
.ranking,
.recent-harvest {
    font-size: var(--zj-text-caption);
}
.ranking button:is(:hover, [aria-pressed='true']) {
    background: var(--zj-row-hover);
}
.ranking button span span,
.harvest-card span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
}
.recent-harvest header {
    min-block-size: 28px;
}
.harvest-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr));
    gap: 8px;
    align-content: start;
    overflow: auto;
    overscroll-behavior: contain;
    block-size: clamp(146px, calc(100dvh - 535px), 302px);
    padding: 3px;
}
.harvest-grid p {
    grid-column: 1 / -1;
}
.harvest-card {
    display: grid;
    grid-template-columns: auto minmax(3em, 1fr) minmax(0, max-content);
    align-items: center;
    gap: 8px;
    text-align: start;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--zj-radius);
    background: var(--zj-control-track);
    color: var(--zj-ink);
    cursor: pointer;
    font-size: var(--zj-text-control);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
}
.harvest-card:is(:hover, :focus-visible) {
    background: var(--zj-row-hover);
    box-shadow: var(--zj-rule);
}
.harvest-card img {
    width: var(--art-size);
    aspect-ratio: 1;
    object-fit: contain;
}
.harvest-card strong {
    text-align: end;
    font-weight: 400;
    color: var(--line);
    overflow-wrap: anywhere;
}
.harvest-detail {
    display: grid;
    gap: 14px;
}
.harvest-total {
    display: flex;
    margin-block-end: 14px;
    gap: 12px;
    font-variant-numeric: tabular-nums;
}
.harvest-total > :last-child {
    margin-inline-start: auto;
}
@media (max-height: 820px) {
    .report-dialog.is-lg {
        --_dialog-close-inset: 10px;
    }
    .report-dialog.is-lg :deep(.zj-dialog-body) {
        padding: 9px 12px 12px;
    }
    .report {
        gap: 8px;
        --art-size: 23px;
    }
    .report-tools {
        margin-bottom: 8px;
    }
    .report :is(.chart-pane, .ranking, .recent-harvest) {
        --zj-panel-padding: 7px 12px;
    }
    .report header {
        margin-bottom: 4px;
    }
    .ranking button {
        min-height: 30px;
    }
    .curve {
        height: 88px;
        margin-block: 10px 25px;
    }
    .harvest-grid {
        block-size: clamp(136px, calc(100dvh - 468px), 268px);
        gap: 6px;
    }
    .harvest-card {
        padding: 7px 9px;
    }
}
@media (max-width: 760px) {
    .report {
        grid-template-columns: minmax(0, 1fr);
    }
}
</style>
