<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { ArchiveIcon, HistoryIcon, PlusIcon } from '../../../ui/icons'
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { CharacterProfile, CharacterStore, WarehouseItem } from '../../../contracts/characters'
import type { OcrEngine } from '../../../contracts/ocr'
import { t } from '../../../localization'
import { orderedProfiles, profileLabel } from '../characters/roster'
import { readAccounts } from './automatic'
import { marketGroups } from './market'
import AccountBook from './AccountBook.vue'
import AccountPeriodPicker from './AccountPeriodPicker.vue'
import AccountDashboard from './AccountDashboard.vue'
import { bookEntries, bookQuery, type BookRanges, type HistoryFilter, type HistoryPeriod } from './account-dashboard'
import type { AccountEntry, Currency, EconomyStore, StockChange, StockItem } from '../../../contracts/economy'
import {
    Button,
    createMessageQueue,
    DateTimeField,
    Dialog,
    MessageHost,
    PageHeading,
    EmptyState,
    InlineNotice,
    SelectField,
    SurfacePanel,
    TextField,
} from '../../../ui'
import { isCalendarDay, isEarningsMonth, positiveInteger, today } from '../earnings/earnings-ledger'
import WarehouseInventory from './WarehouseInventory.vue'
import WarehousePage from './WarehousePage.vue'
import { estimateConsignmentFee, formatMoney, parseMoney, yuanInput } from './money'

type Mode = 'accounts' | 'warehouse'
type Action = 'account' | 'stock' | 'assign' | 'void'
const props = defineProps<{
    title: string
    mode: Mode
    store?: EconomyStore
    characters?: CharacterStore
    engine?: OcrEngine
}>()
const warehouse = shallowRef<WarehouseItem[]>([])
const sale = shallowRef<WarehouseItem>()
const day = ref(today())
const month = computed(() => day.value.slice(0, 7))
const ranges = ref<BookRanges>({ cny: 'month', coin: 'month' })
const period = computed(() => bookQuery(ranges.value, day.value))
const account = shallowRef<AccountEntry[]>([])
const scoped = computed(() => bookEntries(account.value, ranges.value, day.value))
const stock = shallowRef<StockItem[]>([])
const inventoryOpen = ref(false)
const inventoryTrades = shallowRef<AccountEntry[]>([])
const inventoryError = ref(false)
const inventoryLoading = ref(false)
let inventorySequence = 0
const market = shallowRef<ReturnType<typeof marketGroups>>(new Map())
const marketError = ref(false)
const itemOptions = computed(() => [
    { value: '', label: t('fantasy.stock.manual') },
    ...[...market.value.values()].map(({ key, item }) => ({
        value: key,
        label: [item.name, item.category, item.server].join(' · '),
    })),
])
function selectItem(key: string) {
    const item = market.value.get(key)?.item
    if (item) Object.assign(form.value, { name: item.name, category: item.category })
}
const loading = ref(false)
const warning = ref('')
const messages = createMessageQueue()
const original = shallowRef<AccountEntry>()
const profiles = shallowRef<CharacterProfile[]>([])
const roleError = ref(false)
const roles = computed(() => {
    const drafts = profiles.value.map((p) => p.draft)
    return [
        { value: '', label: t('fantasy.accounts.unassigned') },
        ...drafts.map((p) => ({ value: p.id, label: profileLabel(p, drafts) })),
    ]
})
const formError = ref('')
const action = ref<Action>()
const saving = ref(false)
const pending = shallowRef<() => Promise<void>>()
const accountHistory = ref(false)
const historyMonth = ref(month.value)
const historyPeriod = ref<HistoryPeriod>('month')
const historyFilter = ref<HistoryFilter>()
const historyRows = shallowRef<AccountEntry[]>([])
const historyLoading = ref(false)
const historyWarning = ref('')
let historySequence = 0
const directions = computed(
    () =>
        [
            { value: 'income', label: t('fantasy.accounts.sell') },
            { value: 'expense', label: t('fantasy.accounts.buy') },
        ] as const,
)
const currencies = computed(
    () =>
        [
            { value: 'coin', label: t('fantasy.market.coin') },
            { value: 'cny', label: t('fantasy.market.cny') },
        ] as const,
)
const dialogTitle = computed(() =>
    action.value === 'void'
        ? t('fantasy.biz.void')
        : action.value === 'account' && original.value
          ? t('fantasy.biz.adjust')
          : action.value === 'assign'
            ? t('fantasy.accounts.assign')
            : action.value === 'stock'
              ? t('fantasy.accounts.editStock')
              : t('fantasy.accounts.editor'),
)
const form = ref(blankForm())
let sequence = 0
let requestId = ''
let itemId = ''

