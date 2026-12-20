<script setup lang="ts">
import { CoinsIcon, DownloadIcon, HistoryIcon, NotebookIcon, PackageIcon, PlayIcon } from '../../../ui/icons'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'

import { Button, DateTimeField, Dialog, EmptyState, PageHeading, SelectField, SurfacePanel, TextField, vTooltip } from '../../../ui'
import type { EarningsEntry, EarningsStore, PointCardRole } from '../../../contracts/earnings'
import LedgerBackup from './LedgerBackup.vue'
import LedgerCorrection from './LedgerCorrection.vue'
import MetricStrip from './MetricStrip.vue'
import PointCards from './PointCards.vue'
import QuickEarnings from './QuickEarnings.vue'
import type { PricePoint } from '../../../contracts/economy'
import { allocateQuickCoins, compactCoins, createEarningsEntry, dayChangePercent, isEarningsMonth, ledgerErrorMessage, MAX_EARNINGS_NOTE_LENGTH, numberFormat, summarizeEarningsMonth, today } from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'
import { quickItemImage } from '../quick-catalog'

const props = defineProps<{ store?: EarningsStore; reference?: PricePoint }>()
const emit = defineEmits<{ clearReference: [] }>()
const directions = [{ value: 'income', label: '收入' }, { value: 'expense', label: '支出' }]
const day = ref(today())
const occurredOn = ref(day.value)
const roles = shallowRef<readonly PointCardRole[]>([])
const availableRoles = computed(() => roles.value.filter(role => !role.unavailable))
const roleNames = computed(() => new Map(roles.value.map((role) => [role.id, role.name])))
const showHistory = ref(false)
const writes = useLedgerWrites(props.store)
const { pending, busy: saving, error: saveError } = writes.manual
const showBackup = ref(false)
const editingEntry = shallowRef<EarningsEntry>()
const correctionOpen = ref(Boolean(writes.correction.pending.value) && !writes.correction.busy.value)
const correctionFeedback = ref('')
const restoredRevision = ref(0)
const showManual = ref(Boolean(pending.value))
const pointCards = useTemplateRef('pointCards')
const manualTitle = useTemplateRef('manualTitle')
const todayTitle = useTemplateRef('todayTitle')
const todayEntries = shallowRef<readonly EarningsEntry[]>()
const todayError = ref('')
const receipts = computed(() => (todayEntries.value ?? []).flatMap((entry) => entry.quick && entry.occurredOn === day.value
  ? [{ ...entry.quick, entry, allocation: formatAllocation(entry), image: quickItemImage(entry.quick.name) }] : []))
const todayTotal = computed(() => receipts.value.reduce((sum, { entry }) =>
  sum + BigInt(entry.direction === 'expense' ? -entry.amountCoins : entry.amountCoins), 0n))
