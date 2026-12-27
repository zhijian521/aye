<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { ChartColumnIcon, NotebookIcon, PlusIcon, ResetIcon } from '../../../ui/icons'
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'

import {
    Button,
    DateTimeField,
    Dialog,
    EmptyState,
    IconButton,
    PageHeading,
    Pagination,
    SelectField,
    SurfacePanel,
    TextField,
    vTooltip,
} from '../../../ui'
import type { EarningsEntry, EarningsStore, PointCardRole } from '../../../contracts/earnings'
import LedgerEntryPreview from './LedgerEntryPreview.vue'
import LedgerCorrection from './LedgerCorrection.vue'
import EarningsReport from './EarningsReport.vue'
import MarketIcon from '../economy/MarketIcon.vue'
import moneyIcon from '../goals/icons/money.svg'
import goodsIcon from '../economy/icons/goods.svg'
import { paginationLabels } from '../../../localization/pagination'
import { coinText, harvestRows, ledgerCoins, receiptGroups, recordedTime } from './ledger-report'
import { t } from '../../../localization'
import PointCards from './PointCards.vue'
import QuickEarnings from './QuickEarnings.vue'
import LedgerCoinField from './LedgerCoinField.vue'
import {
    coinUnits,
    parseCoinUnits,
    allocateQuickCoins,
    createEarningsEntry,
    isEarningsMonth,
    ledgerErrorMessage,
    MAX_EARNINGS_NOTE_LENGTH,
    numberFormat,
    today,
} from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'

const props = defineProps<{ store?: EarningsStore }>()
const timers = useTemplateRef('timers')
const receiptList = useTemplateRef('receiptList')
const latestId = ref('')
let highlightTimer: ReturnType<typeof setTimeout>
const reportOpen = ref(false)
const groupOpen = ref(false)
const groupEntries = shallowRef<EarningsEntry[]>([])
const removal = shallowRef<EarningsEntry>()
const removeError = ref('')
const removing = computed({
    get: () => !!removal.value,
    set: (value) => {
        if (!value) removal.value = undefined
    },
})
const day = ref(today())
const occurredOn = ref(day.value)
const roles = shallowRef<readonly PointCardRole[]>([])
const availableRoles = computed(() => roles.value.filter((role) => !role.unavailable))
const roleNames = computed(() => new Map(roles.value.map((role) => [role.id, role.name])))
const showHistory = ref(false)
const writes = useLedgerWrites(props.store)
const { pending, busy: saving, error: saveError } = writes.manual
const editingEntry = shallowRef<EarningsEntry>()
const correctionOpen = ref(Boolean(writes.correction.pending.value) && !writes.correction.busy.value)
const correctionFeedback = ref('')
const showManual = ref(Boolean(pending.value))
const todayTitle = useTemplateRef('todayTitle')
const todayEntries = shallowRef<readonly EarningsEntry[]>()
const todayError = ref('')
const harvest = computed(() => harvestRows(todayEntries.value ?? [], ''))
const receipts = computed(() => receiptGroups(harvest.value))
const total = computed(() => harvest.value.reduce((n, item) => n + item.amount, 0n))
const units = computed(() => harvest.value.reduce((n, item) => n + item.quantity, 0n))
let todaySequence = 0

