<script setup lang="ts">
import { Download, History, NotebookPen, Package, ReceiptText } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'

import { Button, Dialog, EmptyState, PageHeading, SelectField, SurfacePanel, TextField } from '../../ui'
import type { EarningsEntry, EarningsStore, PointCardRole } from '../../contracts/earnings'
import LedgerBackup from './LedgerBackup.vue'
import LedgerCorrection from './LedgerCorrection.vue'
import PointCards from './PointCards.vue'
import QuickEarnings from './QuickEarnings.vue'
import type { PricePoint } from '../../contracts/economy'
import { allocateQuickCoins, compactCoins, createEarningsEntry, isEarningsMonth, ledgerErrorMessage, MAX_EARNINGS_NOTE_LENGTH, numberFormat, today } from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'
import { quickItemImage } from './quick-catalog'

const props = defineProps<{ store?: EarningsStore; reference?: PricePoint }>()
const emit = defineEmits<{ clearReference: [] }>()
const directions = [{ value: 'income', label: '收入' }, { value: 'expense', label: '支出' }]
const day = ref(today())
const occurredOn = ref(day.value)
const roles = shallowRef<readonly PointCardRole[]>([])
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
const manualTitle = useTemplateRef('manualTitle')
const todayTitle = useTemplateRef('todayTitle')
const todayEntries = shallowRef<readonly EarningsEntry[]>()
const todayError = ref('')
const receipts = computed(() => (todayEntries.value ?? []).flatMap((entry) => entry.quick && entry.occurredOn === day.value
  ? [{ ...entry.quick, id: entry.id, amountCoins: entry.amountCoins, allocation: formatAllocation(entry), image: quickItemImage(entry.quick.name) }] : []))
const todayTotal = computed(() => receipts.value.reduce((sum, entry) => sum + BigInt(entry.amountCoins), 0n))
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
  void loadToday()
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

function refreshQuick() {
  void loadToday()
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
  rows.value = undefined
  void loadToday()
  if (showHistory.value) void loadMonth()
}

if (saving.value) {
  watch(saving, () => {
    if (!pending.value && !saveError.value) {
      amount.value = ''
      note.value = ''
      saveStatus.value = '已保存到本机。'
      if (showHistory.value) void loadMonth()
    }
  }, { once: true })
}
watch([month, showHistory], ([value, open]) => { if (open) void loadMonth(value) })
void loadToday()
onMounted(() => {
  dayInterval = setInterval(() => { if (day.value !== today()) void loadToday() }, 15000)
})
onUnmounted(() => {
  disposed = true
  loadSequence += 1
  todaySequence += 1
  clearInterval(dayInterval)
})
</script>

<template>
  <div class="workbench-view earnings-view">
    <PageHeading title="收益账本" description="物品速记与角色点卡">
      <template v-if="store" #actions>
        <Button variant="ghost" aria-haspopup="dialog" @click="showBackup = true">
          <template #icon><Download class="zj-icon" aria-hidden="true" /></template>备份与恢复
        </Button>
        <Button variant="ghost" aria-haspopup="dialog" @click="showHistory = true">
          <template #icon><History class="zj-icon" aria-hidden="true" /></template>历史流水
        </Button>
        <Button variant="ghost" :aria-expanded="showManual" aria-controls="earnings-manual" @click="toggleManual">
          <template #icon><NotebookPen class="zj-icon" aria-hidden="true" /></template>手工记账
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
      <PointCards :key="restoredRevision" :store="store" @roles="roles = $event" />
      <div class="earnings-desk">
        <QuickEarnings :key="restoredRevision" :store="store" :roles="roles" :day-count="receipts.length" :reference="reference"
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
          <div v-else-if="!receipts.length" class="earnings-receipt-empty">
            <ReceiptText :size="27" :stroke-width="1.4" aria-hidden="true" />
            <p>今天还没有速记</p>
            <p>记下一件物品，就会出现在这里。</p>
          </div>
          <ul v-else class="earnings-receipts" aria-label="今日速记明细">
            <li v-for="receipt in receipts" :key="receipt.id">
              <span class="earnings-item-icon" :class="{ 'has-image': receipt.image }">
                <img v-if="receipt.image" :src="receipt.image" alt="" width="26" height="26" decoding="async" />
                <Package v-else aria-hidden="true" :stroke-width="1.6" />
              </span>
              <span class="earnings-receipt-name">
                <span>{{ receipt.name }}</span>
                <small>×{{ numberFormat.format(receipt.quantity) }}<template v-if="receipt.allocation"> · {{ receipt.allocation }}</template></small>
              </span>
              <span class="earnings-receipt-amount">+{{ compactCoins(receipt.amountCoins) }}</span>
            </li>
          </ul>
          <footer v-if="todayEntries && !todayError" class="earnings-receipt-total">
            <span>速记小计</span><span>{{ compactCoins(todayTotal) }}</span>
          </footer>
        </SurfacePanel>
      </div>

      <SurfacePanel v-show="showManual" id="earnings-manual" as="section" variant="quiet" aria-labelledby="earnings-entry-title">
        <h2 id="earnings-entry-title" ref="manualTitle" tabindex="-1">手工记账</h2>
        <form class="earnings-form" novalidate @submit.prevent="saveEntry">
          <div class="earnings-fields">
            <label class="zj-field earnings-date">
              <span class="zj-field-label">账目日期</span>
              <input v-model="occurredOn" class="zj-field-control" type="date" required :disabled="Boolean(pending)" />
            </label>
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
        <label class="zj-field earnings-month">
          <span class="zj-field-label">账目月份</span>
          <input v-model="month" class="zj-field-control" type="month" autofocus />
        </label>
        <p v-if="correctionFeedback" role="status">{{ correctionFeedback }}</p>
        <template v-if="loadError">
          <p class="earnings-feedback" role="alert">{{ loadError }}</p>
          <Button v-if="isEarningsMonth(month)" variant="ghost" @click="loadMonth()">重试读取</Button>
        </template>
        <p v-else-if="!rows" class="earnings-feedback" role="status">正在读取本机流水…</p>
        <template v-else>
          <p v-if="rows.length === 0" class="earnings-feedback">这个月还没有记录。</p>
          <ul v-else class="earnings-list" aria-label="本月流水">
            <li v-for="entry in rows" :key="entry.id">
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