const open = computed({
    get: () => Boolean(action.value),
    set: (value) => {
        if (!value) action.value = undefined
    },
})
const unavailable = computed(() => loading.value || !!warning.value)
const locked = computed(() => saving.value || !!pending.value)
const feeSources = computed(
    () =>
        [
            { value: 'coin', label: t('fantasy.accounts.coins') },
            { value: 'item', label: t('fantasy.accounts.goods') },
        ] as const,
)
const estimatedFee = computed(() => {
    const gross = parseMoney(form.value.amount, 'cny')
    if (gross === undefined) return undefined
    const fee = estimateConsignmentFee(gross, form.value.feeSource)
    return fee !== undefined && fee < gross ? fee : undefined
})
const feeEnabled = computed(() => form.value.currency === 'cny' && form.value.direction === 'income')
const exactFee = computed(() => parseMoney(form.value.fee, 'cny'))
const net = computed(() => {
    if (!feeEnabled.value) return undefined
    const gross = parseMoney(form.value.amount, 'cny')
    return gross !== undefined && exactFee.value !== undefined && gross > exactFee.value
        ? gross - exactFee.value
        : undefined
})
const inventoryOptions = computed(() => [
    { value: '-', label: t('fantasy.accounts.noStock') },
    ...(form.value.direction === 'expense' ? [{ value: '+', label: t('fantasy.accounts.linkNew') }] : []),
    ...stock.value
        .filter((row) => form.value.direction === 'expense' || row.quantity > 0 || row.id === original.value?.stock?.id)
        .map((row) => ({
            value: row.id,
            label: [
                t('fantasy.accounts.remaining', { name: row.name, category: row.category, n: row.quantity }),
                roles.value.find((r) => r.value === row.characterId)?.label,
            ]
                .filter(Boolean)
                .join(' · '),
        })),
])
const currentStock = computed(() => stock.value.find(({ id }) => id === form.value.stockId))
const focusAmount = computed(() => !!currentStock.value || !!sale.value || form.value.amountFirst)
function blankForm() {
    return {
        catalog: '',
        amountFirst: false,
        characterId: '',
        day: today(),
        name: '',
        category: '',
        currency: 'coin' as Currency,
        direction: 'income' as AccountEntry['direction'],
        amount: '',
        fee: '0',
        feeSource: 'coin' as 'coin' | 'item',
        channel: '',
        note: '',
        stockId: '-',
        quantity: '1',
        delta: '',
    }
}

async function loadProfiles() {
    if (!props.characters) return
    try {
        profiles.value = orderedProfiles(await props.characters.list(), props.characters.spaceId)
        roleError.value = false
    } catch {
        roleError.value = true
    }
}

function assign(row: AccountEntry) {
    start('assign')
    original.value = row
    form.value.characterId = row.characterId ?? ''
}

function correct(row: AccountEntry) {
    start('account')
    original.value = row
    sale.value = row.warehouse
    requestId = row.id
    Object.assign(form.value, {
        characterId: row.characterId ?? '',
        name: row.name,
        category: row.category,
        day: row.day,
        direction: row.direction,
        currency: row.currency,
        channel: row.channel,
        note: row.note,
        stockId: row.stock?.id ?? '-',
        quantity: String(row.stock?.quantity ?? 1),
        amount: row.currency === 'coin' ? String(row.amount) : yuanInput(row.amount),
        fee: yuanInput(row.fee),
    })
}
async function load() {
    if (!props.store) return
    const request = ++sequence
    const value = month.value
    warning.value = ''
    loading.value = true
    try {
        if (props.mode === 'accounts') {
            const [entries, items] = await Promise.all([
                readAccounts(props.store, value, period.value),
                props.store.listStock(),
            ])
            if (sequence === request) {
                account.value = entries
                stock.value = items
            }
        } else {
            const [trades, pieces, roster] = await Promise.all([
                props.store.listTrades(),
                props.characters?.listWarehouse(),
                props.characters?.list(),
            ])
            if (sequence !== request) return
            account.value = trades.filter((row) => row.warehouse)
            warehouse.value = pieces ?? []
            profiles.value = orderedProfiles(roster ?? [], props.characters?.spaceId)
        }
    } catch {
        if (sequence === request) warning.value = t('fantasy.accounts.readError')
    } finally {
        if (sequence === request) loading.value = false
    }
}