const dailySummary = shallowRef<{ current: ReturnType<typeof summarizeEarningsMonth>; previous: ReturnType<typeof summarizeEarningsMonth> }>()
const summaryUnavailable = ref(false)
const incomeMetrics = computed(() => {
  const { current, previous } = dailySummary.value ?? {}
  if (!current || !previous) return ['净额', '笔数'].map((label) => ({ label, value: summaryUnavailable.value ? '未读取' : '—' }))
  const countChange = current.count - previous.count
  return [
    { label: '净额', value: current.netCoins ? compactCoins(current.netCoins) : '—',
      previous: `昨日 ${previous.netCoins ? compactCoins(previous.netCoins) : '—'}`,
      change: dayChangePercent(current.netCoins, previous.netCoins) },
    { label: '笔数', value: String(current.count), previous: `昨日 ${previous.count} 笔`,
      change: `${countChange === 0 ? '±' : countChange > 0 ? '+' : '−'}${Math.abs(countChange)} 笔` },
  ]
})
let summarySequence = 0
let todaySequence = 0
let dayInterval: ReturnType<typeof setInterval>
const month = ref(occurredOn.value.slice(0, 7))
const direction = ref<string>(pending.value?.direction ?? 'income')
const amount = ref(pending.value ? String(pending.value.amountCoins) : '')
const note = ref(pending.value?.note ?? '')
if (pending.value) occurredOn.value = pending.value.occurredOn
if (!pending.value) saveError.value = ''
const saveStatus = ref('')
const rows = shallowRef<readonly EarningsEntry[]>()
const historyRole = ref('')
const historyQuery = ref('')
const historyRoleOptions = computed(() => [
  { value: '', label: '所有角色' },
  { value: ':unassigned', label: '未指定角色' },
  ...roles.value.map(({ id, name }) => ({ value: id, label: name })),
])
const historyRows = computed(() => {
  const role = historyRole.value
  const query = historyQuery.value.trim().toLocaleLowerCase()
  return (rows.value ?? []).filter(({ quick, note }) => {
    if (role === ':unassigned' && (quick?.roleId || quick?.splitRoleIds?.length)) return false
    if (role && role !== ':unassigned' && quick?.roleId !== role && !quick?.splitRoleIds?.includes(role)) return false
    return !query || `${quick?.name ?? ''} ${note}`.toLocaleLowerCase().includes(query)
  })
})
const loadError = ref('')
let loadSequence = 0
let disposed = false

const formMessages = {
  'invalid-day': '请输入有效的账目日期。',
  'invalid-direction': '请选择收入或支出。',
  'invalid-id': '无法生成本次记账编号，请重新打开页面再试。',
  'invalid-amount': '金额须为大于 0 的整数，单位为梦幻币。',
  'invalid-note': `备注最多 ${MAX_EARNINGS_NOTE_LENGTH} 个字符，且不能包含空字符。`,
}

function formatAllocation(entry: EarningsEntry) {
  const shares = allocateQuickCoins(entry)
  return shares.map(({ id, amountCoins }) => {
    const name = roleNames.value.get(id) ?? id
    return shares.length > 1 ? `${name}：${numberFormat.format(amountCoins)} 币` : name
  }).join(' · ')
}

function openCorrection(entry: EarningsEntry) {
  editingEntry.value = entry
  correctionFeedback.value = ''
  correctionOpen.value = true
}

function refreshCorrection(saved: boolean) {
  correctionFeedback.value = saved ? '流水更正已保存。' : '请核对最新流水；原编辑可能已提交或被其他操作修改。'
  refreshDaily()
  if (showHistory.value) void loadMonth()
}

async function loadToday() {
  if (!props.store) return
  const sequence = ++todaySequence
  const currentDay = today()
  if (day.value !== currentDay) todayEntries.value = undefined
  day.value = currentDay
  todayError.value = ''
  try {
    const entries = await props.store.listQuickEntriesForDay(day.value)
    if (sequence === todaySequence) todayEntries.value = entries
  } catch (cause) {
    if (sequence === todaySequence) todayError.value = ledgerErrorMessage(cause) || '无法读取今日速记。'
  }
}

async function loadSummary() {
  if (!props.store) return
  const sequence = ++summarySequence
  const now = Date.now()
  const currentDay = today(0, now)
  const previousDay = today(-1, now)
  const currentMonth = currentDay.slice(0, 7)
  const previousMonth = previousDay.slice(0, 7)
  try {
    const currentRead = props.store.listMonth(currentMonth)
    const [current, previous] = await Promise.all([currentRead, previousMonth === currentMonth ? currentRead : props.store.listMonth(previousMonth)])
    if (sequence !== summarySequence) return
    dailySummary.value = {
      current: summarizeEarningsMonth(current.filter((entry) => entry.occurredOn === currentDay), currentMonth),
      previous: summarizeEarningsMonth(previous.filter((entry) => entry.occurredOn === previousDay), previousMonth),
    }
    summaryUnavailable.value = false
  } catch {
    if (sequence !== summarySequence) return
    dailySummary.value = undefined
    summaryUnavailable.value = true
  }
}

