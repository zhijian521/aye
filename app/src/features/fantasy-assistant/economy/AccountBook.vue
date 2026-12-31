<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'

import type { AccountEntry, Currency } from '../../../contracts/economy'
import { entryCount, channelTotals, type HistoryFilter, type HistoryPeriod } from './account-dashboard'
import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { Button, IconButton, Pagination, SearchField, SelectField, SurfacePanel, vTooltip } from '../../../ui'
import FantasySummary from '../FantasySummary.vue'
import ledger from '../goals/icons/tome.svg'
import AccountAnalysis from './AccountAnalysis.vue'
import { PencilIcon } from '../../../ui/icons'
import { accountTotals, formatMoney } from './money'
import gold from '../goals/icons/money.svg'
import yuan from './icons/yuan.svg'

const props = defineProps<{
    entries: AccountEntry[]
    roles: { value: string; label: string }[]
    initial?: HistoryFilter
    period: HistoryPeriod
    month: string
    busy: boolean
    warning: string
}>()
const emit = defineEmits<{ assign: [entry: AccountEntry]; retry: [] }>()
const filters = reactive(emptyFilters())
if (props.initial) {
    const { currency, category, channel, date } = props.initial
    filters.currency = currency
    if (category !== undefined) filters.category = ':' + category
    if (channel !== undefined) filters.channel = ':' + channel
    filters.date = date ?? ''
}
const groupsOpen = ref(false)
const analysis = ref(false)
function drill(category: string, currency: string, date: string) {
    filters.category = ':' + category
    filters.currency = currency
    filters.date = date
    groupsOpen.value = false
    analysis.value = false
}
const list = ref<HTMLElement>()
function emptyFilters() {
    return { date: '', role: '', currency: '', channel: '', category: '', direction: '', query: '' }
}
const currencies = computed(
    () =>
        [
            { value: 'coin', label: t('fantasy.market.coin'), icon: gold },
            { value: 'cny', label: t('fantasy.market.cny'), icon: yuan },
        ] as const,
)
const roleNames = computed(() => new Map(props.roles.map((r) => [r.value, r.label])))
function roleName(row: AccountEntry) {
    return roleNames.value.get(row.characterId ?? '') ?? t('fantasy.accounts.unknown')
}
function options(field: 'channel' | 'category', label: string) {
    const values = new Set(props.entries.map((row) => row[field]))
    // 前缀将未填写渠道和全部渠道区分开，保留用户输入的分类名称。
    return [
        { value: '', label },
        ...[...values].sort().map((v) => ({ value: ':' + v, label: v || t('fantasy.accounts.noChannel') })),
    ]
}
const channels = computed(() => options('channel', t('fantasy.accounts.allChannel')))
const categories = computed(() => options('category', t('fantasy.accounts.allCategory')))
watch([channels, categories, () => props.busy], () => {
    if (props.busy || props.warning) return
    if (!channels.value.some((v) => v.value === filters.channel)) filters.channel = ''
    if (!categories.value.some((v) => v.value === filters.category)) filters.category = ''
})
const filtered = computed(() => {
    const { date, role, currency, channel, category, direction, query } = filters
    const term = query.trim().toLocaleLowerCase()
    return props.entries.filter(
        (row) =>
            (!date || row.day.startsWith(date)) &&
            (!role || (row.characterId ?? ':none') === role) &&
            (!currency || row.currency === currency) &&
            (!direction || row.direction === direction) &&
            (!channel || ':' + row.channel === channel) &&
            (!category || ':' + row.category === category) &&
            (!term ||
                [row.name, row.category, row.channel, row.note, roleName(row)].some((value) =>
                    value.toLocaleLowerCase().includes(term),
                )),
    )
})
const unavailable = computed(() => !!props.warning || (props.busy && !props.entries.length))
const hasFilters = computed(() => Object.values(filters).some(Boolean))
const totals = computed(() => accountTotals(filtered.value))
const groups = computed(() => channelTotals(filtered.value))
const page = ref(1)
const pageSize = 30
const pages = computed(() =>
    Math.max(1, Math.ceil((groupsOpen.value ? groups.value : filtered.value).length / pageSize)),
)
function currentPage<T>(rows: T[]) {
    return rows.slice((page.value - 1) * pageSize, page.value * pageSize)
}
function net(currency: Currency) {
    const row = totals.value[currency]
    return row.income - row.expense
}
watch(roleNames, (names) => {
    if (filters.role && filters.role !== ':none' && !names.has(filters.role)) filters.role = ''
})
watch([() => props.period, () => props.entries], () => {
    if (filters.date && !props.entries.some((row) => row.day.startsWith(filters.date))) filters.date = ''
})
watch([filters, groupsOpen, () => props.period, () => props.month], () => {
    if (page.value === 1) list.value?.scrollTo({ top: 0 })
    else page.value = 1
})
watch(pages, (count) => {
    if (page.value <= count) return
    if (list.value?.contains(document.activeElement)) list.value.focus({ preventScroll: true })
    page.value = count
})
watch(page, () => list.value?.scrollTo({ top: 0 }))
</script>