async function loadInventory() {
    const request = ++inventorySequence
    if (!inventoryOpen.value || !props.store) return
    inventoryLoading.value = true
    inventoryError.value = false
    try {
        const [trades, prices] = await Promise.all([
            props.store.listTrades(),
            Promise.all([props.store.listMarketItems(), props.store.listPrices()]).catch(() => undefined),
        ])
        if (request !== inventorySequence) return
        inventoryTrades.value = trades.filter((row) => row.stock)
        marketError.value = !prices
        market.value = prices ? marketGroups(...prices) : new Map()
    } catch {
        if (request === inventorySequence) inventoryError.value = true
    } finally {
        if (request === inventorySequence) inventoryLoading.value = false
    }
}

async function loadAccountHistory() {
    const request = ++historySequence
    historyLoading.value = false
    historyWarning.value = ''
    if (!props.store || !accountHistory.value) return
    const week = historyPeriod.value === 'week'
    const value = week ? month.value : historyMonth.value
    if (historyPeriod.value !== 'all' && !isEarningsMonth(value)) {
        historyWarning.value = t('fantasy.accounts.invalidMonth')
        return
    }
    historyLoading.value = true
    try {
        const weekly = { cny: 'week', coin: 'week' } as const
        const query = historyPeriod.value === 'week' ? bookQuery(weekly, day.value) : historyPeriod.value
        const entries = await readAccounts(props.store, value, query)
        if (request === historySequence) historyRows.value = week ? bookEntries(entries, weekly, day.value) : entries
    } catch {
        if (request === historySequence) historyWarning.value = t('fantasy.accounts.readError')
    } finally {
        if (request === historySequence) historyLoading.value = false
    }
}

function start(kind: Action, item?: StockItem, trade?: AccountEntry['direction']) {
    sale.value = undefined
    form.value = blankForm()
    requestId = crypto.randomUUID()
    itemId = item?.id ?? crypto.randomUUID()
    if (item) {
        form.value.characterId = item.characterId ?? ''
        form.value.name = item.name
        form.value.category = item.category
        form.value.stockId = item.id
    }
    if (trade) form.value.direction = trade
    original.value = undefined
    formError.value = ''
    pending.value = undefined
    action.value = kind
}

function sell(item: WarehouseItem) {
    start('account')
    sale.value = item
    Object.assign(form.value, {
        name: item.asset.name,
        category: item.group === 'equipment' ? '装备交易' : '召唤兽交易',
        currency: 'cny',
        channel: '藏宝阁',
    })
}

function bad(message: string) {
    formError.value = message
}

