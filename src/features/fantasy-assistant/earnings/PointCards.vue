<script setup lang="ts">
import { PlayIcon, PlusIcon, SettingsIcon, SquareIcon } from '../../../ui/icons'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { EarningsStore, PointCardMonth, PointCardRole, PointCardSession } from '../../../contracts/earnings'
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
import { estimateCardCost, isCalendarDay, isEarningsMonth, ledgerErrorMessage, MAX_POINT_CARD_MINUTES,
  coinUnits, parseCoinUnits, POINTS_PER_HOUR, positiveInteger, today } from './earnings-ledger'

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
const dialogTitles = {
  manage: 'fantasy.ledger.manage', start: 'fantasy.ledger.startTitle', role: 'fantasy.link.title',
  price: 'fantasy.ledger.priceTitle', backfill: 'fantasy.ledger.backfillTitle', history: 'fantasy.ledger.logTitle',
} as const
const tray = ref<keyof typeof dialogTitles | ''>('')
const dialogOpen = computed({
  get: () => Boolean(tray.value),
  set: (open) => { if (!open) tray.value = '' },
})
const roleId = ref('')
const startId = ref('')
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
const locked = computed(() => writes.restoring.value || busy.value || Boolean(pending.value) || !data.value || Boolean(loadError.value))
const roles = computed(() => data.value ? ledgerRoles(data.value) : [])
const usable = computed(() => roles.value.filter(role => !role.unavailable))
const linkLocked = computed(() => locked.value || !!writes.quick.pending.value || !!writes.correction.pending.value)
const linkVersion = ref(0)
const options = computed(() => roles.value.map((role) => ({ value: role.id, label: role.name })))
const names = computed(() => new Map(roles.value.map((role) => [role.id, role.name])))
const active = computed(() => new Map(data.value?.sessions.filter((session) => session.seconds === null)
  .map((session) => [session.roleId, session])))
const offlineRoles = computed(() => usable.value.filter((role) => !active.value.has(role.id)))
const history = computed(() => data.value?.sessions.filter((session) => session.seconds !== null
  && session.occurredOn.slice(0, 7) === month.value && (!roleFilter.value || session.roleId === roleFilter.value)) ?? [])
const current = computed(() => summarySessions.value && summarizeOnlineDay(summarySessions.value, summaryDay.value, now.value))
const roleStats = computed(() => new Map(roles.value.map(({ id }) => [
  id, summarizeOnlineDay((summarySessions.value ?? []).filter(row => row.roleId === id), summaryDay.value, now.value),
])))
const hasBinding = computed(() => data.value?.roleLinks?.some(link =>
  data.value?.profiles?.some(profile => profile.id === link.characterId && profile.hasGameId)))
const historyTotals = computed(() => history.value.reduce((total, session) => ({
  seconds: total.seconds + (session.seconds ?? 0),
  cost: total.cost + BigInt(session.costCoins ?? 0),
}), { seconds: 0, cost: 0n }))
const duration = computed(() => positiveInteger(minutes.value))
const estimate = computed(() => duration.value && duration.value <= MAX_POINT_CARD_MINUTES && data.value
  ? data.value.billingPaused ? 0 : estimateCardCost(duration.value * 60, data.value.unitCoins) : undefined)
let loadSequence = 0
let summarySequence = 0
let interval: ReturnType<typeof setInterval>

function durationLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return [hours ? t('fantasy.ledger.durationH', { n: hours }) : '', minutes % 60 ? t('fantasy.ledger.durationM', { n: minutes % 60 }) : '', seconds % 60 ? t('fantasy.ledger.durationS', { n: seconds % 60 }) : '']
    .filter(Boolean).join(' ') || t('fantasy.ledger.durationS', { n: 0 })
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
    if (!usable.value.some(r => r.id === roleId.value)) roleId.value = usable.value[0]?.id ?? ''
  } catch (cause) {
    if (sequence === loadSequence) loadError.value = ledgerErrorMessage(cause) || t('fantasy.ledger.cardError')
  }
}

function showDialog(mode: keyof typeof dialogTitles) {
  if (locked.value) return
  error.value = ''
  status.value = ''
  if (mode === 'price') price.value = data.value ? coinUnits(data.value.unitCoins) : ''
  if (mode === 'start') startId.value = offlineRoles.value[0]?.id ?? ''
  const panel = document.activeElement?.closest('dialog')
  tray.value = mode
  if (panel) void nextTick(() => {
    panel.querySelector<HTMLElement>('[autofocus]')?.focus()
  })
}

defineExpose({ showDialog, locked, now, summarySessions, summaryDay, summaryUnavailable, refreshOnline })