<template>
    <div class="account-book" :aria-busy="busy">
        <FantasySummary class="accounts-summary">
            <section
                class="summary-stats"
                :aria-label="t(period === 'month' ? 'fantasy.accounts.summary' : 'fantasy.accounts.periodTotals')"
            >
                <div v-for="{ value, label, icon } in currencies" :key="value" class="stat">
                    <img :src="icon" alt="" />
                    <span>{{ label }} · {{ t('fantasy.accounts.net') }}</span>
                    <span class="amount" :class="{ loss: net(value) < 0n, incoming: net(value) > 0n }">{{
                        unavailable ? '—' : formatMoney(net(value), value)
                    }}</span>
                    <small class="breakdown">
                        <span
                            >{{ t('fantasy.accounts.received') }}
                            <span>{{ unavailable ? '—' : formatMoney(totals[value].income, value) }}</span></span
                        >
                        <span
                            >{{ t('fantasy.accounts.expense') }}
                            <span>{{ unavailable ? '—' : formatMoney(totals[value].expense, value) }}</span></span
                        >
                    </small>
                </div>
                <div class="stat">
                    <img :src="ledger" alt="" />
                    <span>{{ t('fantasy.accounts.entries') }}</span>
                    <span class="amount">{{ unavailable ? '—' : entryCount(filtered.length) }}</span>
                    <small
                        >{{ t('fantasy.accounts.fee') }}
                        {{ unavailable ? '—' : formatMoney(totals.cny.fee, 'cny') }}</small
                    >
                </div>
            </section>
        </FantasySummary>
        <SurfacePanel
            class="journal fantasy-panel"
            :class="{ long: entries.length > pageSize }"
            as="section"
            variant="raised"
            :aria-label="t('fantasy.accounts.entries')"
        >
            <header>
                <h2>{{ groupsOpen ? t('fantasy.accounts.byChannel') : t('fantasy.accounts.entries') }}</h2>
                <small>{{ entryCount(filtered.length) }}</small>
                <Button size="sm" variant="ghost" @click="groupsOpen = !groupsOpen">{{
                    groupsOpen ? t('fantasy.accounts.rows') : t('fantasy.accounts.byChannel')
                }}</Button>
                <Button size="sm" variant="ghost" :disabled="busy || !!warning" @click="analysis = true">{{
                    t('fantasy.biz.analysis')
                }}</Button>
                <small v-if="filters.date">{{ filters.date }}</small>
                <Button v-if="hasFilters" size="sm" variant="ghost" @click="Object.assign(filters, emptyFilters())">{{
                    t('fantasy.filters.clear')
                }}</Button>
                <SearchField
                    v-model="filters.query"
                    :label="t('fantasy.accounts.search')"
                    :placeholder="t('fantasy.accounts.search')"
                />
            </header>
            <div class="filters">
                <SelectField
                    v-model="filters.role"
                    :label="t('fantasy.ledger.role')"
                    truncate
                    :options="[
                        { value: '', label: t('fantasy.ledger.all') },
                        { value: ':none', label: t('fantasy.accounts.unassigned') },
                        ...roles.filter((r) => r.value),
                    ]"
                />
                <SelectField
                    v-model="filters.direction"
                    :label="t('fantasy.accounts.direction')"
                    truncate
                    :options="[
                        { value: '', label: t('fantasy.accounts.allDirection') },
                        { value: 'income', label: t('fantasy.accounts.income') },
                        { value: 'expense', label: t('fantasy.accounts.expense') },
                    ]"
                />
                <SelectField
                    v-model="filters.currency"
                    :label="t('fantasy.accounts.currency')"
                    truncate
                    :options="[{ value: '', label: t('fantasy.accounts.allCurrency') }, ...currencies]"
                />
                <SelectField
                    v-model="filters.category"
                    :label="t('fantasy.accounts.category')"
                    truncate
                    :options="categories"
                />
                <SelectField
                    v-model="filters.channel"
                    :label="t('fantasy.accounts.channel')"
                    truncate
                    :options="channels"
                />
            </div>
            <p v-if="warning" role="alert">
                {{ warning }} <Button size="sm" @click="emit('retry')">{{ t('common.retry') }}</Button>
            </p>
            <p v-else-if="!busy && !filtered.length" class="empty">
                {{ t('fantasy.accounts.empty') }}
            </p>
            <ul
                v-else
                ref="list"
                tabindex="0"
                :class="{ extended: period !== 'month' }"
                :aria-label="t('fantasy.accounts.historyRows')"
            >
                <template v-if="groupsOpen">
                    <li v-for="group in currentPage(groups)" :key="group.channel" class="channel-row">
                        <span
                            >{{ group.channel || t('fantasy.accounts.noChannel') }}
                            <small>{{ entryCount(group.count) }}</small></span
                        >
                        <div v-for="{ value, label } in currencies" :key="value">
                            <small>{{ label }}</small>
                            <span class="incoming">+{{ formatMoney(group.totals[value].income, value) }}</span>
                            <span>−{{ formatMoney(group.totals[value].expense, value) }}</span>
                        </div>
                    </li>
                </template>
                <template v-else>
                    <li v-for="row in currentPage(filtered)" :key="row.id" class="entry-row">
                        <time :datetime="row.day">{{
                            period === 'month' ? row.day.slice(5).replace('-', '/') : row.day
                        }}</time>
                        <div>
                            <span>{{ row.name }}</span><small
                                >{{ row.category }}{{ row.stock ? ' ×' + row.stock.quantity : '' }}</small
                            >
                        </div>
                        <div>
                            <span>{{ roleName(row) }}</span><small>{{
                                row.channel || t('fantasy.accounts.noChannel')
                            }}</small>
                        </div>
                        <div class="money">
                            <span :class="{ incoming: row.direction === 'income' }"
                                >{{ row.direction === 'income' ? '+' : '−'
                                }}{{ formatMoney(row.amount - row.fee, row.currency) }}</span
                            >
                            <small v-if="row.fee">{{
                                t('fantasy.accounts.grossDetail', {
                                    amount: formatMoney(row.amount, row.currency),
                                    fee: formatMoney(row.fee, row.currency),
                                })
                            }}</small>
                        </div>
                        <small v-if="row.source">{{ t('fantasy.biz.auto') }}</small>
                        <IconButton
                            v-else
                            :icon="PencilIcon"
                            :label="t('fantasy.accounts.assignRow', { name: row.name })"
                            v-tooltip="t('fantasy.stock.manage')"
                            :aria-disabled="busy"
                            @click="!busy && emit('assign', row)"
                        />
                        <small v-if="row.note" class="note">{{ row.note }}</small>
                    </li>
                </template>
            </ul>
            <Pagination
                v-if="!warning && pages > 1"
                v-model="page"
                :label="t(groupsOpen ? 'fantasy.accounts.byChannel' : 'fantasy.accounts.historyRows')"
                :page-count="pages"
                :disabled="busy"
                size="sm"
                v-bind="paginationLabels"
            />
        </SurfacePanel>
        <AccountAnalysis
            v-if="analysis"
            v-model:open="analysis"
            :rows="filtered"
            :monthly="period === 'threeMonths' || period === 'all'"
            @detail="drill"
        />
    </div>