function submit() {
    const store = props.store
    if (!store || saving.value) return
    if (pending.value) {
        void write()
        return
    }
    const draft = form.value
    const name = currentStock.value?.name ?? draft.name.trim()
    const category = currentStock.value?.category ?? draft.category.trim()
    const owner = draft.characterId ? { characterId: draft.characterId } : {}
    if (action.value === 'void') {
        const previous = original.value
        if (!previous) return
        pending.value = () =>
            store.correctAccount(previous, { ...previous, voided: true, revision: (previous.revision ?? 0) + 1 })
    } else if (action.value === 'assign') {
        const previous = original.value
        if (!previous) return
        const { characterId: _old, ...base } = previous
        const entry = { ...base, ...owner }
        pending.value = () => store.recordAccount(entry, previous)
    } else if (!name || !category) bad(t('fantasy.accounts.missingName'))
    else if (action.value === 'stock') {
        const previousOwner = currentStock.value?.characterId ?? ''
        if (currentStock.value && draft.characterId !== previousOwner) {
            if (draft.delta.trim()) {
                bad(t('fantasy.stock.separate'))
                return
            }
            const request = { id: requestId, itemId, name, category, delta: 0, previousOwner, day: today(), ...owner }
            pending.value = () => store.changeStock(request)
            void write()
            return
        }
        const delta = Number(draft.delta)
        if (!/^[+-]?\d{1,9}$/.test(draft.delta.trim()) || !delta) {
            bad(t('fantasy.accounts.invalidDelta'))
            return
        }
        const request: StockChange = { id: requestId, itemId, name, category, delta, day: today(), ...owner }
        pending.value = () => store.changeStock(request)
    } else {
        const amount = parseMoney(draft.amount, draft.currency)
        if (!amount || !isCalendarDay(draft.day)) {
            bad(t('fantasy.accounts.invalidAmount'))
            return
        }
        const base = {
            id: requestId,
            day: draft.day,
            name,
            category,
            currency: draft.currency,
            amount,
            note: draft.note.trim(),
        }
        const linked = draft.stockId !== '-'
        const quantity = positiveInteger(draft.quantity)
        const fee = feeEnabled.value ? exactFee.value : 0
        if (fee === undefined || fee >= amount) {
            bad(t('fantasy.accounts.invalidFee'))
            return
        }
        if (linked && (!quantity || (draft.stockId === '+' ? draft.direction !== 'expense' : !currentStock.value))) {
            bad(t('fantasy.accounts.invalidStock'))
            return
        }
        const entry: AccountEntry = {
            ...base,
            ...owner,
            ...(sale.value ? { warehouse: sale.value } : {}),
            direction: draft.direction,
            fee,
            channel: draft.channel.trim(),
            ...(linked && quantity ? { stock: { id: draft.stockId === '+' ? itemId : draft.stockId, quantity } } : {}),
        }
        const previous = original.value
        pending.value = previous
            ? () => store.correctAccount(previous, { ...entry, revision: (previous.revision ?? 0) + 1 })
            : () => store.recordAccount(entry)
    }
    if (pending.value) void write()
}

async function write() {
    const task = pending.value
    if (!task || saving.value) return
    saving.value = true
    formError.value = ''
    try {
        await task()
        const savedMonth = form.value.day.slice(0, 7)
        if (original.value && accountHistory.value && action.value === 'account' && historyPeriod.value !== 'all')
            historyMonth.value = savedMonth
        void load()
        if (accountHistory.value) void loadAccountHistory()
        messages.success(t('fantasy.accounts.saved'))
        pending.value = undefined
        action.value = undefined
    } catch (error) {
        if (error === 'character-unavailable') {
            pending.value = undefined
            formError.value = t('fantasy.accounts.missing')
            form.value.characterId = ''
            await loadProfiles()
        } else if (error === 'invalid-input' || error === 'insufficient-stock' || error === 'conflict') {
            pending.value = undefined
            formError.value =
                error === 'insufficient-stock'
                    ? t('fantasy.accounts.insufficient')
                    : error === 'conflict'
                      ? t('fantasy.accounts.conflict')
                      : t('fantasy.accounts.invalid')
            if (error === 'conflict') {
                void load()
                if (accountHistory.value) void loadAccountHistory()
            }
        } else formError.value = t('fantasy.accounts.uncertain')
    } finally {
        saving.value = false
    }
}

function abandon() {
    pending.value = undefined
    action.value = undefined
    void load()
    if (accountHistory.value) void loadAccountHistory()
}

if (props.mode === 'accounts') {
    void loadProfiles()
    const checkDay = () => {
        if (!document.hidden) day.value = today()
    }
    const timer = window.setInterval(checkDay, 60_000)
    document.addEventListener('visibilitychange', checkDay)
    onUnmounted(() => {
        window.clearInterval(timer)
        document.removeEventListener('visibilitychange', checkDay)
    })
}
watch([day, period], load, { immediate: true })
watch([inventoryOpen, stock], loadInventory)
watch([accountHistory, historyMonth, historyPeriod, day], () => {
    if (!accountHistory.value) historyRows.value = []
    void loadAccountHistory()
})

