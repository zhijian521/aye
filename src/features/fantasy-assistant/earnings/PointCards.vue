<script setup lang="ts">
import { PlayIcon, PlusIcon, SquareIcon } from '../../../ui/icons'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { EarningsStore, PointCardMonth, PointCardRole, PointCardSession } from '../../../contracts/earnings'
import { Button, DateTimeField, Dialog, SelectField, SurfacePanel, TextField } from '../../../ui'
import MetricStrip from './MetricStrip.vue'
import RoleLinkForm from './RoleLinkForm.vue'
import { ledgerRoles } from './role-links'
import { t } from '../../../localization'
import { useLedgerWrites } from './ledger-writes'
import { compactCoins, dayChangePercent, estimateCardCost, isCalendarDay, isEarningsMonth, ledgerErrorMessage, MAX_POINT_CARD_MINUTES,
  numberFormat, POINTS_PER_HOUR, positiveInteger, today } from './earnings-ledger'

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
const dialogTitles = { start: '角色上线', get role() { return t('fantasy.link.title') }, price: '设置点卡单价', backfill: '补记在线时长', history: '点卡记录' }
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
const onlineMetrics = computed(() => {
  if (!summarySessions.value) return ['在线时长', '点卡花费'].map((label) => ({ label, value: summaryUnavailable.value ? '未读取' : '—' }))
  const current = summarizeOnlineDay(summarySessions.value, summaryDay.value, now.value, Date.parse(`${today(1, now.value)}T00:00:00`))
  const previous = summarizeOnlineDay(summarySessions.value, today(-1, now.value), now.value, Date.parse(`${summaryDay.value}T00:00:00`))
  return [
    { label: '在线时长', value: current.seconds ? durationLabel(current.seconds) : '—',
      previous: `昨日 ${previous.seconds ? durationLabel(previous.seconds) : '—'}`, change: dayChangePercent(current.seconds, previous.seconds) },
    { label: '点卡花费', value: current.cost ? compactCoins(current.cost) : '—',
      previous: `昨日 ${previous.cost ? compactCoins(previous.cost) : '—'}`, change: dayChangePercent(current.cost, previous.cost) },
  ]
})
const historyTotals = computed(() => history.value.reduce((total, session) => ({
  seconds: total.seconds + (session.seconds ?? 0),
  cost: total.cost + BigInt(session.costCoins ?? 0),
}), { seconds: 0, cost: 0n }))
const duration = computed(() => positiveInteger(minutes.value))
const estimate = computed(() => duration.value && duration.value <= MAX_POINT_CARD_MINUTES && data.value
  ? estimateCardCost(duration.value * 60, data.value.unitCoins) : undefined)
let loadSequence = 0
let summarySequence = 0
let interval: ReturnType<typeof setInterval>

function durationLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return [hours ? `${hours} 小时` : '', minutes % 60 ? `${minutes % 60} 分` : '', seconds % 60 ? `${seconds % 60} 秒` : '']
    .filter(Boolean).join(' ') || '0 秒'
}

function summarizeOnlineDay(sessions: readonly PointCardSession[], day: string, timestamp: number, dayEnd: number) {
  const dayStart = Date.parse(`${day}T00:00:00`)
  let seconds = 0
  let cost = 0n
  for (const session of sessions) {
    let elapsed = session.seconds ?? 0
    if (session.startedAt === null) {
      // 补记没有具体开始时间，只归入用户填写的日期。
      if (session.occurredOn !== day) continue
    } else {
      const endedAt = session.seconds === null ? timestamp : session.startedAt + session.seconds * 1000
      elapsed = Math.floor((Math.min(endedAt, dayEnd) - Math.max(session.startedAt, dayStart)) / 1000)
    }
    if (elapsed <= 0) continue
    seconds += elapsed
    const savedCost = elapsed === session.seconds ? session.costCoins : null
    cost += BigInt(savedCost ?? estimateCardCost(elapsed, session.unitCoins) ?? 0)
  }
  return { seconds, cost }
}

