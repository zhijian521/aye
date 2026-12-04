<script setup lang="ts">
import { Play, Plus, Square } from '@lucide/vue'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { EarningsStore, PointCardMonth, PointCardRole } from '../../contracts/earnings'
import { Button, Dialog, SelectField, SurfacePanel, TextField } from '../../ui'
import { useLedgerWrites } from './ledger-writes'
import { estimateCardCost, isCalendarDay, isEarningsMonth, ledgerErrorMessage, MAX_POINT_CARD_MINUTES,
  numberFormat, POINTS_PER_HOUR, positiveInteger, today, validName } from './earnings-ledger'

const MAX_POINT_CARD_PRICE = 1_000_000_000
const props = defineProps<{ store: EarningsStore }>()
const emit = defineEmits<{ roles: [roles: readonly PointCardRole[]] }>()
const date = ref(today())
const month = ref(date.value.slice(0, 7))
const data = shallowRef<PointCardMonth>()
const loadedMonth = ref('')
const dialogTitles = { role: '添加角色', price: '设置点卡单价', backfill: '补记在线时长', history: '点卡记录' }
const tray = ref<keyof typeof dialogTitles | ''>('')
const dialogOpen = computed({
  get: () => Boolean(tray.value),
  set: (open) => { if (!open) tray.value = '' },
})
const roleName = ref('')
const roleId = ref('')
const roleFilter = ref('')
const minutes = ref('')
const price = ref('')
const now = ref(Date.now())
const writes = useLedgerWrites(props.store)
const { busy, pending, error } = writes.cards
if (!pending.value) error.value = ''
const status = ref('')
const loadError = ref('')
const locked = computed(() => writes.restoring.value || busy.value || Boolean(pending.value) || !data.value || Boolean(loadError.value))
const roles = computed(() => data.value?.roles ?? [])
const options = computed(() => roles.value.map((role) => ({ value: role.id, label: role.name })))
const names = computed(() => new Map(roles.value.map((role) => [role.id, role.name])))
const active = computed(() => new Map(data.value?.sessions.filter((session) => session.seconds === null)
  .map((session) => [session.roleId, session])))
const history = computed(() => data.value?.sessions.filter((session) => session.seconds !== null
  && session.occurredOn.slice(0, 7) === month.value && (!roleFilter.value || session.roleId === roleFilter.value)) ?? [])
const duration = computed(() => positiveInteger(minutes.value))
const estimate = computed(() => duration.value && duration.value <= MAX_POINT_CARD_MINUTES && data.value
  ? estimateCardCost(duration.value * 60, data.value.unitCoins) : undefined)
let loadSequence = 0
let interval: ReturnType<typeof setInterval>

function durationLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return [hours ? `${hours} 小时` : '', minutes % 60 ? `${minutes % 60} 分` : '', seconds % 60 ? `${seconds % 60} 秒` : '']
    .filter(Boolean).join(' ') || '0 秒'
}

async function load(value = month.value) {
  const sequence = ++loadSequence
  loadError.value = ''
  // 月份留空时仍加载当前月份的角色和计时，不阻塞上线、下线和补记。
  try {
    const next = await props.store.listPointCards(isEarningsMonth(value) ? value : today().slice(0, 7))
    if (sequence !== loadSequence) return
    if (data.value?.unitCoins !== next.unitCoins) price.value = String(next.unitCoins)
    data.value = next
    emit('roles', next.roles)
    loadedMonth.value = value
    if (!roleId.value) roleId.value = next.roles[0]?.id ?? ''
  } catch (cause) {
    if (sequence === loadSequence) loadError.value = ledgerErrorMessage(cause) || '无法读取角色点卡记录。'
  }
}

function showDialog(mode: keyof typeof dialogTitles) {
  if (locked.value) return
  error.value = ''
  status.value = ''
  tray.value = mode
}

function fail(message: string) {
  error.value = message
  status.value = ''
}

function addRole() {
  const name = roleName.value.trim()
  if (!validName(name)) return fail('角色名称须为 1–60 个字符。')
  void submit({ type: 'add-role', id: crypto.randomUUID(), name })
}

function setPrice() {
  const unitCoins = positiveInteger(price.value)
  if (!unitCoins || unitCoins > MAX_POINT_CARD_PRICE) return fail('点卡单价须为 1 到 10 亿之间的整数。')
  void submit({ type: 'set-price', unitCoins })
}