const month = ref(occurredOn.value.slice(0, 7))
const amount = ref(pending.value ? coinUnits(pending.value.amountCoins) : '')
const note = ref(pending.value?.note ?? '')
if (pending.value) occurredOn.value = pending.value.occurredOn
if (!pending.value) saveError.value = ''
const saveStatus = ref('')
const rows = shallowRef<readonly EarningsEntry[]>()
const historyRole = ref('')
const historyQuery = ref('')
const historyDay = ref('')
const historyDates = computed(() => [
    { value: '', label: t('fantasy.ledger.allDates') },
    ...Array.from(new Set(rows.value?.map((row) => row.occurredOn)))
        .sort()
        .reverse()
        .map((value) => ({ value, label: value })),
])
watch(month, () => {
    historyDay.value = ''
})
const historyRoleOptions = computed(() => [
    { value: '', label: t('fantasy.ledger.allRoles') },
    { value: ':unassigned', label: t('fantasy.ledger.unassigned') },
    ...roles.value.map(({ id, name }) => ({ value: id, label: name })),
])
const historyRows = computed(() => {
    const role = historyRole.value
    const query = historyQuery.value.trim().toLocaleLowerCase()
    return (rows.value ?? []).filter(({ quick, note, occurredOn }) => {
        if (historyDay.value && occurredOn !== historyDay.value) return false
        if (role === ':unassigned' && (quick?.roleId || quick?.splitRoleIds?.length)) return false
        if (role && role !== ':unassigned' && quick?.roleId !== role && !quick?.splitRoleIds?.includes(role))
            return false
        return !query || `${quick?.name ?? ''} ${note}`.toLocaleLowerCase().includes(query)
    })
})
const historyPage = ref(1)
const historySize = 8
const historyPages = computed(() => Math.max(1, Math.ceil(historyRows.value.length / historySize)))
const historySlice = computed(() =>
    historyRows.value.slice((historyPage.value - 1) * historySize, historyPage.value * historySize),
)
watch([month, historyRole, historyQuery, historyDay], () => {
    historyPage.value = 1
})
watch(historyRows, () => {
    if (rows.value) historyPage.value = Math.min(historyPage.value, historyPages.value)
})
function resetFilters() {
    historyDay.value = ''
    historyRole.value = ''
    historyQuery.value = ''
    historyPage.value = 1
}
const loadError = ref('')
let loadSequence = 0
let disposed = false

const formMessages = computed(() => ({
    'invalid-day': t('fantasy.ledger.invalidDay'),
    'invalid-direction': t('fantasy.ledger.invalidDirection'),
    'invalid-id': t('fantasy.ledger.invalidId'),
    'invalid-amount': t('fantasy.ledger.invalidAmount'),
    'invalid-note': t('fantasy.ledger.invalidNote', { max: MAX_EARNINGS_NOTE_LENGTH }),
}))

function formatAllocation(entry: EarningsEntry, summary = false) {
    const shares = allocateQuickCoins(entry)
    if (summary && shares.length > 1) return t('fantasy.ledger.splitCount', { n: shares.length })
    return shares
        .map(({ id, amountCoins }) => {
            const name = roleNames.value.get(id) ?? id
            return shares.length > 1 ? t('fantasy.ledger.shareLine', { name, amount: coinText(amountCoins) }) : name
        })
        .join(' · ')
}

function openCorrection(entry: EarningsEntry) {
    editingEntry.value = entry
    correctionFeedback.value = ''
    correctionOpen.value = true
}

function refreshCorrection(saved: boolean) {
    groupOpen.value = false
    correctionFeedback.value = saved ? t('fantasy.ledger.edited') : t('fantasy.ledger.checkHistory')
    refreshDaily()
    if (showHistory.value) void loadMonth()
}

async function loadToday(added?: EarningsEntry) {
    if (!props.store) return
    const sequence = ++todaySequence
    const currentDay = today()
    if (day.value !== currentDay) todayEntries.value = undefined
    day.value = currentDay
    todayError.value = ''
    try {
        const entries = await props.store.listQuickEntriesForDay(currentDay, true)
        if (sequence !== todaySequence) return
        todayEntries.value = entries
        if (added && entries.some((row) => row.id === added.id)) {
            await nextTick()
            if (sequence !== todaySequence) return
            if (receiptList.value) receiptList.value.scrollTop = 0
            latestId.value = added.id
            clearTimeout(highlightTimer)
            highlightTimer = setTimeout(() => {
                latestId.value = ''
            }, 1800)
        }
    } catch (cause) {
        if (sequence === todaySequence) todayError.value = ledgerErrorMessage(cause) || t('fantasy.ledger.dayError')
    }
}

function refreshDaily() {
    void loadToday()
}

function showReceipt(parts: typeof harvest.value) {
    if (parts.length === 1) return openCorrection(parts[0].entry)
    groupEntries.value = parts.map((part) => part.entry)
    groupOpen.value = true
}

function askRemove(entry: EarningsEntry) {
    removeError.value = ''
    removal.value = entry
}

async function remove() {
    const entry = removal.value
    if (!entry || !props.store || writes.removing.value || writes.restoring.value) return
    writes.removing.value = true
    try {
        await props.store.removeEntry(entry)
        removal.value = undefined
        groupOpen.value = false
        correctionFeedback.value = ''
        refreshDaily()
        if (showHistory.value) void loadMonth()
    } catch (cause) {
        removeError.value = ledgerErrorMessage(cause) || t('fantasy.ledger.retry')
        refreshDaily()
        if (showHistory.value) void loadMonth()
    } finally {
        writes.removing.value = false
    }
}