function openAccountHistory(filter?: HistoryFilter) {
    historyFilter.value = filter
    historyMonth.value = month.value
    historyPeriod.value = filter
        ? ranges.value[filter.currency]
        : ranges.value.cny === ranges.value.coin
          ? ranges.value.cny
          : period.value
    accountHistory.value = true
}
useFantasyUpdates(
    ['order', 'account', 'movement', 'stock', 'warehouse', 'profile', 'earning', 'role', 'session'],
    () => {
        void loadProfiles()
        void load()
    },
)
</script>

<template>
    <div class="economy-page" :class="{ 'warehouse-page': mode === 'warehouse' }">
        <MessageHost :queue="messages" />
        <PageHeading v-if="mode === 'accounts' || !store" :title="title">
            <template v-if="store" #actions>
                <Button
                    v-if="stock.length"
                    aria-haspopup="dialog"
                    :disabled="unavailable"
                    @click="inventoryOpen = true"
                >
                    <template #icon><ArchiveIcon class="zj-icon" /></template>{{ t('fantasy.stock.manageItems') }}
                </Button>
                <Button aria-haspopup="dialog" @click="openAccountHistory()">
                    <template #icon><HistoryIcon class="zj-icon" /></template>{{ t('fantasy.accounts.historyButton') }}
                </Button>
                <Button variant="primary" :disabled="unavailable" aria-haspopup="dialog" @click="start('account')">
                    <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.accounts.add') }}
                </Button>
            </template>
        </PageHeading>
        <SurfacePanel v-if="!store" class="fantasy-panel">
            <EmptyState
                class="fantasy-empty"
                :title="t('fantasy.accounts.desktop', { title })"
                :icon="mode === 'warehouse' ? ArchiveIcon : HistoryIcon"
            />
        </SurfacePanel>
        <template v-else>
            <InlineNotice v-if="roleError" role="alert" tone="warning">
                {{ t('fantasy.accounts.roleError') }}
                <template #actions
                    ><Button size="sm" @click="loadProfiles">{{ t('common.retry') }}</Button></template
                >
            </InlineNotice>
            <AccountDashboard
                v-if="mode === 'accounts'"
                v-model:ranges="ranges"
                :entries="scoped"
                :roles="roles"
                :busy="loading"
                :warning="warning"
                @retry="load"
                @assign="assign"
                @history="openAccountHistory"
                @record="
                    (draft) => {
                        start('account')
                        Object.assign(form, draft, { amountFirst: !!draft.name })
                    }
                "
            />
            <WarehousePage
                v-else-if="characters"
                :title="title"
                :store="characters"
                :engine="engine"
                :loading="loading"
                :warning="warning"
                :profiles="profiles"
                :items="warehouse"
                :trades="account"
                @refresh="load"
                @sell="sell"
                @inspect="assign"
            />
            <Dialog
                v-if="mode === 'accounts'"
                v-model:open="inventoryOpen"
                :title="t('fantasy.stock.manageItems')"
                size="lg"
            >
                <p v-if="inventoryError || warning" role="alert">
                    {{ warning || t('fantasy.accounts.readError') }}
                    <Button size="sm" @click="warning ? load() : loadInventory()">{{ t('common.retry') }}</Button>
                </p>
                <WarehouseInventory
                    v-else-if="inventoryOpen"
                    :items="stock"
                    :trades="inventoryTrades"
                    :market="market"
                    :market-error="marketError"
                    :roles="roles"
                    :profiles="profiles"
                    :inert="inventoryLoading || loading"
                    :aria-busy="inventoryLoading || loading"
                    @inspect="assign"
                    @trade="(row, direction) => start('account', row, direction)"
                    @adjust="(row) => start('stock', row)"
                />
                <template #footer>
                    <Button
                        variant="primary"
                        :disabled="unavailable || inventoryLoading || inventoryError"
                        @click="start('stock')"
                    >
                        <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.accounts.newItem') }}
                    </Button>
                </template>
            </Dialog>

            <Dialog
                v-if="mode === 'accounts'"
                v-model:open="accountHistory"
                class="history-dialog"
                :title="t('fantasy.accounts.history')"
                size="lg"
            >
                <div v-if="accountHistory" class="economy-form">
                    <AccountPeriodPicker v-model:month="historyMonth" v-model:period="historyPeriod" />
                    <AccountBook
                        :initial="historyFilter"
                        :period="historyPeriod"
                        :month="historyMonth"
                        :entries="historyRows"
                        :roles="roles"
                        :busy="historyLoading"
                        :warning="historyWarning"
                        @retry="loadAccountHistory"
                        @assign="assign"
                    />
                </div>
            </Dialog>
            <Dialog
                v-model:open="open"
                :title="dialogTitle"
                :dismissible="!locked"
                :size="action === 'account' ? 'lg' : 'md'"
            >
                <form v-if="open" class="economy-form" @submit.prevent="submit">
                    <fieldset class="economy-fields" :class="{ trade: action === 'account' }" :disabled="locked">
                        <template v-if="action === 'void' && original">
                            <p>
                                {{ original.name }} ·
                                {{ formatMoney(original.amount - original.fee, original.currency) }}
                            </p>
                            <p>{{ t('fantasy.biz.voidHint') }}</p>
                        </template>
                        <template v-if="action === 'assign' && original">
                            <div class="economy-actions">
                                <Button size="sm" @click="correct(original)">{{ t('fantasy.biz.adjust') }}</Button>
                                <Button size="sm" @click="action = 'void'">{{ t('fantasy.biz.void') }}</Button>
                            </div>
                            <p>
                                {{ original.name }} ·
                                {{ formatMoney(original.amount - original.fee, original.currency) }}
                            </p>
                            <p class="muted">{{ t('fantasy.accounts.assignHint') }}</p>
                        </template>
                        <template v-if="action === 'account'">
                            <DateTimeField
                                v-model="form.day"
                                :label="t('fantasy.accounts.date')"
                                type="date"
                                required
                            />
                            <SelectField
                                :disabled="!!original || !!sale"
                                v-model="form.direction"
                                :label="t('fantasy.accounts.direction')"
                                :options="directions"
                                @update:model-value="form.stockId = '-'"
                            />
                        </template>
                        <SelectField
                            v-if="action !== 'void'"
                            :disabled="action === 'account' && !!original"
                            v-model="form.characterId"
                            :label="t('fantasy.accounts.owner')"
                            :options="roles"
                            truncate
                            :autofocus="action === 'assign'"
                        />
                        <SelectField
                            v-if="action === 'stock' && !currentStock && itemOptions.length > 1"
                            v-model="form.catalog"
                            :label="t('fantasy.stock.catalog')"
                            :options="itemOptions"
                            truncate
                            @update:model-value="selectItem"
                        />
                        <template v-if="action === 'stock' || action === 'account'">
                            <TextField
                                v-model="form.name"
                                :label="t('fantasy.accounts.project')"
                                maxlength="80"
                                :disabled="!!currentStock || !!sale"
                                required
                                :autofocus="!focusAmount"
                            />
                            <TextField
                                v-model="form.category"
                                :label="t('fantasy.accounts.category')"
                                maxlength="40"
                                :disabled="!!currentStock || !!sale"
                                required
                            />
                        </template>
                        <p
                            v-if="
                                action === 'stock' &&
                                currentStock &&
                                form.characterId !== (currentStock.characterId ?? '')
                            "
                            class="muted"
                        >
                            {{ t('fantasy.stock.transfer') }}
                        </p>
                        <TextField
                            v-if="action === 'stock'"
                            :required="!currentStock || form.characterId === (currentStock.characterId ?? '')"
                            v-model="form.delta"
                            :label="t('fantasy.accounts.delta')"
                            inputmode="numeric"
                        />
                        <template v-if="action === 'account'">
                            <TextField
                                v-model="form.channel"
                                :label="t('fantasy.accounts.channelField')"
                                maxlength="60"
                            />
                            <SelectField
                                v-model="form.currency"
                                :label="t('fantasy.accounts.currency')"
                                :options="currencies"
                            />
                            <div :class="{ wide: !feeEnabled }">
                                <TextField
                                    v-model="form.amount"
                                    :label="t('fantasy.accounts.gross')"
                                    :inputmode="form.currency === 'cny' ? 'decimal' : 'numeric'"
                                    required
                                    :autofocus="focusAmount"
                                />
                            </div>
                            <TextField
                                v-if="feeEnabled"
                                v-model="form.fee"
                                :label="t('fantasy.accounts.actualFee')"
                                inputmode="decimal"
                                required
                            />
                            <details v-if="feeEnabled && form.channel.trim() === '藏宝阁'" class="fee-reference">
                                <summary>{{ t('fantasy.accounts.estimate') }}</summary>
                                <p class="muted">{{ t('fantasy.accounts.source') }}</p>
                                <div class="fee-actions">
                                    <SelectField
                                        v-model="form.feeSource"
                                        :label="t('fantasy.accounts.feeType')"
                                        :options="feeSources"
                                    />
                                    <Button
                                        v-if="estimatedFee !== undefined"
                                        @click="form.fee = yuanInput(estimatedFee)"
                                    >
                                        {{ t('fantasy.accounts.useFee', { fee: formatMoney(estimatedFee, 'cny') }) }}
                                    </Button>
                                    <p v-else>{{ t('fantasy.accounts.feePrompt') }}</p>
                                </div>
                            </details>
                            <SelectField
                                v-if="!sale"
                                :disabled="!!original"
                                @update:model-value="
                                    (id) =>
                                        (form.characterId =
                                            stock.find((s) => s.id === id)?.characterId ?? form.characterId)
                                "
                                v-model="form.stockId"
                                :label="t('fantasy.accounts.linkStock')"
                                :options="inventoryOptions"
                                truncate
                            />
                            <TextField
                                v-if="form.stockId !== '-'"
                                v-model="form.quantity"
                                :label="t('fantasy.accounts.quantity')"
                                inputmode="numeric"
                                required
                            />
                            <div :class="{ wide: form.stockId === '-' }">
                                <TextField v-model="form.note" :label="t('fantasy.accounts.note')" maxlength="500" />
                            </div>
                        </template>
                    </fieldset>
                    <p v-if="formError" role="alert">{{ formError }}</p>
                    <div class="economy-actions">
                        <p v-if="net !== undefined && action === 'account'">
                            {{ t('fantasy.accounts.netHint', { amount: formatMoney(net, 'cny') }) }}
                        </p>
                        <Button v-if="pending" :disabled="saving" @click="abandon">{{
                            t('fantasy.accounts.exit')
                        }}</Button>
                        <Button variant="primary" type="submit" :loading="saving">{{
                            pending
                                ? t('fantasy.accounts.retry')
                                : action === 'void'
                                  ? t('fantasy.biz.confirm')
                                  : t('fantasy.accounts.save')
                        }}</Button>
                    </div>
                </form>
            </Dialog>
        </template>
    </div>