function toggleRole(role: PointCardRole) {
  if (locked.value) return
  const session = active.value.get(role.id)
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
  'add-role': '角色已添加。', 'set-price': '点卡单价已保存。', start: '已开始计时。',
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
    if (change.type === 'add-role') roleName.value = ''
    if (change.type === 'backfill') {
      minutes.value = ''
      roleFilter.value = change.roleId
      month.value = change.occurredOn.slice(0, 7)
      tray.value = 'history'
    }
    await load()
    if (change.type === 'add-role' || change.type === 'set-price') tray.value = ''
  } catch (cause) {
    const message = ledgerErrorMessage(cause)
    if (message) pending.value = undefined
    error.value = message || '保存结果未确认，可用同一请求重试。'
    if (cause === 'role-active') await load()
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
watch(month, (value) => { if (!busy.value) void load(value) }, { immediate: true })
onMounted(() => { interval = setInterval(() => { now.value = Date.now() }, 1000) })
onUnmounted(() => { clearInterval(interval); loadSequence += 1 })
</script>

<template>
  <SurfacePanel as="section" variant="quiet" aria-labelledby="earnings-card-title">
    <header class="earnings-section-heading">
      <div>
        <h2 id="earnings-card-title">角色记录</h2>
        <p>手动上下线，按每角色每小时 {{ POINTS_PER_HOUR }} 点估算；关闭应用不会结束计时。</p>
      </div>
      <div v-if="data" class="earnings-toolbar">
        <Button size="sm" variant="ghost" :disabled="!roles.length || locked" aria-haspopup="dialog" @click="showDialog('backfill')">补记</Button>
        <Button size="sm" variant="ghost" :disabled="!roles.length || locked" aria-haspopup="dialog" @click="showDialog('history')">记录</Button>
        <Button size="sm" :disabled="locked" aria-haspopup="dialog" @click="showDialog('price')">
          点价 {{ numberFormat.format(data.unitCoins) }} 币 / 点
        </Button>
      </div>
    </header>
    <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
    <Button v-if="loadError" variant="ghost" @click="load()">重试读取点卡记录</Button>
    <p v-else-if="!data" class="earnings-feedback" role="status">正在读取点卡记录…</p>
    <template v-if="data">
      <div class="earnings-tiles" role="group" aria-label="角色上下线">
        <Button v-for="role in roles" :key="role.id" :variant="active.has(role.id) ? 'primary' : 'secondary'" :aria-disabled="locked || undefined"
          :aria-label="`${role.name}，${active.has(role.id) ? '下线' : '上线'}`" @click="toggleRole(role)">
          <template #icon><component :is="active.has(role.id) ? Square : Play" class="zj-icon" aria-hidden="true" /></template>
          <span>{{ role.name }}</span>
          <span class="earnings-tile-value">
            {{ active.has(role.id) ? `下线 · ${durationLabel(Math.max(0, Math.floor((now - (active.get(role.id)?.startedAt ?? now)) / 1000)))}` : '上线' }}
          </span>
        </Button>
        <Button size="sm" variant="ghost" :disabled="locked" aria-haspopup="dialog" @click="showDialog('role')">
          <template #icon><Plus class="zj-icon" aria-hidden="true" /></template>添加角色
        </Button>
      </div>
      <Dialog v-model:open="dialogOpen" :title="tray ? dialogTitles[tray] : '角色点卡'" :dismissible="!busy && !pending"
        :size="tray === 'history' ? 'lg' : 'md'">
        <form v-if="tray === 'role'" class="earnings-dialog-form" aria-label="添加点卡角色" novalidate @submit.prevent="addRole">
          <TextField v-model="roleName" label="点卡角色名称" autofocus autocomplete="off" :disabled="locked" required />
          <div class="earnings-actions"><Button type="submit" variant="primary" :disabled="locked">保存角色</Button></div>
        </form>
        <form v-else-if="tray === 'price'" class="earnings-dialog-form" aria-label="设置点卡单价" novalidate @submit.prevent="setPrice">
          <TextField v-model="price" label="点卡单价（梦幻币 / 点）" autofocus autocomplete="off" inputmode="numeric" :disabled="locked" required />
          <div class="earnings-actions"><Button type="submit" variant="primary" :disabled="locked">保存点卡单价</Button></div>
        </form>
        <form v-else-if="tray === 'backfill'" class="earnings-dialog-form" aria-label="补记点卡记录" novalidate @submit.prevent="backfill">
          <div class="earnings-fields">
            <SelectField v-model="roleId" label="补记角色" autofocus :options="options" :disabled="locked" />
            <label class="zj-field earnings-date">
              <span class="zj-field-label">补记日期</span>
              <input v-model="date" class="zj-field-control" type="date" :max="today()" :disabled="locked" required />
            </label>
            <TextField v-model="minutes" label="在线分钟数" autocomplete="off" inputmode="numeric" :disabled="locked" required />
          </div>
          <div class="earnings-actions">
            <Button type="submit" variant="primary" :disabled="locked">保存补记{{ estimate === undefined ? '' : ` · 预计 ${numberFormat.format(estimate)} 币` }}</Button>
          </div>
        </form>
        <div v-else-if="tray === 'history'">
          <p class="earnings-feedback">这里记录预计点卡成本，不计为已支付支出。</p>
          <div class="earnings-fields earnings-form">
            <label class="zj-field earnings-date">
              <span class="zj-field-label">点卡月份</span>
              <input v-model="month" class="zj-field-control" type="month" :disabled="busy" />
            </label>
            <SelectField v-model="roleFilter" label="筛选点卡角色" :options="[{ value: '', label: '所有角色' }, ...options]" />
          </div>
          <p v-if="!isEarningsMonth(month)" class="earnings-feedback">请选择有效的点卡月份。</p>
          <p v-else-if="loadedMonth !== month && !loadError" class="earnings-feedback" role="status">正在读取所选月份…</p>
          <p v-else-if="!loadError && !history.length" class="earnings-feedback">未找到该月份和角色的点卡记录。</p>
          <ul v-else-if="history.length" class="earnings-list" aria-label="点卡记录">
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
</template>