function refreshQuick(entry?: EarningsEntry) {
    void loadToday(entry)
    if (showHistory.value && month.value === today().slice(0, 7)) void loadMonth()
}

async function loadMonth(value = month.value) {
    if (!props.store) return
    const sequence = ++loadSequence
    rows.value = undefined
    loadError.value = ''
    if (!isEarningsMonth(value)) {
        loadError.value = t('fantasy.ledger.monthError')
        return
    }

    try {
        const entries = await props.store.listMonth(value)
        if (sequence !== loadSequence) return
        rows.value = entries
        if (!entries.some((entry) => entry.occurredOn === historyDay.value)) historyDay.value = ''
    } catch (error) {
        if (sequence === loadSequence) loadError.value = ledgerErrorMessage(error) || t('fantasy.ledger.historyError')
    }
}

function showEntryMonth(entry: EarningsEntry) {
    const entryMonth = entry.occurredOn.slice(0, 7)
    if (month.value !== entryMonth) month.value = entryMonth
    else if (showHistory.value) void loadMonth()
}

async function saveEntry() {
    if (!props.store || writes.restoring.value || saving.value) return
    saveStatus.value = ''
    saveError.value = ''
    let entry = pending.value
    if (!entry) {
        const result = createEarningsEntry({
            id: globalThis.crypto?.randomUUID?.() ?? '',
            occurredOn: occurredOn.value,
            direction: 'income',
            amountCoinsText: String(parseCoinUnits(amount.value) ?? ''),
            note: note.value,
        })
        if ('error' in result) {
            saveError.value = formMessages.value[result.error]
            return
        }
        entry = { ...result.entry, recordedAt: Date.now() }
        pending.value = entry
    }

    saving.value = true
    try {
        await props.store.saveEntry(entry)
        pending.value = undefined
    } catch (error) {
        const message = ledgerErrorMessage(error)
        if (message) pending.value = undefined
        saveError.value = message || t('fantasy.ledger.saveUnconfirmed')
        return
    } finally {
        saving.value = false
    }

    if (disposed) return
    showManual.value = false
    amount.value = ''
    note.value = ''
    saveStatus.value = t('fantasy.ledger.saved')
    showEntryMonth(entry)
    void loadToday(entry)
}

function abandonRetry() {
    if (!pending.value || saving.value) return
    showEntryMonth(pending.value)
    pending.value = undefined
    amount.value = ''
    note.value = ''
    saveError.value = ''
    saveStatus.value = t('fantasy.ledger.abandoned')
}

if (saving.value) {
    watch(
        saving,
        () => {
            if (!pending.value && !saveError.value) {
                showManual.value = false
                amount.value = ''
                note.value = ''
                saveStatus.value = t('fantasy.ledger.saved')
                refreshDaily()
                if (showHistory.value) void loadMonth()
            }
        },
        { once: true },
    )
}
watch([month, showHistory], ([value, open]) => {
    if (open) void loadMonth(value)
})
refreshDaily()
watch(
    () => timers.value?.summaryDay,
    (current) => {
        if (current && current !== day.value) refreshDaily()
    },
)
onUnmounted(() => {
    disposed = true
    loadSequence += 1
    todaySequence += 1
    clearTimeout(highlightTimer)
})

function openManual() {
    saveStatus.value = ''
    showManual.value = true
}
useFantasyUpdates(['earning', 'role', 'link'], refreshDaily)
</script>

