<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { DragDropProvider, type DragEndEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'

import type { EarningsEntry, EarningsStore } from '../../../contracts/earnings'
import type { EconomyStore, MarketItem, PricePoint } from '../../../contracts/economy'
import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { gridSensors } from '../../../shared/sortable-grid'
import {
    Button,
    createMessageQueue,
    IconButton,
    MessageHost,
    PageHeading,
    Pagination,
    EmptyState,
    InlineNotice,
    SegmentedControl,
    SelectField,
    SurfacePanel,
    vTooltip,
} from '../../../ui'
import {
    SearchIcon,
    ChartColumnIcon,
    ArrowUpIcon,
    BlocksIcon,
    BookOpenIcon,
    ListIcon,
    MapPinIcon,
    PlusIcon,
    RefreshIcon,
} from '../../../ui/icons'
import { today } from '../earnings/earnings-ledger'
import { useLedgerWrites } from '../earnings/ledger-writes'
import FantasyFilters from '../FantasyFilters.vue'
import FantasySummary from '../FantasySummary.vue'
import LiquidPriceCard from './LiquidPriceCard.vue'
import MarketEditor, { type MarketAction } from './MarketEditor.vue'
import MarketHistory from './MarketHistory.vue'
import MarketQuick from './MarketQuick.vue'
import MarketServers from './MarketServers.vue'
import goodsIcon from './icons/goods.svg'
import dailyIcon from './icons/daily.svg'
import risingIcon from './icons/rising.svg'
import fallingIcon from './icons/falling.svg'
import {
    currencyOptions,
    marketAmount,
    marketGroups,
    marketKey,
    readMarketView,
    saveMarketView,
    type MarketSeries,
} from './market'

const props = defineProps<{ title: string; store?: EconomyStore; ledger?: EarningsStore }>()
const messages = createMessageQueue()
const writes = useLedgerWrites(props.ledger)
const view = reactive(readMarketView(props.store?.spaceId))
const groups = shallowRef(new Map<string, MarketSeries>())
const loading = ref(false)
const warning = ref(false)
const query = ref('')
const category = ref('')
const trend = ref('')
const pinsOnly = ref(false)
const page = ref(1)
const toolbar = ref<InstanceType<typeof FantasyFilters>>()
function clearSearch() {
    reset()
    toolbar.value?.focus()
}
const pageSize = 12
const historyKey = ref('')
const historyOpen = ref(false)
const current = computed(() => groups.value.get(historyKey.value))
const editor = shallowRef<MarketAction>()
const editing = ref(false)
const addingServer = ref(false)
const quick = shallowRef<MarketSeries>()
const quickOpen = ref(false)
const day = ref(today())
const timer = setInterval(() => {
    day.value = today()
}, 60_000)
let request = 0

const views = computed(() => [
    { value: 'cards', label: t('fantasy.market.cards'), icon: BlocksIcon },
    { value: 'list', label: t('fantasy.market.list'), icon: ListIcon },
])
const order = computed(() => {
    const positions = new Map(view.order.map((key, i) => [key, i]))
    return [...groups.value.values()].sort((a, b) => (positions.get(a.key) ?? -1) - (positions.get(b.key) ?? -1))
})
const pins = computed(() => new Set(view.pinned))
const market = computed(() =>
    order.value.filter((r) => (!view.server || view.server === r.item.server) && view.currency === r.item.currency),
)
const usedServers = computed(() => new Set([...groups.value.values()].map((r) => r.item.server)))
const unusedServers = computed(() => view.servers.filter((name) => !usedServers.value.has(name)))
const serverNames = computed(() =>
    [...usedServers.value, ...unusedServers.value].sort((a, b) => a.localeCompare(b, 'zh-CN')),
)
const servers = computed(() => [
    { value: '', label: t('fantasy.market.servers') },
    ...serverNames.value.map((value) => ({ value, label: value })),
])
const categories = computed(() => {
    const names = new Set<string>()
    for (const { item } of market.value) {
        names.add(item.category.split(' · ')[0])
        names.add(item.category)
    }
    return [
        { value: '', label: t('fantasy.market.categories') },
        ...[...names].sort().map((value) => ({ value, label: value })),
    ]
})
const stats = computed(() => [
    { key: '', label: t('fantasy.market.items'), icon: goodsIcon, total: market.value.length },
    {
        key: 'today',
        label: t('fantasy.market.fresh'),
        icon: dailyIcon,
        total: market.value.filter((r) => r.latest?.day === day.value).length,
    },
    {
        key: 'up',
        label: t('fantasy.market.up'),
        icon: risingIcon,
        total: market.value.filter((r) => r.trend === 'up').length,
    },
    {
        key: 'down',
        label: t('fantasy.market.down'),
        icon: fallingIcon,
        total: market.value.filter((r) => r.trend === 'down').length,
    },
])
const filtered = computed(() => {
    const term = query.value.trim().toLocaleLowerCase()
    return market.value
        .filter(({ item, key, latest, trend: change, history }) => {
            if (pinsOnly.value && !pins.value.has(key)) return false
            if (trend.value && (trend.value === 'today' ? latest?.day !== day.value : change !== trend.value))
                return false
            if (category.value && category.value !== item.category && !item.category.startsWith(category.value + ' · '))
                return false
            return (
                !term ||
                [item.name, item.server, item.category].some((v) => v.toLocaleLowerCase().includes(term)) ||
                history.some((p) => p.note.toLocaleLowerCase().includes(term))
            )
        })
        .sort((a, b) => Number(pins.value.has(b.key)) - Number(pins.value.has(a.key)))
})
const pages = computed(() => Math.ceil(filtered.value.length / pageSize))
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const hasFilters = computed(() => !!(query.value || trend.value || category.value || pinsOnly.value))
watch(
    [query, trend, category, pinsOnly],
    () => {
        page.value = 1
    },
    { flush: 'sync' },
)
watch([() => view.server, () => view.currency], reset, { flush: 'sync' })
watch(pages, (n) => {
    page.value = Math.max(1, Math.min(page.value, n))
})
watch(view, () => {
    if (!saveMarketView(view, props.store?.spaceId)) messages.error(t('fantasy.market.prefsError'))
})

function reset() {
    category.value = ''
    query.value = ''
    pinsOnly.value = false
    trend.value = ''
    page.value = 1
}

async function refresh() {
    const store = props.store
    if (!store) return
    const seq = ++request
    loading.value = true
    try {
        const [items, points] = await Promise.all([store.listMarketItems(), store.listPrices()])
        if (seq !== request) return
        groups.value = marketGroups(items, points)
        if (!servers.value.some((s) => s.value === view.server)) view.server = ''
        if (!categories.value.some((c) => c.value === category.value)) category.value = ''
        if (!current.value) historyOpen.value = false
        day.value = today()
        warning.value = false
    } catch {
        if (seq === request) warning.value = true
    } finally {
        if (seq === request) loading.value = false
    }
}
void refresh()
onBeforeUnmount(() => {
    request++
    clearInterval(timer)
})

function chooseServer(name: string) {
    if (!serverNames.value.includes(name)) view.servers.push(name)
    view.server = name
    reset()
}
function removeServer(name: string) {
    if (usedServers.value.has(name)) return
    view.servers = view.servers.filter((v) => v !== name)
    if (view.server === name) view.server = ''
}
function inspect(row: MarketSeries) {
    historyKey.value = row.key
    historyOpen.value = true
}
function edit(mode: MarketAction['mode'], row?: MarketSeries, point?: PricePoint) {
    editor.value = { mode, row, point }
    editing.value = true
}
function showItem(key: string) {
    const index = filtered.value.findIndex((r) => r.key === key)
    if (index >= 0) page.value = Math.floor(index / pageSize) + 1
}
function pin(key: string) {
    view.pinned = pins.value.has(key) ? view.pinned.filter((id) => id !== key) : [key, ...view.pinned]
    showItem(key)
}
async function saved(item: MarketItem, pinned: boolean) {
    const mode = editor.value?.mode
    const key = marketKey(item)
    if (mode === 'create') {
        view.currency = item.currency
        view.server = item.server
        reset()
        if (pinned && !pins.value.has(key)) view.pinned = [key, ...view.pinned]
    }
    if (mode === 'forget') {
        view.order = view.order.filter((id) => id !== key)
        view.pinned = view.pinned.filter((id) => id !== key)
    }
    await refresh()
    if (mode === 'create' && !warning.value) showItem(key)
}
function openQuick(row?: MarketSeries) {
    if (row && (writes.quick.pending.value || writes.quick.busy.value || writes.restoring.value)) {
        messages.error(t('fantasy.market.ledgerBusy'))
        return
    }
    if (row) writes.quick.error.value = ''
    quick.value = row
    quickOpen.value = true
}
function recorded(entry: EarningsEntry) {
    messages.success(
        t('fantasy.market.recorded', {
            amount: (entry.direction === 'income' ? '+' : '−') + marketAmount(entry.amountCoins, 'coin'),
        }),
    )
}
async function reorder({ operation: { source, target }, canceled }: DragEndEvent) {
    if (canceled || !isSortable(source) || !isSortable(target) || target.id === source.id) return
    const from = String(source.id),
        to = String(target.id)
    if (pins.value.has(from) !== pins.value.has(to)) return
    const keys = order.value.map((r) => r.key)
    const start = keys.indexOf(from),
        end = keys.indexOf(to)
    if (start < 0 || end < 0) return
    keys.splice(start, 1)
    keys.splice(end, 0, from)
    view.order = keys
    await nextTick()
    if (source.handle instanceof HTMLElement) source.handle.focus({ preventScroll: true })
}
useFantasyUpdates(['item', 'price'], refresh)
</script>

<template>
    <div class="market-page">
        <MessageHost :queue="messages" />
        <PageHeading :title="title">
            <template v-if="store && ledger" #actions>
                <IconButton
                    :icon="RefreshIcon"
                    variant="secondary"
                    :label="t('fantasy.market.refresh')"
                    v-tooltip="t('fantasy.market.refresh')"
                    :loading="loading"
                    @click="refresh"
                />
                <Button :disabled="loading || warning" aria-haspopup="dialog" @click="addingServer = true">
                    <template #icon><MapPinIcon class="zj-icon" /></template>{{ t('fantasy.market.addServer') }}
                </Button>
                <Button variant="primary" :disabled="loading || warning" aria-haspopup="dialog" @click="edit('create')">
                    <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.market.add') }}
                </Button>
            </template>
        </PageHeading>
        <SurfacePanel v-if="!store || !ledger" class="fantasy-panel">
            <EmptyState class="fantasy-empty" :title="t('fantasy.market.desktop')" :icon="ChartColumnIcon" />
        </SurfacePanel>
        <template v-else>
            <InlineNotice v-if="warning" tone="danger" role="alert">
                {{ t('fantasy.market.loadError') }}
                <template #actions
                    ><Button size="sm" @click="refresh">{{ t('common.retry') }}</Button></template
                >
            </InlineNotice>
            <FantasySummary v-else class="market-summary" :title="t('fantasy.market.summary')">
                <template #actions>
                    <Button variant="ghost" size="sm" aria-haspopup="dialog" @click="openQuick()">
                        <template #icon><BookOpenIcon class="zj-icon" /></template>{{ t('fantasy.market.receipts') }}
                    </Button>
                </template>
                <div class="summary-stats">
                    <Button
                        v-for="stat in stats"
                        :key="stat.key"
                        variant="ghost"
                        class="stat"
                        :aria-pressed="stat.key ? trend === stat.key : !hasFilters"
                        :data-stat="stat.key"
                        @click="stat.key ? (trend = trend === stat.key ? '' : stat.key) : reset()"
                    >
                        <img :src="stat.icon" alt="" />
                        <span>{{ stat.label }}</span><span class="amount">{{ stat.total }}</span>
                    </Button>
                </div>
            </FantasySummary>
            <FantasyFilters
                ref="toolbar"
                v-model="query"
                :label="t('fantasy.market.search')"
                :placeholder="t('fantasy.market.searchHint')"
            >
                <template #leading>
                    <SegmentedControl
                        v-model="view.currency"
                        :options="currencyOptions()"
                        :label="t('fantasy.market.currency')"
                    />
                    <Button
                        size="sm"
                        :aria-pressed="pinsOnly"
                        :variant="pinsOnly ? 'primary' : 'secondary'"
                        @click="pinsOnly = !pinsOnly"
                    >
                        <template #icon><ArrowUpIcon class="zj-icon" /></template>{{ t('fantasy.market.pin') }}
                    </Button>
                    <IconButton
                        v-if="hasFilters && visible.length"
                        :icon="RefreshIcon"
                        :label="t('fantasy.filters.clear')"
                        v-tooltip="t('fantasy.filters.clear')"
                        @click="clearSearch"
                    />
                </template>
                <SelectField v-model="view.server" :label="t('fantasy.market.server')" :options="servers" truncate />
                <SelectField v-model="category" :options="categories" :label="t('fantasy.market.category')" truncate />
                <SegmentedControl
                    v-model="view.view"
                    :label="t('fantasy.market.view')"
                    :options="views"
                    presentation="icon"
                />
            </FantasyFilters>
            <SurfacePanel v-if="!warning && !visible.length" class="fantasy-panel" role="status">
                <EmptyState
                    class="fantasy-empty"
                    :icon="loading ? undefined : hasFilters ? SearchIcon : ChartColumnIcon"
                    :title="
                        t(
                            loading
                                ? 'fantasy.market.loading'
                                : hasFilters
                                  ? 'fantasy.market.noMatch'
                                  : 'fantasy.market.empty',
                        )
                    "
                >
                    <template v-if="hasFilters && !loading" #actions>
                        <Button size="sm" @click="clearSearch">{{ t('fantasy.filters.clear') }}</Button>
                    </template>
                </EmptyState>
            </SurfacePanel>
            <DragDropProvider v-else-if="!warning" :sensors="gridSensors" @drag-end="reorder">
                <component
                    :is="view.view === 'list' ? SurfacePanel : 'section'"
                    class="board"
                    role="region"
                    :class="{ 'table fantasy-panel': view.view === 'list' }"
                    :aria-label="t('fantasy.market.quotes')"
                    :aria-busy="loading"
                >
                    <header v-if="view.view === 'list'" class="headrow">
                        <span>{{ t('fantasy.market.item') }}</span><span>{{ t('fantasy.market.latest') }}</span
                        ><span>{{ t('fantasy.market.change') }}</span>
                        <span class="trend">{{ t('fantasy.market.trend') }}</span><span>{{
                            t('fantasy.market.recent')
                        }}</span
                        ><span>{{ t('fantasy.market.actions') }}</span>
                    </header>
                    <LiquidPriceCard
                        v-for="(row, index) in visible"
                        :key="row.key"
                        :row="row"
                        :index="index"
                        :pinned="pins.has(row.key)"
                        :list="view.view === 'list'"
                        :show-server="!view.server"
                        :can-sort="visible.length > 1"
                        @history="inspect(row)"
                        @record="edit('record', row)"
                        @pin="pin(row.key)"
                        @quick="openQuick(row)"
                    />
                </component>
            </DragDropProvider>
            <footer v-if="!warning && (pages > 1 || (hasFilters && visible.length))">
                <span role="status">{{ t('fantasy.market.count', { count: filtered.length }) }}</span>
                <Pagination
                    v-if="pages > 1"
                    v-model="page"
                    size="sm"
                    :page-count="pages"
                    :label="t('fantasy.market.quotes')"
                    v-bind="paginationLabels"
                />
            </footer>
            <MarketServers
                v-if="addingServer"
                v-model:open="addingServer"
                :names="serverNames"
                :selected="view.server"
                :unused="unusedServers"
                @select="chooseServer"
                @remove="removeServer"
            />
            <MarketHistory
                v-if="historyOpen && current"
                v-model:open="historyOpen"
                :row="current"
                @record="edit('record', current)"
                @icon="edit('icon', current)"
                @forget="edit('forget', current)"
                @quick="openQuick(current)"
                @edit="edit('correct', current, $event)"
                @remove="edit('delete', current, $event)"
            />
            <MarketEditor
                v-if="editing && editor"
                v-model:open="editing"
                :action="editor"
                :groups="groups"
                :store="store"
                :ledger="ledger"
                :currency="view.currency"
                :server="view.server"
                :servers="serverNames"
                @saved="saved"
                @refresh="refresh"
            />
            <MarketQuick
                v-if="quickOpen"
                v-model:open="quickOpen"
                :ledger="ledger"
                :quote="quick?.latest"
                :icon-id="quick?.item.iconId"
                @saved="recorded"
            />
        </template>
    </div>
</template>

<style scoped>
.market-page,
.board {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
}
.board {
    gap: 14px;
}
.market-page {
    gap: var(--zj-page-gap);
    container: market / inline-size;
}
footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
}
.market-summary {
    --summary-art: url('./icons/bazaar.svg');
}
footer,
.headrow {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.stat[data-stat='up'] .amount {
    color: var(--zj-status-danger-ink);
}
.stat[data-stat='down'] .amount {
    color: var(--zj-status-success-ink);
}
.stat:not(:first-child)[aria-pressed='true'] {
    background: var(--zj-row-hover);
    box-shadow: inset 0 0 0 1px var(--zj-focus);
}
:root[lang='en-US'] .filters {
    --filter-select-width: 142px;
}
.board {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
    gap: 12px;
}
.table {
    --columns: minmax(140px, 1.45fr) minmax(85px, 1fr) minmax(75px, 0.75fr) minmax(60px, 1fr) minmax(106px, 1fr) 117px
        28px;
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
    --zj-panel-padding: 0;
}
.headrow {
    display: grid;
    grid-template-columns: var(--columns);
    gap: 8px;
    padding: 12px;
}
.headrow span:last-child {
    grid-column: span 2;
    text-align: center;
}
footer :deep(.zj-pagination) {
    flex: 1 1 310px;
    --zj-pagination-align: end;
}
@container market (max-width: 789px) {
    .table {
        --columns: minmax(126px, 1fr) 1fr 76px 95px 90px 28px;
    }
    .trend {
        display: none;
    }
}
</style>
