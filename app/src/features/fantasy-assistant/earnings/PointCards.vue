<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { fantasyReviewKey } from '../sync-review'
import { CloudIcon, PencilIcon, PlayIcon, PlusIcon, RecentIcon, SettingsIcon, SquareIcon } from '../../../ui/icons'
import { computed, inject, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

import type {
    RemoteTimer,
    EarningsStore,
    PointCardMonth,
    PointCardRole,
    PointCardSession,
} from '../../../contracts/earnings'
import { Button, DateTimeField, Dialog, SelectField, SurfacePanel, Switch, TextField, vTooltip } from '../../../ui'
import FantasySummary from '../FantasySummary.vue'
import { clockLabel, coinText, ledgerCoins, summarizeOnlineDay } from './ledger-report'
import cardIcon from '../goals/icons/experience.svg'
import clockIcon from '../economy/icons/daily.svg'
import LedgerCoinField from './LedgerCoinField.vue'
import RoleLinkForm from './RoleLinkForm.vue'
import { ledgerRoles } from './role-links'
import { t } from '../../../localization'
import { useLedgerWrites } from './ledger-writes'
import {
    estimateCardCost,
    isCalendarDay,
    isEarningsMonth,
    ledgerErrorMessage,
    MAX_POINT_CARD_MINUTES,
    coinUnits,
    parseCoinUnits,
    POINTS_PER_HOUR,
    positiveInteger,
    today,
} from './earnings-ledger'

const MAX_POINT_CARD_PRICE = 1_000_000_000
const props = defineProps<{ store: EarningsStore }>()
const emit = defineEmits<{ roles: [roles: readonly PointCardRole[]] }>()
const date = ref(today())
const month = ref(date.value.slice(0, 7))
const data = shallowRef<PointCardMonth>()
const summarySessions = shallowRef<readonly PointCardSession[]>()
const summaryUnavailable = ref(false)
const cardReads = new Map<string, Promise<PointCardMonth>>()
const loadedMonth = ref('')
const manager = inject(fantasyReviewKey, undefined)
const remote = computed(() => new Map(data.value?.remoteTimers?.map((v) => [v.roleId, v])))
const selected = shallowRef<RemoteTimer>()
const dialogTitles = {
    takeover: 'fantasy.sync.takeover',
    manage: 'fantasy.ledger.manage',
    role: 'fantasy.link.title',
    price: 'fantasy.ledger.priceTitle',
    backfill: 'fantasy.ledger.backfillTitle',
    history: 'fantasy.ledger.logTitle',
} as const
const tray = ref<keyof typeof dialogTitles | ''>('')
const dialogOpen = computed({
    get: () => Boolean(tray.value),
    set: (open) => {
        if (!open) tray.value = ''
    },
})
const roleId = ref('')
const roleFilter = ref('')
const minutes = ref('')
const price = ref('')
const now = ref(Date.now())
const summaryDay = computed(() => today(0, now.value))
const writes = useLedgerWrites(props.store)
const { busy, pending, error } = writes.cards
if (!pending.value) error.value = ''
const status = ref('')
const loadError = ref('')
const locked = computed(
    () => writes.restoring.value || busy.value || Boolean(pending.value) || !data.value || Boolean(loadError.value),
)
// 写入期间保留焦点和当前外观，操作入口仍由 locked 拦截，失败待确认时才禁用。
const controls = computed(() => ({ disabled: locked.value && !busy.value, 'aria-disabled': busy.value || undefined }))
const roles = computed(() => (data.value ? ledgerRoles(data.value, props.store.spaceId) : []))
const usable = computed(() => roles.value.filter((role) => !role.unavailable))
const linkLocked = computed(() => locked.value || !!writes.quick.pending.value || !!writes.correction.pending.value)
const linkVersion = ref(0)
const options = computed(() => roles.value.map((role) => ({ value: role.id, label: role.name })))
const names = computed(() => new Map(roles.value.map((role) => [role.id, role.name])))
const active = computed(
    () =>
        new Map(
            data.value?.sessions
                .filter((session) => session.seconds === null)
                .map((session) => [session.roleId, session]),
        ),
)
const visibleRoles = computed(() =>
    roles.value.filter((role) => !role.unavailable || active.value.has(role.id) || remote.value.has(role.id)),
)
const history = computed(
    () =>
        data.value?.sessions.filter(
            (session) =>
                session.seconds !== null &&
                session.occurredOn.slice(0, 7) === month.value &&
                (!roleFilter.value || session.roleId === roleFilter.value),
        ) ?? [],
)
const current = computed(
    () => summarySessions.value && summarizeOnlineDay(summarySessions.value, summaryDay.value, now.value),
)
const roleStats = computed(
    () =>
        new Map(
            roles.value.map(({ id }) => [
                id,
                summarizeOnlineDay(
                    (summarySessions.value ?? []).filter((row) => row.roleId === id),
                    summaryDay.value,
                    now.value,
                ),
            ]),
        ),
)
const hasGameId = computed(() => data.value?.profiles?.some((profile) => profile.hasGameId))
const historyTotals = computed(() =>
    history.value.reduce(
        (total, session) => ({
            seconds: total.seconds + (session.seconds ?? 0),
            cost: total.cost + BigInt(session.costCoins ?? 0),
        }),
        { seconds: 0, cost: 0n },
    ),
)
const duration = computed(() => positiveInteger(minutes.value))
const estimate = computed(() =>
    duration.value && duration.value <= MAX_POINT_CARD_MINUTES && data.value
        ? data.value.billingPaused
            ? 0
            : estimateCardCost(duration.value * 60, data.value.unitCoins)
        : undefined,
)
let loadSequence = 0
let summarySequence = 0
let interval: ReturnType<typeof setInterval>

function durationLabel(seconds: number) {
    const minutes = Math.floor(seconds / 60)
    const hours = Math.floor(minutes / 60)
    return (
        [
            hours ? t('fantasy.ledger.durationH', { n: hours }) : '',
            minutes % 60 ? t('fantasy.ledger.durationM', { n: minutes % 60 }) : '',
            seconds % 60 ? t('fantasy.ledger.durationS', { n: seconds % 60 }) : '',
        ]
            .filter(Boolean)
            .join(' ') || t('fantasy.ledger.durationS', { n: 0 })
    )
}

function readCards(month: string) {
    const pending = cardReads.get(month)
    if (pending) return pending
    const request = props.store.listPointCards(month).finally(() => {
        if (cardReads.get(month) === request) cardReads.delete(month)
    })
    cardReads.set(month, request)
    return request
}

async function refreshOnline() {
    const sequence = ++summarySequence
    summaryUnavailable.value = false
    const currentMonth = summaryDay.value.slice(0, 7)
    try {
        // 月查询也包含跨月和活跃时段，使用同一快照。
        const { sessions } = await readCards(currentMonth)
        if (sequence !== summarySequence) return
        summarySessions.value = sessions
    } catch {
        if (sequence !== summarySequence) return
        summarySessions.value = undefined
        summaryUnavailable.value = true
    }
}

async function load(value = month.value, updateSummary = true) {
    if (updateSummary) void refreshOnline()
    const sequence = ++loadSequence
    loadError.value = ''
    // 月份留空时仍加载当前月份的角色和计时，不阻塞上线、下线和补记。
    try {
        const currentMonth = today().slice(0, 7)
        const requestedMonth = isEarningsMonth(value) ? value : currentMonth
        const next = await readCards(requestedMonth)
        if (sequence !== loadSequence) return
        if (data.value?.unitCoins !== next.unitCoins) price.value = coinUnits(next.unitCoins)
        data.value = next
        emit('roles', roles.value)
        loadedMonth.value = value
        if (!usable.value.some((r) => r.id === roleId.value)) roleId.value = usable.value[0]?.id ?? ''
    } catch (cause) {
        if (sequence === loadSequence) loadError.value = ledgerErrorMessage(cause) || t('fantasy.ledger.cardError')
    }
}

function showDialog(mode: keyof typeof dialogTitles) {
    if (locked.value) return
    error.value = ''
    status.value = ''
    if (mode === 'price') price.value = data.value ? coinUnits(data.value.unitCoins) : ''
    const panel = document.activeElement?.closest('dialog')
    tray.value = mode
    if (panel)
        void nextTick(() => {
            panel.querySelector<HTMLElement>('[autofocus]')?.focus()
        })
}

defineExpose({ showDialog, locked, now, summarySessions, summaryDay, summaryUnavailable, refreshOnline })

function fail(message: string) {
    error.value = message
    status.value = ''
}

function setPrice() {
    const unitCoins = parseCoinUnits(price.value)
    if (!unitCoins || unitCoins > MAX_POINT_CARD_PRICE) return fail(t('fantasy.ledger.rateError'))
    void submit({ type: 'set-price', unitCoins })
}

function roleAction(role: PointCardRole) {
    return remote.value.has(role.id)
        ? t('fantasy.sync.takeover')
        : t(active.value.has(role.id) ? 'fantasy.ledger.stop' : 'fantasy.ledger.start')
}
function elapsed(role: PointCardRole) {
    const started = remote.value.get(role.id)?.startedAt
    if (started !== undefined) return clockLabel(Math.max(0, Math.floor((now.value - started) / 1000)))
    return current.value ? clockLabel(roleStats.value.get(role.id)?.seconds ?? 0) : '—'
}
async function takeover() {
    const previous = selected.value
    if (!previous || !manager?.available.value || locked.value) return
    busy.value = true
    error.value = ''
    try {
        await manager.takeover(previous.roleId, previous.id)
        tray.value = ''
    } catch (cause) {
        error.value = t(cause === 'sync-pending' ? 'fantasy.sync.failed' : 'fantasy.sync.stale')
    } finally {
        cardReads.clear()
        await load()
        busy.value = false
    }
}
function toggleRole(role: PointCardRole) {
    if (locked.value) return
    const other = remote.value.get(role.id)
    if (other) {
        selected.value = other
        showDialog('takeover')
        return
    }
    const session = active.value.get(role.id)
    if (!session && role.unavailable) return
    void submit(
        session
            ? { type: 'stop', id: session.id }
            : { type: 'start', id: crypto.randomUUID(), roleId: role.id, occurredOn: today() },
    )
}

function backfill() {
    if (
        !data.value ||
        !roleId.value ||
        !duration.value ||
        duration.value > MAX_POINT_CARD_MINUTES ||
        !isCalendarDay(date.value) ||
        date.value > today()
    ) {
        return fail(t('fantasy.ledger.backfillError', { max: MAX_POINT_CARD_MINUTES }))
    }
    void submit({
        type: 'backfill',
        id: crypto.randomUUID(),
        roleId: roleId.value,
        occurredOn: date.value,
        minutes: duration.value,
        unitCoins: data.value.unitCoins,
    })
}

const receipts = {
    automatic: '',
    billing: '',
    'unlink-role': 'fantasy.link.removed',
    'link-role': 'fantasy.link.saved',
    'set-price': 'fantasy.ledger.rateSaved',
    start: 'fantasy.ledger.timerStarted',
    stop: 'fantasy.ledger.timerStopped',
    backfill: 'fantasy.ledger.sessionSaved',
} as const

async function submit(change = pending.value) {
    if (!change || writes.restoring.value || busy.value || (pending.value ? change !== pending.value : locked.value))
        return
    pending.value = change
    busy.value = true
    error.value = ''
    status.value = ''
    try {
        await props.store.changePointCards(change)
        cardReads.clear()
        pending.value = undefined
        const receipt = receipts[change.type]
        status.value = receipt ? t(receipt) : ''
        if (change.type === 'backfill') {
            minutes.value = ''
            roleFilter.value = change.roleId
            month.value = change.occurredOn.slice(0, 7)
            tray.value = 'history'
        }
        await load()
        if (change.type === 'link-role' || change.type === 'unlink-role' || change.type === 'set-price') tray.value = ''
    } catch (cause) {
        const timerFailed = cause === 'storage-unavailable' && (change.type === 'start' || change.type === 'stop')
        const message = timerFailed ? t('fantasy.ledger.timerStorage') : ledgerErrorMessage(cause)
        if (message) pending.value = undefined
        error.value = message || t('fantasy.ledger.cardUnconfirmed')
        if (timerFailed || cause === 'role-active' || cause === 'link-conflict' || cause === 'profile-unavailable') {
            linkVersion.value++
            await load()
        }
    } finally {
        busy.value = false
    }
}

function cancel() {
    if (busy.value) return
    pending.value = undefined
    error.value = ''
    status.value = t('fantasy.ledger.canceled')
    void load()
}

if (busy.value)
    watch(
        busy,
        () => {
            void load()
        },
        { once: true },
    )
watch(month, (value) => {
    if (!busy.value) void load(value, false)
})
watch(summaryDay, () => {
    summarySessions.value = undefined
    summaryUnavailable.value = false
    void refreshOnline()
})
void load()
onMounted(() => {
    interval = setInterval(() => {
        const previous = now.value
        now.value = Date.now()
        if (
            data.value?.automatic &&
            !busy.value &&
            !writes.restoring.value &&
            !document.hidden &&
            Math.floor(previous / 5000) !== Math.floor(now.value / 5000)
        )
            void load()
    }, 1000)
})
onUnmounted(() => {
    clearInterval(interval)
    loadSequence += 1
    summarySequence += 1
})
useFantasyUpdates(['order', 'role', 'link', 'timer', 'session', 'card', 'profile'], () => load())
</script>

<template>
    <FantasySummary :title="t('fantasy.ledger.today')" class="earnings-summary">
        <template #actions
            ><time :datetime="summaryDay">{{ summaryDay }}</time></template
        >
        <section class="summary-stats" :aria-label="t('fantasy.ledger.summary')">
            <slot name="income" />
            <Button class="stat" variant="ghost" v-bind="controls" @click="showDialog('manage')">
                <img :src="clockIcon" alt="" /><span>{{ t('fantasy.ledger.duration') }} ↗</span>
                <span class="amount" v-tooltip="current ? durationLabel(current.seconds) : ''">{{
                    current ? clockLabel(current.seconds) : summaryUnavailable ? t('fantasy.ledger.unread') : '—'
                }}</span>
            </Button>
            <Button class="stat" variant="ghost" v-bind="controls" @click="showDialog('price')">
                <img :src="cardIcon" alt="" /><span>{{ t('fantasy.ledger.cost') }} ↗</span>
                <span class="amount">{{
                    current ? ledgerCoins(current.cost) : summaryUnavailable ? t('fantasy.ledger.unread') : '—'
                }}</span>
            </Button>
        </section>
    </FantasySummary>
    <SurfacePanel
        as="section"
        variant="raised"
        class="earnings-timing fantasy-panel"
        :aria-label="t('fantasy.ledger.roleBar')"
    >
        <div class="earnings-toolbar" @click.capture="busy && $event.preventDefault()">
            <Switch
                :label="t('fantasy.ledger.auto')"
                :model-value="!!data?.automatic"
                v-bind="controls"
                @update:model-value="submit({ type: 'automatic', enabled: $event })"
            />
            <Switch
                :label="t('fantasy.ledger.bill')"
                :model-value="!data?.billingPaused"
                v-bind="controls"
                @update:model-value="submit({ type: 'billing', enabled: $event, occurredOn: today() })"
            />
        </div>
        <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
        <Button v-if="loadError" variant="ghost" @click="load()">{{ t('fantasy.ledger.readCard') }}</Button>
        <p v-else-if="!data" class="earnings-feedback" role="status">{{ t('fantasy.ledger.loadingCard') }}</p>
        <div v-else-if="data.profiles === null" class="earnings-feedback" role="alert">
            <span>{{ t('fantasy.link.readError') }}</span>
            <Button size="sm" variant="ghost" @click="load()">{{ t('common.retry') }}</Button>
        </div>
        <template v-if="data">
            <div class="earnings-tiles" role="group" :aria-label="t('fantasy.ledger.timerGroup')">
                <Button
                    v-for="role in visibleRoles"
                    :key="role.id"
                    size="sm"
                    variant="ghost"
                    class="timer-chip"
                    :class="{ remote: remote.has(role.id) }"
                    v-bind="controls"
                    :aria-pressed="active.has(role.id)"
                    :aria-label="
                        t('fantasy.ledger.timerAction', {
                            name: role.name,
                            action: roleAction(role),
                        })
                    "
                    @click="toggleRole(role)"
                >
                    <template #icon>
                        <span class="timer-action" aria-hidden="true"
                            ><component
                                :is="remote.has(role.id) ? CloudIcon : active.has(role.id) ? SquareIcon : PlayIcon"
                        /></span>
                    </template>
                    <span class="timer-name">{{ role.name }}</span>
                    <span class="earnings-tile-value">{{ elapsed(role) }}</span>
                </Button>
                <span v-if="!visibleRoles.length && data.profiles" class="timer-empty">{{
                    t('fantasy.ledger.noCharacters')
                }}</span>
            </div>
            <Button variant="ghost" size="sm" v-bind="controls" aria-haspopup="dialog" @click="showDialog('manage')">
                <template #icon><SettingsIcon class="zj-icon" aria-hidden="true" /></template
                >{{ t('fantasy.ledger.manage') }}
            </Button>
            <p v-if="data.automatic && (!hasGameId || data.watchFailed)" class="earnings-feedback" role="status">
                {{ t(data.watchFailed ? 'fantasy.ledger.watchError' : 'fantasy.ledger.noMatch') }}
            </p>
            <Dialog
                :close-label="t('common.closeDialog')"
                v-model:open="dialogOpen"
                :title="t(tray ? dialogTitles[tray] : 'fantasy.ledger.cardsTitle')"
                :dismissible="!busy && !pending"
                :size="tray === 'history' || tray === 'manage' ? 'lg' : tray === 'price' ? 'sm' : 'md'"
            >
                <section v-if="tray === 'takeover' && selected" class="timer-transfer">
                    <CloudIcon class="zj-icon" aria-hidden="true" />
                    <div>
                        <span
                            >{{ names.get(selected.roleId) }} ·
                            {{ t('fantasy.sync.device', { id: selected.device.slice(0, 6) }) }}</span
                        >
                        <p>{{ t(manager?.available.value ? 'fantasy.sync.handoff' : 'fantasy.sync.offlineTimer') }}</p>
                    </div>
                </section>
                <section v-else-if="tray === 'manage'" class="timer-manager">
                    <div class="timer-overview">
                        <div>
                            <span>{{ t('fantasy.ledger.running') }}</span><strong
                                >{{ active.size }} / {{ visibleRoles.length }}</strong
                            >
                        </div>
                        <div>
                            <span>{{ t('fantasy.ledger.timers') }}</span><strong>{{
                                current ? clockLabel(current.seconds, true) : '—'
                            }}</strong>
                        </div>
                        <div>
                            <span>{{ t('fantasy.ledger.cost') }}</span><strong>{{
                                current ? ledgerCoins(current.cost) : '—'
                            }}</strong>
                        </div>
                    </div>
                    <div class="earnings-toolbar timer-tools">
                        <Button size="sm" variant="ghost" v-bind="controls" @click="showDialog('price')">
                            <template #icon><PencilIcon class="zj-icon" /></template
                            >{{ t('fantasy.ledger.rate', { n: coinUnits(data.unitCoins) }) }}
                        </Button>
                        <Button
                            size="sm"
                            v-bind="controls"
                            :disabled="!usable.length || controls.disabled"
                            @click="showDialog('backfill')"
                        >
                            <template #icon><PlusIcon class="zj-icon" /></template>{{ t('fantasy.ledger.backfill') }}
                        </Button>
                        <Button
                            size="sm"
                            v-bind="controls"
                            :disabled="!roles.length || controls.disabled"
                            @click="showDialog('history')"
                        >
                            <template #icon><RecentIcon class="zj-icon" /></template>{{ t('fantasy.ledger.log') }}
                        </Button>
                    </div>
                    <div v-if="visibleRoles.length" class="timer-roster">
                        <div class="timer-row timer-labels">
                            <span>{{ t('fantasy.ledger.role') }}</span><span>{{ t('fantasy.ledger.clock') }}</span>
                            <span>{{ t('fantasy.ledger.timers') }}</span><span>{{ t('fantasy.ledger.cost') }}</span>
                        </div>
                        <div
                            v-for="role in visibleRoles"
                            :key="role.id"
                            class="timer-row"
                            :class="{ running: active.has(role.id) }"
                        >
                            <span class="timer-identity">{{ role.name }}</span>
                            <span class="timer-state">{{
                                remote.has(role.id)
                                    ? t('fantasy.sync.remote')
                                    : t(
                                          !active.has(role.id)
                                              ? 'fantasy.ledger.stopped'
                                              : active.get(role.id)?.automatic
                                                ? 'fantasy.ledger.detected'
                                                : 'fantasy.ledger.manual',
                                      )
                            }}</span>
                            <span>{{ current ? clockLabel(roleStats.get(role.id)?.seconds ?? 0, true) : '—' }}</span>
                            <span>{{ current ? ledgerCoins(roleStats.get(role.id)?.cost ?? 0n) : '—' }}</span>
                            <Button
                                size="sm"
                                :variant="active.has(role.id) ? 'secondary' : 'ghost'"
                                v-bind="controls"
                                :aria-label="
                                    t('fantasy.ledger.timerAction', {
                                        name: role.name,
                                        action: active.has(role.id)
                                            ? t('fantasy.ledger.stop')
                                            : t('fantasy.ledger.start'),
                                    })
                                "
                                @click="toggleRole(role)"
                            >
                                <template #icon
                                    ><component
                                        :is="
                                            remote.has(role.id)
                                                ? CloudIcon
                                                : active.has(role.id)
                                                  ? SquareIcon
                                                  : PlayIcon
                                        "
                                        class="zj-icon"
                                /></template>
                                {{ roleAction(role) }}
                            </Button>
                        </div>
                    </div>
                    <p v-else class="timer-empty">
                        {{ t(data.profiles ? 'fantasy.ledger.noCharacters' : 'fantasy.link.readError') }}
                    </p>
                    <p v-if="visibleRoles.length" class="timer-hint">
                        {{ t('fantasy.ledger.timerHint', { n: POINTS_PER_HOUR }) }}
                    </p>
                </section>
                <RoleLinkForm
                    v-else-if="tray === 'role'"
                    :key="linkVersion"
                    :store="store"
                    :locked="locked"
                    @submit="submit"
                />
                <form
                    v-else-if="tray === 'price'"
                    class="earnings-dialog-form ledger-price-line"
                    :aria-label="t('fantasy.ledger.priceTitle')"
                    novalidate
                    @submit.prevent="setPrice"
                >
                    <LedgerCoinField
                        v-model="price"
                        presentation="large"
                        :max-coins="MAX_POINT_CARD_PRICE"
                        :label="t('fantasy.ledger.rateField')"
                        autofocus
                        :disabled="locked"
                        required
                    />
                    <div v-if="!pending || busy" class="earnings-actions price-confirm">
                        <Button type="submit" variant="primary" :disabled="locked" :loading="busy">{{
                            t('common.confirm')
                        }}</Button>
                    </div>
                </form>
                <form
                    v-else-if="tray === 'backfill'"
                    class="earnings-dialog-form"
                    :aria-label="t('fantasy.ledger.backfillForm')"
                    novalidate
                    @submit.prevent="backfill"
                >
                    <div class="earnings-fields">
                        <SelectField
                            v-model="roleId"
                            :label="t('fantasy.ledger.backfillRole')"
                            autofocus
                            :options="usable.map(({ id, name }) => ({ value: id, label: name }))"
                            :disabled="locked"
                        />
                        <DateTimeField
                            :label="t('fantasy.ledger.backfillDate')"
                            v-model="date"
                            type="date"
                            :max="today()"
                            :disabled="locked"
                            required
                        />
                        <TextField
                            v-model="minutes"
                            :label="t('fantasy.ledger.minutes')"
                            autocomplete="off"
                            inputmode="numeric"
                            :disabled="locked"
                            required
                        />
                    </div>
                    <div class="earnings-actions">
                        <Button type="submit" variant="primary" :disabled="locked"
                            >{{ t('fantasy.ledger.saveSession')
                            }}{{
                                estimate === undefined
                                    ? ''
                                    : ' · ' + t('fantasy.ledger.estimate', { amount: coinText(estimate) })
                            }}</Button
                        >
                    </div>
                </form>
                <div v-else-if="tray === 'history'">
                    <div class="earnings-toolbar history-meta">
                        <span>{{ t('fantasy.ledger.estimateHint') }}</span>
                        <Button
                            v-if="data.roles.length"
                            size="sm"
                            variant="ghost"
                            :disabled="linkLocked"
                            @click="showDialog('role')"
                            >{{ t('fantasy.ledger.historyRoles') }}</Button
                        >
                    </div>
                    <div class="earnings-fields earnings-form">
                        <DateTimeField
                            :label="t('fantasy.ledger.cardMonth')"
                            v-model="month"
                            type="month"
                            autofocus
                            :disabled="busy"
                        />
                        <SelectField
                            v-model="roleFilter"
                            :label="t('fantasy.ledger.cardRole')"
                            :options="[{ value: '', label: t('fantasy.ledger.allRoles') }, ...options]"
                        />
                    </div>
                    <p v-if="!isEarningsMonth(month)" class="earnings-feedback">
                        {{ t('fantasy.ledger.invalidMonth') }}
                    </p>
                    <p v-else-if="loadedMonth !== month && !loadError" class="earnings-feedback" role="status">
                        {{ t('fantasy.ledger.loadingMonth') }}
                    </p>
                    <p v-else-if="!loadError && !history.length" class="earnings-feedback">
                        {{ t('fantasy.ledger.noSession') }}
                    </p>
                    <template v-else-if="!loadError && history.length">
                        <p class="earnings-feedback" role="status">
                            {{
                                t('fantasy.ledger.sessionSummary', {
                                    n: history.length,
                                    duration: durationLabel(historyTotals.seconds),
                                    amount: coinText(historyTotals.cost),
                                })
                            }}
                        </p>
                        <ul class="earnings-list" :aria-label="t('fantasy.ledger.logTitle')">
                            <li v-for="session in history" :key="session.id">
                                <div class="earnings-line">
                                    <time :datetime="session.occurredOn">{{ session.occurredOn }}</time>
                                    <span>{{ names.get(session.roleId) }}</span>
                                    <span
                                        >{{
                                            session.startedAt === null
                                                ? t('fantasy.ledger.backfill')
                                                : session.automatic
                                                  ? t('fantasy.ledger.detected')
                                                  : t('fantasy.ledger.manualSession')
                                        }}
                                        · {{ durationLabel(session.seconds ?? 0) }}</span
                                    >
                                    <span>{{
                                        session.unbilled
                                            ? t('fantasy.ledger.paused')
                                            : t('fantasy.ledger.rateShort', { n: coinUnits(session.unitCoins) })
                                    }}</span>
                                </div>
                                <span class="earnings-value">{{
                                    t('fantasy.ledger.estimate', { amount: coinText(session.costCoins ?? 0) })
                                }}</span>
                            </li>
                        </ul>
                    </template>
                </div>
                <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
                <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
                <p :class="tray === 'manage' ? 'earnings-sr-only' : 'earnings-feedback'" role="status">{{ status }}</p>
                <template v-if="tray === 'takeover'" #footer>
                    <div class="earnings-actions transfer-actions">
                        <Button :disabled="busy" @click="tray = ''">{{ t('common.cancel') }}</Button>
                        <Button
                            v-if="manager?.available.value"
                            variant="primary"
                            :loading="busy"
                            :disabled="remote.get(selected?.roleId ?? '')?.id !== selected?.id"
                            @click="takeover"
                            >{{ t('fantasy.sync.takeover') }}</Button
                        >
                    </div>
                </template>
                <template v-else-if="pending && tray && !busy" #footer>
                    <Button variant="primary" :loading="busy" @click="submit()">{{
                        t('fantasy.ledger.retryCard')
                    }}</Button>
                    <Button variant="ghost" :disabled="busy" @click="cancel">{{
                        t('fantasy.ledger.cancelCard')
                    }}</Button>
                </template>
            </Dialog>
        </template>
        <div v-if="pending && !tray && !busy" class="earnings-actions">
            <Button variant="primary" @click="submit()">{{ t('fantasy.ledger.retryCard') }}</Button>
            <Button variant="ghost" @click="cancel">{{ t('fantasy.ledger.cancelCard') }}</Button>
        </div>
        <p v-if="!tray && error" class="earnings-feedback" role="alert">{{ error }}</p>
        <p v-if="!tray" class="earnings-sr-only" role="status">{{ status }}</p>
    </SurfacePanel>
</template>