function readCards(month: string) {
  const pending = cardReads.get(month)
  if (pending) return pending
  const request = props.store.listPointCards(month).finally(() => cardReads.delete(month))
  cardReads.set(month, request)
  return request
}

async function refreshOnline() {
  const sequence = ++summarySequence
  const months = new Set([summaryDay.value.slice(0, 7), today(-2, now.value).slice(0, 7)])
  try {
    const rows = await Promise.all([...months].map(readCards))
    if (sequence !== summarySequence) return
    // 月查询都会带上活跃记录；跨月时同一计时只累计一次。
    summarySessions.value = [...new Map(rows.flatMap(({ sessions }) => sessions.map((session) => [session.id, session] as const))).values()]
    summaryUnavailable.value = false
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
    if (data.value?.unitCoins !== next.unitCoins) price.value = String(next.unitCoins)
    data.value = next
    emit('roles', roles.value)
    loadedMonth.value = value
    if (!usable.value.some(r => r.id === roleId.value)) roleId.value = usable.value[0]?.id ?? ''
  } catch (cause) {
    if (sequence === loadSequence) loadError.value = ledgerErrorMessage(cause) || '无法读取角色点卡记录。'
  }
}

function showDialog(mode: keyof typeof dialogTitles) {
  if (locked.value) return
  error.value = ''
  status.value = ''
  if (mode === 'start') startId.value = offlineRoles.value[0]?.id ?? ''
  tray.value = mode
}

defineExpose({ showDialog, locked })

function startRole() {
  const role = offlineRoles.value.find(({ id }) => id === startId.value)
  if (role) toggleRole(role)
}

function fail(message: string) {
  error.value = message
  status.value = ''
}

function setPrice() {
  const unitCoins = positiveInteger(price.value)
  if (!unitCoins || unitCoins > MAX_POINT_CARD_PRICE) return fail('点卡单价须为 1 到 10 亿之间的整数。')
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
    return fail(`请选择角色和不晚于今天的日期，并输入 1–${MAX_POINT_CARD_MINUTES} 分钟。`)
  }
  void submit({ type: 'backfill', id: crypto.randomUUID(), roleId: roleId.value, occurredOn: date.value,
    minutes: duration.value, unitCoins: data.value.unitCoins })
}

const receipts = {
  get 'unlink-role'() { return t('fantasy.link.removed') },
  get 'link-role'() { return t('fantasy.link.saved') }, 'set-price': '点卡单价已保存。', start: '已开始计时。',
  stop: '计时已结束，点卡记录已保存。', backfill: '点卡记录已补记。',
}