function refreshDaily() {
  if (day.value !== today()) dailySummary.value = undefined
  void loadToday()
  void loadSummary()
}

function refreshQuick() {
  refreshDaily()
  if (showHistory.value && month.value === today().slice(0, 7)) void loadMonth()
}

async function toggleManual() {
  showManual.value = !showManual.value
  if (!showManual.value) return
  await nextTick()
  manualTitle.value?.focus()
}

async function loadMonth(value = month.value) {
  if (!props.store) return
  const sequence = ++loadSequence
  rows.value = undefined
  loadError.value = ''
  if (!isEarningsMonth(value)) {
    loadError.value = '请选择有效的账目月份。'
    return
  }

  try {
    const entries = await props.store.listMonth(value)
    if (sequence === loadSequence) rows.value = entries
  } catch (error) {
    if (sequence === loadSequence) loadError.value = ledgerErrorMessage(error) || '无法读取本机流水，请重试。'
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
    const result = createEarningsEntry({ id: globalThis.crypto?.randomUUID?.() ?? '', occurredOn: occurredOn.value,
      direction: direction.value, amountCoinsText: amount.value, note: note.value })
    if ('error' in result) {
      saveError.value = formMessages[result.error]
      return
    }
    entry = result.entry
    pending.value = entry
  }

  saving.value = true
  try {
    await props.store.saveEntry(entry)
    pending.value = undefined
  } catch (error) {
    const message = ledgerErrorMessage(error)
    if (message) pending.value = undefined
    saveError.value = message || '本次保存未确认。可用同一笔记录重试，不会重复记账。'
    return
  } finally {
    saving.value = false
  }

  if (disposed) return
  amount.value = ''
  note.value = ''
  saveStatus.value = '已保存到本机。'
  showEntryMonth(entry)
  void loadSummary()
}

function abandonRetry() {
  if (!pending.value || saving.value) return
  showEntryMonth(pending.value)
  pending.value = undefined
  amount.value = ''
  note.value = ''
  saveError.value = ''
  saveStatus.value = '已放弃重试。若此前已写入，请以本机流水为准。'
}

function refreshAfterRestore() {
  roles.value = []
  restoredRevision.value += 1
  todayEntries.value = undefined
  dailySummary.value = undefined
  rows.value = undefined
  refreshDaily()
  if (showHistory.value) void loadMonth()
}

if (saving.value) {
  watch(saving, () => {
    if (!pending.value && !saveError.value) {
      amount.value = ''
      note.value = ''
      saveStatus.value = '已保存到本机。'
      void loadSummary()
      if (showHistory.value) void loadMonth()
    }
  }, { once: true })
}
watch([month, showHistory], ([value, open]) => { if (open) void loadMonth(value) })
refreshDaily()
onMounted(() => {
  dayInterval = setInterval(() => { if (day.value !== today()) refreshDaily() }, 15000)
})
onUnmounted(() => {
  disposed = true
  loadSequence += 1
  todaySequence += 1
  summarySequence += 1
  clearInterval(dayInterval)
})
</script>