</template>

<style scoped>
.account-book {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 12px;
    min-width: 0;
    font-variant-numeric: tabular-nums;
    font-size: var(--zj-text-control);
}
.accounts-summary {
    --summary-art: url('./icons/harbor.svg');
    --summary-width: clamp(670px, 77cqi, 1050px);
}
.accounts-summary .summary-stats {
    grid-template-columns: 3fr 3fr 2fr;
}
.accounts-summary::before {
    mask-image: linear-gradient(to right, transparent 48%, #0002 89%, #0009);
}
.breakdown {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
}
.loss {
    color: var(--zj-status-danger-ink);
}
header,
.channel-row div {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
}
small,
time,
.empty {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
}
.journal {
    --zj-panel-padding: 12px 16px;
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr) auto;
    min-width: 0;
}
h2 {
    margin: 0;
    font-size: var(--zj-text-subtitle);
    font-weight: 400;
}
header .search-field {
    width: min(100%, 13rem);
    margin-inline-start: auto;
}
.filters {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 10rem));
    gap: 8px;
    margin-block: 10px;
}
.filters :deep(.zj-field-label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
}
ul {
    list-style: none;
    padding: 0 3px;
    margin: 0;
    overflow: auto;
}
.journal.long > :is(ul, .empty) {
    /* 长账本筛选或翻到末页时保持弹窗和搜索框的位置。 */
    contain-intrinsic-block-size: 100dvh;
    contain: size;
}
.zj-pagination {
    --zj-pagination-align: center;
    margin-block-start: 10px;
}
li {
    display: grid;
    align-items: center;
    gap: 4px 12px;
    padding: 9px 0;
    border-top: 1px solid var(--zj-border);
    overflow-wrap: anywhere;
}
.entry-row {
    grid-template-columns: var(--date-width, 3rem) minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1.45fr) auto;
}
.extended {
    --date-width: 5.4rem;
}
.entry-row > div {
    display: grid;
    gap: 3px;
}
.note {
    grid-column: 2 / -1;
    white-space: pre-wrap;
}
.money {
    text-align: end;
}
.incoming {
    color: var(--zj-status-success-ink);
}
.channel-row {
    grid-template-columns: minmax(0, 1fr) repeat(2, minmax(0, 1.5fr));
}
.empty {
    text-align: center;
    margin: 22px 0;
}
@media (max-height: 720px) {
    .account-book {
        gap: 8px;
    }
    .journal {
        --zj-panel-padding: 8px 12px;
    }
    .filters {
        margin-block: 6px;
    }
    li {
        padding-block: 6px;
    }
}
</style>