async function submit(change = pending.value) {
  if (!change || writes.restoring.value || busy.value || (pending.value ? change !== pending.value : locked.value)) return
  pending.value = change
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    await props.store.changePointCards(change)
    pending.value = undefined
    status.value = receipts[change.type]
    if (change.type === 'backfill') {
      minutes.value = ''
      roleFilter.value = change.roleId
      month.value = change.occurredOn.slice(0, 7)
      tray.value = 'history'
    }
    await load()
    if (change.type === 'link-role' || change.type === 'unlink-role' || change.type === 'set-price' || change.type === 'start') tray.value = ''
  } catch (cause) {
    const message = ledgerErrorMessage(cause)
    if (message) pending.value = undefined
    error.value = message || '保存结果未确认，可用同一请求重试。'
    if (cause === 'role-active' || cause === 'link-conflict' || cause === 'profile-unavailable') {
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
  status.value = '已取消重试，请核对本机记录。'
  void load()
}

if (busy.value) watch(busy, () => { void load() }, { once: true })
watch(month, (value) => { if (!busy.value) void load(value, false) })
watch(summaryDay, () => {
  summarySessions.value = undefined
  void refreshOnline()
})
void load()
onMounted(() => { interval = setInterval(() => { now.value = Date.now() }, 1000) })
onUnmounted(() => { clearInterval(interval); loadSequence += 1; summarySequence += 1 })
</script>

<template>
  <div class="earnings-head-cards">
    <MetricStrip title="今日在线" :icon="PlayIcon" :metrics="onlineMetrics" />
    <slot name="income" />
    <SurfacePanel as="section" variant="quiet" aria-labelledby="earnings-card-title">
      <header class="earnings-section-heading">
        <h2 id="earnings-card-title">角色记录</h2>
        <div v-if="data" class="earnings-toolbar">
          <Button size="sm" variant="ghost" :disabled="!usable.length || locked" aria-haspopup="dialog" @click="showDialog('backfill')">补记</Button>
          <Button size="sm" variant="ghost" :disabled="!roles.length || locked" aria-haspopup="dialog" @click="showDialog('history')">记录</Button>
          <Button size="sm" :disabled="locked" aria-haspopup="dialog" @click="showDialog('price')">
            点价 {{ numberFormat.format(data.unitCoins) }} 币 / 点
          </Button>
        </div>
      </header>
      <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
      <Button v-if="loadError" variant="ghost" @click="load()">重试读取点卡记录</Button>
      <p v-else-if="!data" class="earnings-feedback" role="status">正在读取点卡记录…</p>
      <div v-else-if="data.profiles === null" class="earnings-feedback" role="alert">
        <span>{{ t('fantasy.link.readError') }}</span>
        <Button size="sm" variant="ghost" @click="load()">{{ t('common.retry') }}</Button>
      </div>
      <template v-if="data">
        <div class="earnings-tiles" role="group" aria-label="角色上下线">
          <Button v-for="role in roles" :key="role.id" :variant="active.has(role.id) ? 'primary' : 'secondary'" :aria-disabled="locked || undefined"
            :disabled="role.unavailable && !active.has(role.id)"
            :aria-label="`${role.name}，${active.has(role.id) ? '下线' : '上线'}`" @click="toggleRole(role)">
            <template #icon><component :is="active.has(role.id) ? SquareIcon : PlayIcon" class="zj-icon" aria-hidden="true" /></template>
            <span>{{ role.name }}</span>
            <span class="earnings-tile-value">
              {{ active.has(role.id) ? `下线 · ${durationLabel(Math.max(0, Math.floor((now - (active.get(role.id)?.startedAt ?? now)) / 1000)))}` : '上线' }}
            </span>
          </Button>
          <Button size="sm" variant="ghost" :disabled="linkLocked" aria-haspopup="dialog" @click="showDialog('role')">
            <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>{{ t('fantasy.link.title') }}
          </Button>
        </div>
        <Dialog v-model:open="dialogOpen" :title="tray ? dialogTitles[tray] : '角色点卡'" :dismissible="!busy && !pending"
          :size="tray === 'history' ? 'lg' : 'md'">
          <template v-if="tray === 'start'">
            <form v-if="offlineRoles.length" class="earnings-dialog-form" @submit.prevent="startRole">
              <SelectField v-model="startId" label="选择角色" autofocus :options="offlineRoles.map(({ id, name }) => ({ value: id, label: name }))" :disabled="locked" />
              <p class="earnings-feedback">每角色每小时 {{ POINTS_PER_HOUR }} 点；关闭应用不会结束计时。</p>
              <div class="earnings-actions"><Button type="submit" variant="primary" :disabled="locked">开始计时</Button></div>
            </form>
            <p v-else-if="usable.length">当前角色都在计时。可在角色记录中下线。</p>
            <Button v-else :disabled="linkLocked" @click="showDialog('role')">{{ t('fantasy.link.title') }}</Button>
          </template>
          <RoleLinkForm v-else-if="tray === 'role'" :key="linkVersion" :store="store" :locked="locked" @submit="submit" />
          <form v-else-if="tray === 'price'" class="earnings-dialog-form" aria-label="设置点卡单价" novalidate @submit.prevent="setPrice">
            <TextField v-model="price" presentation="large" label="点卡单价（梦幻币 / 点）"
              autofocus autocomplete="off" inputmode="numeric" :disabled="locked" required />
            <div class="earnings-actions"><Button type="submit" variant="primary" :disabled="locked">保存点卡单价</Button></div>
          </form>
          <form v-else-if="tray === 'backfill'" class="earnings-dialog-form" aria-label="补记点卡记录" novalidate @submit.prevent="backfill">
            <div class="earnings-fields">
              <SelectField v-model="roleId" label="补记角色" autofocus :options="usable.map(({ id, name }) => ({ value: id, label: name }))" :disabled="locked" />
              <DateTimeField label="补记日期" v-model="date" type="date" :max="today()" :disabled="locked" required />
              <TextField v-model="minutes" label="在线分钟数" autocomplete="off" inputmode="numeric" :disabled="locked" required />
            </div>
            <div class="earnings-actions">
              <Button type="submit" variant="primary" :disabled="locked">保存补记{{ estimate === undefined ? '' : ` · 预计 ${numberFormat.format(estimate)} 币` }}</Button>
            </div>
          </form>
          <div v-else-if="tray === 'history'">
            <p class="earnings-feedback">这里记录预计点卡成本，不计为已支付支出。</p>
            <div class="earnings-fields earnings-form">
              <DateTimeField label="点卡月份" v-model="month" type="month" :disabled="busy" />
              <SelectField v-model="roleFilter" label="筛选点卡角色" :options="[{ value: '', label: '所有角色' }, ...options]" />
            </div>
            <p v-if="!isEarningsMonth(month)" class="earnings-feedback">请选择有效的点卡月份。</p>
            <p v-else-if="loadedMonth !== month && !loadError" class="earnings-feedback" role="status">正在读取所选月份…</p>
            <p v-else-if="!loadError && !history.length" class="earnings-feedback">未找到该月份和角色的点卡记录。</p>
            <template v-else-if="!loadError && history.length">
              <p class="earnings-feedback" role="status">
                {{ history.length }} 条角色记录 · 累计 {{ durationLabel(historyTotals.seconds) }} · 预计 {{ numberFormat.format(historyTotals.cost) }} 币
              </p>
              <ul class="earnings-list" aria-label="点卡记录">
                <li v-for="session in history" :key="session.id">
                  <div class="earnings-line">
                    <time :datetime="session.occurredOn">{{ session.occurredOn }}</time>
                    <span>{{ names.get(session.roleId) }}</span>
                    <span>{{ session.startedAt === null ? '补记' : '手动计时' }} · {{ durationLabel(session.seconds ?? 0) }}</span>
                    <span>{{ numberFormat.format(session.unitCoins) }} 币/点</span>
                  </div>
                  <span class="earnings-value">预计 {{ numberFormat.format(session.costCoins ?? 0) }} 币</span>
                </li>
              </ul>
            </template>
          </div>
          <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
          <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
          <p class="earnings-feedback" role="status">{{ status }}</p>
          <template v-if="pending && tray" #footer>
            <Button variant="primary" :loading="busy" @click="submit()">重试点卡保存</Button>
            <Button variant="ghost" :disabled="busy" @click="cancel">取消点卡重试</Button>
          </template>
        </Dialog>
      </template>
      <div v-if="pending && !tray" class="earnings-actions">
        <Button variant="primary" :loading="busy" @click="submit()">{{ busy ? '正在保存' : '重试点卡保存' }}</Button>
        <Button variant="ghost" :disabled="busy" @click="cancel">取消点卡重试</Button>
      </div>
      <p v-if="!tray && error" class="earnings-feedback" role="alert">{{ error }}</p>
      <p v-if="!tray" class="earnings-feedback" role="status">{{ status }}</p>
    </SurfacePanel>
  </div>
</template>