function startRole() {
  const role = offlineRoles.value.find(({ id }) => id === startId.value)
  if (role) toggleRole(role)
}

function fail(message: string) {
  error.value = message
  status.value = ''
}

function setPrice() {
  const unitCoins = parseCoinUnits(price.value)
  if (!unitCoins || unitCoins > MAX_POINT_CARD_PRICE) return fail(t('fantasy.ledger.rateError'))
  void submit({ type: 'set-price', unitCoins })
}

function toggleRole(role: PointCardRole) {
  if (locked.value) return
  const session = active.value.get(role.id)
  if (!session && role.unavailable) return
  void submit(session ? { type: 'stop', id: session.id }
    : { type: 'start', id: crypto.randomUUID(), roleId: role.id, occurredOn: today() })
}

function backfill() {
  if (!data.value || !roleId.value || !duration.value || duration.value > MAX_POINT_CARD_MINUTES
    || !isCalendarDay(date.value) || date.value > today()) {
    return fail(t('fantasy.ledger.backfillError', { max: MAX_POINT_CARD_MINUTES }))
  }
  void submit({ type: 'backfill', id: crypto.randomUUID(), roleId: roleId.value, occurredOn: date.value,
    minutes: duration.value, unitCoins: data.value.unitCoins })
}

const receipts = {
  automatic: '', billing: '', 'unlink-role': 'fantasy.link.removed', 'link-role': 'fantasy.link.saved',
  'set-price': 'fantasy.ledger.rateSaved', start: 'fantasy.ledger.timerStarted',
  stop: 'fantasy.ledger.timerStopped', backfill: 'fantasy.ledger.sessionSaved',
} as const

async function submit(change = pending.value) {
  if (!change || writes.restoring.value || busy.value || (pending.value ? change !== pending.value : locked.value)) return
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
    if (change.type === 'link-role' || change.type === 'unlink-role' || change.type === 'set-price' || change.type === 'start') tray.value = ''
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

if (busy.value) watch(busy, () => { void load() }, { once: true })
watch(month, (value) => { if (!busy.value) void load(value, false) })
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
    if (data.value?.automatic && !busy.value && !writes.restoring.value && !document.hidden
      && Math.floor(previous / 5000) !== Math.floor(now.value / 5000)) void load()
  }, 1000)
})
onUnmounted(() => { clearInterval(interval); loadSequence += 1; summarySequence += 1 })
</script>