<template>
    <div class="earnings-view">
        <PageHeading :title="t('nav.earnings')">
            <template v-if="store" #actions>
                <Button variant="ghost" aria-haspopup="dialog" @click="openManual">
                    <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template
                    >{{ t('fantasy.ledger.note') }}
                </Button>
                <Button variant="primary" aria-haspopup="dialog" @click="reportOpen = true">
                    <template #icon><ChartColumnIcon class="zj-icon" aria-hidden="true" /></template
                    >{{ t('fantasy.ledger.board') }}
                </Button>
            </template>
        </PageHeading>

        <p v-if="correctionFeedback && !showHistory" role="status">{{ correctionFeedback }}</p>
        <Button
            v-if="writes.correction.pending.value && !correctionOpen"
            :loading="writes.correction.busy.value"
            @click="correctionOpen = true"
            >{{ t('fantasy.ledger.pendingEdit') }}</Button
        >
        <SurfacePanel v-if="!store" variant="raised" class="fantasy-panel">
            <EmptyState :title="t('fantasy.ledger.desktopOnly')" :description="t('fantasy.ledger.browserHint')" />
        </SurfacePanel>

        <template v-else>
            <EarningsReport
                v-if="reportOpen"
                v-model:open="reportOpen"
                :store="store"
                :roles="roles"
                :day="day"
                :now="timers?.now ?? Date.now()"
                :live-sessions="timers?.summarySessions"
                :timer-error="timers?.summaryUnavailable"
                @retry-timers="timers?.refreshOnline()"
            />
            <PointCards ref="timers" :store="store" @roles="roles = $event">
                <template #income>
                    <div class="stat">
                        <img :src="moneyIcon" alt="" /><span>{{ t('fantasy.ledger.income') }}</span>
                        <span class="amount positive">{{
                            todayEntries && !todayError ? ledgerCoins(total) : '—'
                        }}</span>
                    </div>
                    <div class="stat">
                        <img :src="goodsIcon" alt="" /><span>{{ t('fantasy.ledger.units') }}</span>
                        <span class="amount">{{
                            todayEntries && !todayError
                                ? t('fantasy.ledger.pieces', { n: numberFormat.format(units) })
                                : '—'
                        }}</span>
                    </div>
                </template>
            </PointCards>
            <div class="earnings-desk">
                <QuickEarnings
                    :store="store"
                    :roles="availableRoles"
                    :day-count="harvest.length"
                    @recorded="refreshQuick"
                    @verify="refreshQuick"
                    @today="todayTitle?.focus()"
                />
                <SurfacePanel
                    as="section"
                    variant="raised"
                    class="earnings-today fantasy-panel"
                    aria-labelledby="earnings-today-title"
                >
                    <header class="earnings-section-heading">
                        <h2 id="earnings-today-title" ref="todayTitle" tabindex="-1">
                            {{ t('fantasy.ledger.records') }}
                        </h2>
                        <span class="earnings-count">{{ t('fantasy.ledger.entries', { n: harvest.length }) }}</span>
                        <IconButton
                            :icon="ResetIcon"
                            size="sm"
                            :label="t('fantasy.ledger.undo')"
                            v-tooltip="t('fantasy.ledger.undo')"
                            :disabled="
                                !harvest.length ||
                                !!todayError ||
                                writes.restoring.value ||
                                !!writes.correction.pending.value
                            "
                            @click="askRemove(harvest[0].entry)"
                        />
                        <IconButton
                            :icon="NotebookIcon"
                            size="sm"
                            :label="t('fantasy.ledger.history')"
                            v-tooltip="t('fantasy.ledger.history')"
                            aria-haspopup="dialog"
                            @click="showHistory = true"
                        />
                    </header>
                    <template v-if="todayError">
                        <p role="alert" class="earnings-feedback">{{ todayError }}</p>
                        <Button variant="ghost" size="sm" @click="loadToday()">{{
                            t('fantasy.ledger.retryRead')
                        }}</Button>
                    </template>
                    <p v-else-if="!todayEntries" class="earnings-feedback" role="status">
                        {{ t('fantasy.ledger.loadingDay') }}
                    </p>
                    <p v-else-if="!receipts.length" class="earnings-receipt-empty">
                        {{ t('fantasy.ledger.emptyDay') }}
                    </p>
                    <ul v-else ref="receiptList" class="earnings-receipts" :aria-label="t('fantasy.ledger.todayList')">
                        <li
                            v-for="receipt in receipts"
                            :key="receipt.entry.id"
                            :class="{
                                'just-recorded': latestId && receipt.parts.some((row) => row.entry.id === latestId),
                            }"
                        >
                            <button
                                class="earnings-receipt"
                                type="button"
                                aria-haspopup="dialog"
                                :disabled="writes.restoring.value || !!writes.correction.pending.value"
                                v-tooltip:left="
                                    receipt.entry.quick
                                        ? t('fantasy.ledger.perItem', {
                                              amount: coinText(receipt.entry.quick.unitCoins),
                                          })
                                        : receipt.name
                                "
                                @click="showReceipt(receipt.parts)"
                            >
                                <MarketIcon :name="receipt.name" />
                                <span class="receipt-description">
                                    <span
                                        >{{ receipt.name || t('fantasy.ledger.note') }}
                                        <small v-if="receipt.quantity"
                                            >×{{ numberFormat.format(receipt.quantity) }}</small
                                        ></span
                                    >
                                    <small>{{
                                        [
                                            receipt.parts.length > 1
                                                ? t('fantasy.ledger.entries', { n: receipt.parts.length })
                                                : recordedTime(receipt.entry),
                                            formatAllocation(receipt.entry, true) || t('fantasy.ledger.unknown'),
                                        ]
                                            .filter(Boolean)
                                            .join(' · ')
                                    }}</small>
                                </span>
                                <span class="positive">+{{ ledgerCoins(receipt.amount) }}</span>
                            </button>
                        </li>
                    </ul>
                </SurfacePanel>
            </div>

            <Dialog :close-label="t('common.closeDialog')" v-model:open="groupOpen" :title="t('fantasy.ledger.detail')">
                <ul class="earnings-list">
                    <li v-for="entry in groupEntries" :key="entry.id">
                        {{ recordedTime(entry) }} {{ entry.quick?.name }} ×{{ entry.quick?.quantity }} ·
                        {{ ledgerCoins(entry.amountCoins) }}
                        <span>{{ formatAllocation(entry) }}</span>
                        <Button size="sm" @click="openCorrection(entry)">{{ t('fantasy.ledger.edit') }}</Button>
                    </li>
                </ul>
            </Dialog>
            <Dialog
                :close-label="t('common.closeDialog')"
                v-model:open="removing"
                :title="t('fantasy.ledger.delete')"
                :dismissible="!writes.removing.value"
            >
                <LedgerEntryPreview v-if="removal" :entry="removal" :names="roleNames" />
                <p v-if="removeError" role="alert">{{ removeError }}</p>
                <template #footer>
                    <div class="earnings-toolbar removal-actions">
                        <Button autofocus :disabled="writes.removing.value" @click="removing = false">{{
                            t('fantasy.ledger.cancel')
                        }}</Button>
                        <Button variant="primary" :loading="writes.removing.value" @click="remove">{{
                            t('fantasy.ledger.confirm')
                        }}</Button>
                    </div>
                </template>
            </Dialog>
            <p v-if="saveStatus && !showManual" role="status" class="earnings-sr-only">{{ saveStatus }}</p>
            <Dialog
                :close-label="t('common.closeDialog')"
                v-model:open="showManual"
                :title="t('fantasy.ledger.note')"
                size="sm"
                :dismissible="!saving"
            >
                <form class="earnings-form manual-form" novalidate @submit.prevent="saveEntry">
                    <TextField
                        v-model="note"
                        :label="t('fantasy.ledger.entryName')"
                        autofocus
                        autocomplete="off"
                        :disabled="Boolean(pending)"
                    />
                    <LedgerCoinField
                        v-model="amount"
                        presentation="large"
                        :label="t('fantasy.ledger.amountField')"
                        required
                        :disabled="Boolean(pending)"
                    />
                    <DateTimeField
                        :label="t('fantasy.ledger.entryDay')"
                        v-model="occurredOn"
                        type="date"
                        required
                        :disabled="Boolean(pending)"
                    />
                    <div class="earnings-actions">
                        <Button v-if="pending && !saving" variant="ghost" @click="abandonRetry">{{
                            t('fantasy.ledger.abandon')
                        }}</Button>
                        <Button variant="primary" type="submit" :loading="saving">{{
                            pending && !saving ? t('fantasy.ledger.retrySave') : t('fantasy.ledger.save')
                        }}</Button>
                    </div>
                    <p v-if="saveError" class="earnings-feedback" role="alert">{{ saveError }}</p>
                    <p v-if="showManual && saveStatus" class="earnings-feedback" role="status">{{ saveStatus }}</p>
                </form>
            </Dialog>

            <LedgerCorrection
                v-model:open="correctionOpen"
                :store="store"
                :entry="editingEntry"
                :roles="roles"
                @corrected="refreshCorrection(true)"
                @reload="refreshCorrection(false)"
            />
            <Dialog
                :close-label="t('common.closeDialog')"
                v-model:open="showHistory"
                class="earnings-history"
                :title="t('fantasy.ledger.historyTitle')"
                size="lg"
            >
                <div class="earnings-history-controls">
                    <DateTimeField :label="t('fantasy.ledger.month')" v-model="month" type="month" autofocus />
                    <SelectField v-model="historyDay" :label="t('fantasy.ledger.filterDate')" :options="historyDates" />
                    <SelectField
                        v-model="historyRole"
                        :label="t('fantasy.ledger.roleFilter')"
                        :options="historyRoleOptions"
                    />
                    <TextField v-model="historyQuery" :label="t('fantasy.ledger.searchNotes')" inputmode="search" />
                </div>
                <p v-if="correctionFeedback" role="status">{{ correctionFeedback }}</p>
                <template v-if="loadError">
                    <p class="earnings-feedback" role="alert">{{ loadError }}</p>
                    <Button v-if="isEarningsMonth(month)" variant="ghost" @click="loadMonth()">{{
                        t('fantasy.ledger.retryRead')
                    }}</Button>
                </template>
                <p v-else-if="!rows" class="earnings-feedback" role="status">{{ t('fantasy.ledger.loading') }}</p>
                <template v-else>
                    <p v-if="rows.length === 0" class="earnings-feedback">{{ t('fantasy.ledger.emptyMonth') }}</p>
                    <div v-else class="earnings-toolbar history-meta">
                        <span role="status">{{
                            historyRows.length
                                ? t('fantasy.ledger.matches', { n: historyRows.length, total: rows.length })
                                : t('fantasy.ledger.noMatches')
                        }}</span>
                        <Button
                            v-if="historyDay || historyRole || historyQuery"
                            size="sm"
                            variant="ghost"
                            @click="resetFilters"
                            >{{ t('fantasy.filters.clear') }}</Button
                        >
                        <Pagination
                            v-if="historyPages > 1"
                            v-model="historyPage"
                            :page-count="historyPages"
                            size="sm"
                            :label="t('fantasy.ledger.history')"
                            v-bind="paginationLabels"
                        />
                    </div>
                    <ul v-if="historyRows.length" class="earnings-list" :aria-label="t('fantasy.ledger.monthly')">
                        <li v-for="entry in historySlice" :key="entry.id">
                            <MarketIcon :name="entry.quick?.name || entry.note" />
                            <div class="earnings-line">
                                <time :datetime="entry.occurredOn"
                                    >{{ entry.occurredOn }} {{ recordedTime(entry) }}</time
                                >
                                <span>{{
                                    entry.direction === 'income'
                                        ? t('fantasy.ledger.incomeLabel')
                                        : t('fantasy.ledger.expenseLabel')
                                }}</span>
                                <template v-if="entry.quick">
                                    <span>{{ entry.quick.name }}</span>
                                    <span
                                        >{{
                                            t('fantasy.ledger.pieces', { n: numberFormat.format(entry.quick.quantity) })
                                        }}
                                        × {{ coinText(entry.quick.unitCoins) }}</span
                                    >
                                    <span v-if="entry.quick.roleId || entry.quick.splitRoleIds?.length">{{
                                        formatAllocation(entry)
                                    }}</span>
                                </template>
                                <span v-if="entry.note">{{ entry.note }}</span>
                            </div>
                            <div class="earnings-actions earnings-history-value">
                                <span
                                    class="earnings-value"
                                    :class="entry.direction === 'income' ? 'positive' : 'negative'"
                                    >{{ entry.direction === 'income' ? '+' : '−'
                                    }}{{ coinText(entry.amountCoins) }}</span
                                >
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    :disabled="writes.restoring.value || !!writes.correction.pending.value"
                                    @click="openCorrection(entry)"
                                    >{{ t('fantasy.ledger.edit') }}</Button
                                >
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    :disabled="writes.restoring.value || !!writes.correction.pending.value"
                                    @click="askRemove(entry)"
                                    >{{ t('fantasy.ledger.delete') }}</Button
                                >
                            </div>
                        </li>
                    </ul>
                </template>
            </Dialog>
        </template>
    </div>
</template>

<style src="./earnings.css"></style>