<template>
  <div class="earnings-view">
    <PageHeading title="收益账本" description="物品速记与角色点卡">
      <template v-if="store" #actions>
        <Button variant="ghost" aria-haspopup="dialog" @click="showBackup = true">
          <template #icon><DownloadIcon class="zj-icon" aria-hidden="true" /></template>备份与恢复
        </Button>
        <Button variant="ghost" aria-haspopup="dialog" @click="showHistory = true">
          <template #icon><HistoryIcon class="zj-icon" aria-hidden="true" /></template>历史流水
        </Button>
        <Button variant="ghost" :aria-expanded="showManual" aria-controls="earnings-manual" @click="toggleManual">
          <template #icon><NotebookIcon class="zj-icon" aria-hidden="true" /></template>手工记账
        </Button>
        <Button variant="primary" :disabled="pointCards?.locked ?? true" aria-haspopup="dialog" @click="pointCards?.showDialog('start')">
          <template #icon><PlayIcon class="zj-icon" aria-hidden="true" /></template>上线
        </Button>
      </template>
    </PageHeading>

    <p v-if="correctionFeedback && !showHistory" role="status">{{ correctionFeedback }}</p>
    <Button v-if="writes.correction.pending.value && !correctionOpen" :loading="writes.correction.busy.value" @click="correctionOpen = true">检查未确认的流水更正</Button>
    <SurfacePanel v-if="!store" variant="quiet">
      <EmptyState title="请在 Aye 桌面应用中记账" description="浏览器不会创建或修改本机账本。" />
    </SurfacePanel>

    <template v-else>
      <LedgerBackup v-model:open="showBackup" :store="store" @restored="refreshAfterRestore" />
      <PointCards ref="pointCards" :key="restoredRevision" :store="store" @roles="roles = $event">
        <template #income>
          <MetricStrip title="今日收益" :icon="CoinsIcon" :metrics="incomeMetrics" />
        </template>
      </PointCards>
      <div class="earnings-desk">
        <QuickEarnings :key="restoredRevision" :store="store" :roles="availableRoles" :day-count="receipts.length" :reference="reference"
          @clear-reference="emit('clearReference')" @recorded="refreshQuick" @verify="refreshQuick" @today="todayTitle?.focus()" />
        <SurfacePanel as="section" variant="quiet" class="earnings-today" aria-labelledby="earnings-today-title">
          <header class="earnings-section-heading">
            <h2 id="earnings-today-title" ref="todayTitle" tabindex="-1">今日速记</h2>
            <span class="earnings-count"><time :datetime="day">{{ day.slice(5).replace('-', '/') }}</time> · {{ receipts.length }} 笔</span>
          </header>
          <template v-if="todayError">
            <p role="alert" class="earnings-feedback">{{ todayError }}</p>
            <Button variant="ghost" size="sm" @click="loadToday">重试读取</Button>
          </template>
          <p v-else-if="!todayEntries" class="earnings-feedback" role="status">正在读取今日速记…</p>
          <p v-else-if="!receipts.length" class="earnings-receipt-empty">今天还没有速记</p>
          <ul v-else class="earnings-receipts" aria-label="今日速记明细">
            <li v-for="receipt in receipts" :key="receipt.entry.id">
              <button class="earnings-receipt" type="button" aria-haspopup="dialog"
                :disabled="writes.restoring.value || !!writes.correction.pending.value"
                v-tooltip="`${receipt.name} · ${numberFormat.format(receipt.unitCoins)} 币 / 件${receipt.allocation ? ` · ${receipt.allocation}` : ''}`"
                @click="openCorrection(receipt.entry)">
                <span class="earnings-receipt-art">
                  <span class="earnings-item-icon">
                    <img v-if="receipt.image" :src="receipt.image" alt="" width="34" height="34" decoding="async" />
                    <PackageIcon v-else aria-hidden="true" width="16" height="16" />
                  </span>
                  <small>×{{ numberFormat.format(receipt.quantity) }}</small>
                </span>
                <span v-if="!receipt.image" class="earnings-receipt-label">{{ receipt.name }}</span>
                <span class="earnings-price-chip">{{ compactCoins(receipt.entry.direction === 'expense' ? -receipt.unitCoins : receipt.unitCoins) }}</span>
                <span class="earnings-sr-only">更正{{ receipt.name }}{{ receipt.allocation ? ` · ${receipt.allocation}` : '' }} · 合计 {{ receipt.entry.direction === 'expense' ? '−' : '+' }}{{ compactCoins(receipt.entry.amountCoins) }}</span>
              </button>
            </li>
          </ul>
          <footer v-if="todayEntries && !todayError" class="earnings-receipt-total">
            <span>净额</span><span>{{ compactCoins(todayTotal) }}</span>
          </footer>
        </SurfacePanel>
      </div>

      <SurfacePanel v-show="showManual" id="earnings-manual" as="section" variant="quiet" aria-labelledby="earnings-entry-title">
        <h2 id="earnings-entry-title" ref="manualTitle" tabindex="-1">手工记账</h2>
        <form class="earnings-form" novalidate @submit.prevent="saveEntry">
          <div class="earnings-fields">
            <DateTimeField label="账目日期" v-model="occurredOn" type="date" required :disabled="Boolean(pending)" />
            <SelectField v-model="direction" label="收支方向" :options="directions" :disabled="Boolean(pending)" />
            <TextField v-model="amount" label="金额（梦幻币）" inputmode="numeric" autocomplete="off" required :disabled="Boolean(pending)" />
            <TextField v-model="note" label="备注（选填）" autocomplete="off" :disabled="Boolean(pending)" />
          </div>
          <div class="earnings-actions">
            <Button variant="primary" type="submit" :loading="saving">{{ pending && !saving ? '重试保存' : '保存记录' }}</Button>
            <Button v-if="pending && !saving" variant="ghost" @click="abandonRetry">放弃重试</Button>
          </div>
          <p v-if="saveError" class="earnings-feedback" role="alert">{{ saveError }}</p>
          <p class="earnings-feedback" role="status">{{ saveStatus }}</p>
        </form>
      </SurfacePanel>

      <LedgerCorrection v-model:open="correctionOpen" :store="store" :entry="editingEntry" :roles="roles"
        @corrected="refreshCorrection(true)" @reload="refreshCorrection(false)" />
      <Dialog v-model:open="showHistory" title="收益流水" size="lg">
        <div class="earnings-history-controls">
          <DateTimeField label="账目月份" v-model="month" type="month" autofocus />
          <SelectField v-model="historyRole" label="筛选收益角色" :options="historyRoleOptions" />
          <TextField v-model="historyQuery" label="查找物品或备注" inputmode="search" />
        </div>
        <p v-if="correctionFeedback" role="status">{{ correctionFeedback }}</p>
        <template v-if="loadError">
          <p class="earnings-feedback" role="alert">{{ loadError }}</p>
          <Button v-if="isEarningsMonth(month)" variant="ghost" @click="loadMonth()">重试读取</Button>
        </template>
        <p v-else-if="!rows" class="earnings-feedback" role="status">正在读取本机流水…</p>
        <template v-else>
          <p v-if="rows.length === 0" class="earnings-feedback">这个月还没有记录。</p>
          <p v-else class="earnings-feedback" role="status">
            {{ historyRows.length ? `显示 ${historyRows.length} / ${rows.length} 笔记录` : '没有符合筛选条件的收益流水。' }}
          </p>
          <ul v-if="historyRows.length" class="earnings-list" aria-label="本月流水">
            <li v-for="entry in historyRows" :key="entry.id">
              <div class="earnings-line">
                <time :datetime="entry.occurredOn">{{ entry.occurredOn }}</time>
                <span>{{ entry.direction === 'income' ? '收入' : '支出' }}</span>
                <template v-if="entry.quick">
                  <span>{{ entry.quick.name }}</span>
                  <span>{{ numberFormat.format(entry.quick.quantity) }} 件 × {{ numberFormat.format(entry.quick.unitCoins) }} 币</span>
                  <span v-if="entry.quick.roleId || entry.quick.splitRoleIds?.length">{{ formatAllocation(entry) }}</span>
                </template>
                <span v-if="entry.note">{{ entry.note }}</span>
              </div>
              <div class="earnings-actions earnings-history-value"><span class="earnings-value">{{ entry.direction === 'income' ? '+' : '−' }}{{ numberFormat.format(entry.amountCoins) }} 币</span>
                <Button size="sm" variant="ghost" :disabled="writes.restoring.value || !!writes.correction.pending.value" @click="openCorrection(entry)">更正</Button>
              </div>
            </li>
          </ul>
        </template>
      </Dialog>
    </template>
  </div>
</template>

<style src="./earnings.css"></style>