<template>
  <FantasySummary :title="t('fantasy.ledger.today')" class="earnings-summary">
    <template #actions><time :datetime="summaryDay">{{ summaryDay }}</time></template>
    <section class="summary-stats" :aria-label="t('fantasy.ledger.summary')">
      <slot name="income" />
      <Button class="stat" variant="ghost" :disabled="locked" @click="showDialog('manage')">
        <img :src="clockIcon" alt="" /><span>{{ t('fantasy.ledger.duration') }} ↗</span>
        <span class="amount" v-tooltip="current ? durationLabel(current.seconds) : ''">{{ current ? clockLabel(current.seconds) : summaryUnavailable ? t('fantasy.ledger.unread') : '—' }}</span>
      </Button>
      <Button class="stat" variant="ghost" :disabled="locked" @click="showDialog('price')">
        <img :src="cardIcon" alt="" /><span>{{ t('fantasy.ledger.cost') }} ↗</span>
        <span class="amount">{{ current ? ledgerCoins(current.cost) : summaryUnavailable ? t('fantasy.ledger.unread') : '—' }}</span>
      </Button>
    </section>
  </FantasySummary>
  <SurfacePanel as="section" variant="quiet" class="earnings-timing" :aria-label="t('fantasy.ledger.roleBar')">
    <div class="earnings-toolbar">
      <Switch :label="t('fantasy.ledger.auto')" :model-value="!!data?.automatic" :disabled="locked"
        @update:model-value="submit({ type: 'automatic', enabled: $event })" />
      <Switch :label="t('fantasy.ledger.bill')" :model-value="!data?.billingPaused" :disabled="locked"
        @update:model-value="submit({ type: 'billing', enabled: $event, occurredOn: today() })" />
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
          <Button v-for="role in roles" :key="role.id" size="sm" variant="ghost" class="timer-chip"
            :disabled="locked || (role.unavailable && !active.has(role.id))" :aria-pressed="active.has(role.id)"
            :aria-label="t('fantasy.ledger.timerAction', { name: role.name, action: active.has(role.id) ? t('fantasy.ledger.stop') : t('fantasy.ledger.start') })" @click="toggleRole(role)">
            <template #icon>
              <span class="timer-action" aria-hidden="true"><component :is="active.has(role.id) ? SquareIcon : PlayIcon" /></span>
            </template>
            <span class="timer-name">{{ role.name }}</span>
            <span v-if="active.has(role.id)" class="earnings-tile-value">{{ clockLabel(roleStats.get(role.id)?.seconds ?? 0) }}</span>
          </Button>
          <Button v-if="!roles.length" size="sm" variant="ghost" :disabled="linkLocked" aria-haspopup="dialog" @click="showDialog('role')">
            <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.link.title') }}
          </Button>
        </div>
        <Button variant="ghost" size="sm" :disabled="locked" aria-haspopup="dialog" @click="showDialog('manage')">
          <template #icon><SettingsIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.ledger.manage') }}
        </Button>
        <p v-if="data.automatic && (!hasBinding || data.watchFailed)" class="earnings-feedback" role="status">
          {{ t(data.watchFailed ? 'fantasy.ledger.watchError' : 'fantasy.ledger.noMatch') }}
        </p>
        <Dialog :close-label="t('common.closeDialog')" v-model:open="dialogOpen" :title="t(tray ? dialogTitles[tray] : 'fantasy.ledger.cardsTitle')" :dismissible="!busy && !pending"
          :size="tray === 'history' || tray === 'manage' ? 'lg' : tray === 'price' ? 'sm' : 'md'">
          <template v-if="tray === 'manage'">
            <div class="earnings-toolbar">
              <Button size="sm" :disabled="linkLocked" @click="showDialog('role')">
                <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.link.title') }}
              </Button>
              <Button size="sm" :disabled="locked" @click="showDialog('start')">{{ t('fantasy.ledger.start') }}</Button>
              <Button size="sm" :disabled="!usable.length || locked" @click="showDialog('backfill')">{{ t('fantasy.ledger.backfill') }}</Button>
              <Button size="sm" :disabled="!roles.length || locked" @click="showDialog('history')">{{ t('fantasy.ledger.log') }}</Button>
              <Button size="sm" :disabled="locked" @click="showDialog('price')">{{ t('fantasy.ledger.rate', { n: coinUnits(data.unitCoins) }) }}</Button>
            </div>
            <div v-if="roles.length" class="timer-row timer-labels">
              <span>{{ t('fantasy.ledger.role') }}</span><span>{{ t('fantasy.ledger.clock') }}</span>
              <span>{{ t('fantasy.ledger.timers') }}</span><span>{{ t('fantasy.ledger.cost') }}</span>
            </div>
            <div v-for="role in roles" :key="role.id" class="timer-row">
              <Button size="sm" :disabled="locked || (role.unavailable && !active.has(role.id))" @click="toggleRole(role)">
                <template #icon><component :is="active.has(role.id) ? SquareIcon : PlayIcon" class="zj-icon" /></template>{{ role.name }}
              </Button>
              <span>{{ t(!active.has(role.id) ? 'fantasy.ledger.stopped' : active.get(role.id)?.automatic ? 'fantasy.ledger.detected' : 'fantasy.ledger.manual') }}</span>
              <span>{{ clockLabel(roleStats.get(role.id)?.seconds ?? 0, true) }}</span>
              <span>{{ ledgerCoins(roleStats.get(role.id)?.cost ?? 0n) }}</span>
            </div>
          </template>
          <template v-else-if="tray === 'start'">
            <form v-if="offlineRoles.length" class="earnings-dialog-form" @submit.prevent="startRole">
              <SelectField v-model="startId" :label="t('fantasy.ledger.pickRole')" autofocus :options="offlineRoles.map(({ id, name }) => ({ value: id, label: name }))" :disabled="locked" />
              <p class="earnings-feedback">{{ t('fantasy.ledger.timerHint', { n: POINTS_PER_HOUR }) }}</p>
              <div class="earnings-actions"><Button type="submit" variant="primary" :disabled="locked">{{ t('fantasy.ledger.startTimer') }}</Button></div>
            </form>
            <p v-else-if="usable.length">{{ t('fantasy.ledger.allRunning') }}</p>
            <Button v-else :disabled="linkLocked" @click="showDialog('role')">{{ t('fantasy.link.title') }}</Button>
          </template>
          <RoleLinkForm v-else-if="tray === 'role'" :key="linkVersion" :store="store" :locked="locked" @submit="submit" />
          <form v-else-if="tray === 'price'" class="earnings-dialog-form ledger-price-line" :aria-label="t('fantasy.ledger.priceTitle')" novalidate @submit.prevent="setPrice">
            <LedgerCoinField v-model="price" presentation="large" :label="t('fantasy.ledger.rateField')"
              autofocus :disabled="locked" required />
            <Button v-if="!pending || busy" type="submit" variant="primary" :disabled="locked" :loading="busy">{{ t('common.confirm') }}</Button>
          </form>
          <form v-else-if="tray === 'backfill'" class="earnings-dialog-form" :aria-label="t('fantasy.ledger.backfillForm')" novalidate @submit.prevent="backfill">
            <div class="earnings-fields">
              <SelectField v-model="roleId" :label="t('fantasy.ledger.backfillRole')" autofocus :options="usable.map(({ id, name }) => ({ value: id, label: name }))" :disabled="locked" />
              <DateTimeField :label="t('fantasy.ledger.backfillDate')" v-model="date" type="date" :max="today()" :disabled="locked" required />
              <TextField v-model="minutes" :label="t('fantasy.ledger.minutes')" autocomplete="off" inputmode="numeric" :disabled="locked" required />
            </div>
            <div class="earnings-actions">
              <Button type="submit" variant="primary" :disabled="locked">{{ t('fantasy.ledger.saveSession') }}{{ estimate === undefined ? '' : ' · ' + t('fantasy.ledger.estimate', { amount: coinText(estimate) }) }}</Button>
            </div>
          </form>
          <div v-else-if="tray === 'history'">
            <p class="earnings-feedback">{{ t('fantasy.ledger.estimateHint') }}</p>
            <div class="earnings-fields earnings-form">
              <DateTimeField :label="t('fantasy.ledger.cardMonth')" v-model="month" type="month" :disabled="busy" />
              <SelectField v-model="roleFilter" :label="t('fantasy.ledger.cardRole')" :options="[{ value: '', label: t('fantasy.ledger.allRoles') }, ...options]" />
            </div>
            <p v-if="!isEarningsMonth(month)" class="earnings-feedback">{{ t('fantasy.ledger.invalidMonth') }}</p>
            <p v-else-if="loadedMonth !== month && !loadError" class="earnings-feedback" role="status">{{ t('fantasy.ledger.loadingMonth') }}</p>
            <p v-else-if="!loadError && !history.length" class="earnings-feedback">{{ t('fantasy.ledger.noSession') }}</p>
            <template v-else-if="!loadError && history.length">
              <p class="earnings-feedback" role="status">
                {{ t('fantasy.ledger.sessionSummary', { n: history.length, duration: durationLabel(historyTotals.seconds), amount: coinText(historyTotals.cost) }) }}
              </p>
              <ul class="earnings-list" :aria-label="t('fantasy.ledger.logTitle')">
                <li v-for="session in history" :key="session.id">
                  <div class="earnings-line">
                    <time :datetime="session.occurredOn">{{ session.occurredOn }}</time>
                    <span>{{ names.get(session.roleId) }}</span>
                    <span>{{ session.startedAt === null ? t('fantasy.ledger.backfill') : session.automatic ? t('fantasy.ledger.detected') : t('fantasy.ledger.manualSession') }} · {{ durationLabel(session.seconds ?? 0) }}</span>
                    <span>{{ session.unbilled ? t('fantasy.ledger.paused') : t('fantasy.ledger.rateShort', { n: coinUnits(session.unitCoins) }) }}</span>
                  </div>
                  <span class="earnings-value">{{ t('fantasy.ledger.estimate', { amount: coinText(session.costCoins ?? 0) }) }}</span>
                </li>
              </ul>
            </template>
          </div>
          <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
          <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
          <p class="earnings-feedback" role="status">{{ status }}</p>
          <template v-if="pending && tray && !busy" #footer>
            <Button variant="primary" :loading="busy" @click="submit()">{{ t('fantasy.ledger.retryCard') }}</Button>
            <Button variant="ghost" :disabled="busy" @click="cancel">{{ t('fantasy.ledger.cancelCard') }}</Button>
          </template>
        </Dialog>
      </template>
      <div v-if="pending && !tray" class="earnings-actions">
        <Button variant="primary" :loading="busy" @click="submit()">{{ busy ? t('fantasy.ledger.saving') : t('fantasy.ledger.retryCard') }}</Button>
        <Button variant="ghost" :disabled="busy" @click="cancel">{{ t('fantasy.ledger.cancelCard') }}</Button>
      </div>
      <p v-if="!tray && error" class="earnings-feedback" role="alert">{{ error }}</p>
      <p v-if="!tray" class="earnings-sr-only" role="status">{{ status }}</p>
    </SurfacePanel>
</template>