</template>

<style scoped>
.history-dialog :deep(.zj-dialog-body) {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
}
.history-dialog .economy-form {
    grid-template-rows: auto minmax(0, 1fr);
}
.economy-form,
.economy-fields {
    display: grid;
    gap: 12px;
    min-width: 0;
}
.economy-page {
    display: grid;
    gap: var(--zj-page-gap);
    min-width: 0;
    container: economy / inline-size;
}
.warehouse-page {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
}
.economy-actions p {
    color: var(--zj-status-success-ink);
}
.economy-fields {
    margin: 0;
    padding: 0;
    border: 0;
    overflow-wrap: anywhere;
}
.trade {
    grid-template-columns: repeat(3, minmax(0, 1fr));
}
.wide {
    grid-column: span 2;
}
.fee-reference {
    grid-column: 1 / -1;
}
.economy-form p {
    margin: 0;
}
.muted {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption);
}
.fee-reference summary {
    cursor: pointer;
}
.fee-reference p {
    margin-block: 6px;
}
.fee-actions,
.economy-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: end;
}
.economy-actions {
    justify-content: flex-end;
    align-items: center;
}
.economy-actions p {
    margin-inline-end: auto;
}
@media (max-height: 720px) {
    .economy-form,
    .economy-fields {
        gap: 8px;
    }
}
</style>
