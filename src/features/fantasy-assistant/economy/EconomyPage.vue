<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'

import type { AccountEntry, Currency, EconomyStore, PricePoint, StockChange, StockItem } from '../../../contracts/economy'
import { Button, Dialog, PageHeading, SelectField, SurfacePanel, TextField } from '../../../ui'
import { isCalendarDay, isEarningsMonth, numberFormat, positiveInteger, today } from '../earnings-ledger'
import { accountTotals, estimateLegacyConsignment, formatMoney, parseMoney, yuanInput } from './money'

type Mode = 'accounts' | 'prices' | 'warehouse'
type Action = 'account' | 'price' | 'stock' | 'delete-price'
const props = defineProps<{ title: string; mode: Mode; store?: EconomyStore }>()
const emit = defineEmits<{ reference: [row: PricePoint] }>()
const month = ref(today().slice(0, 7))
const account = shallowRef<AccountEntry[]>([])
const prices = shallowRef<PricePoint[]>([])
const stock = shallowRef<StockItem[]>([])
const loading = ref(false)
const warning = ref('')
const info = ref('')
const formError = ref('')
const action = ref<Action>()
const saving = ref(false)
const pending = shallowRef<() => Promise<void>>()
const selectedPrice = shallowRef<PricePoint>()
const currencyFilter = ref('all')
const priceSeries = ref('')
const query = ref('')
const directions = [{ value: 'income', label: '收入／出售' }, { value: 'expense', label: '支出／买入' }]
const currencies = [{ value: 'coin', label: '梦幻币' }, { value: 'cny', label: '人民币' }] as const
const dialogTitles = { account: '新增账号流水', price: '新增物价记录', stock: '调整库存', 'delete-price': '删除物价记录' }
const form = ref(blankForm())
let sequence = 0
let requestId = ''
let itemId = ''

const open = computed({ get: () => Boolean(action.value), set: (value) => { if (!value) action.value = undefined } })
const locked = computed(() => saving.value || !!pending.value)
const feeSources = [{ value: 'coin', label: '游戏币寄售' }, { value: 'item', label: '物品／召唤兽寄售' }] as const
const estimatedFee = computed(() => {
  const gross = parseMoney(form.value.amount, 'cny')
  if (gross === undefined) return undefined
  const fee = estimateLegacyConsignment(gross, form.value.feeSource)
  return fee !== undefined && fee < gross ? fee : undefined
})
const feeEnabled = computed(() => form.value.currency === 'cny' && form.value.direction === 'income')
const exactFee = computed(() => parseMoney(form.value.fee, 'cny'))
const net = computed(() => {
  if (!feeEnabled.value) return undefined
  const gross = parseMoney(form.value.amount, 'cny')
  return gross !== undefined && exactFee.value !== undefined && gross > exactFee.value ? gross - exactFee.value : undefined
})
const totals = computed(() => accountTotals(account.value))
const inventoryOptions = computed(() => [
  { value: '-', label: '不联动库存' },
  ...(form.value.direction === 'expense' ? [{ value: '+', label: '新物品，买入入库' }] : []),
  ...stock.value.filter((row) => form.value.direction === 'expense' || row.quantity > 0).map((row) => ({
    value: row.id, label: `${row.name} · ${row.category}（余 ${row.quantity}）`,
  })),
])
const currentStock = computed(() => stock.value.find(({ id }) => id === form.value.stockId))
const accountEntries = computed(() => account.value.filter((row) => (currencyFilter.value === 'all' || row.currency === currencyFilter.value) && searchable(row)))
const pricePoints = computed(() => prices.value.filter((row) => (currencyFilter.value === 'all' || row.currency === currencyFilter.value) && searchable(row)))
const seriesOptions = computed(() => [...new Map(pricePoints.value.map((row) => [seriesKey(row), { value: seriesKey(row), label: `${row.name} · ${row.category} · ${row.server} · ${row.currency === 'coin' ? '梦幻币' : '人民币'}` }])).values()])
const histories = computed(() => priceSeries.value ? pricePoints.value.filter((row) => seriesKey(row) === priceSeries.value) : pricePoints.value)
const plotted = computed(() => {
  if (!priceSeries.value || histories.value.length < 2) return ''
  const rows = histories.value.slice(0, 45).reverse()
  const min = Math.min(...rows.map(({ amount }) => amount))
  const span = Math.max(1, Math.max(...rows.map(({ amount }) => amount)) - min)
  const days = rows.map(({ day }) => Date.parse(`${day}T00:00Z`))
  const within = days.at(-1)! - days[0]
  return rows.map((row, index) => `${(within ? (days[index] - days[0]) / within : index / (rows.length - 1)) * 292 + 4},${96 - (row.amount - min) / span * 88}`).join(' ')
})

function blankForm() {
  return { day: today(), name: '', category: '', server: '', currency: 'coin' as Currency, direction: 'income' as AccountEntry['direction'],
    amount: '', fee: '0', feeSource: 'coin' as 'coin' | 'item', channel: '', note: '', stockId: '-', quantity: '1', delta: '' }
}

function seriesKey(row: PricePoint) { return JSON.stringify([row.name, row.category, row.server, row.currency]) }
function searchable(row: { name: string; category: string; server?: string }) {
  return `${row.name} ${row.category} ${row.server ?? ''}`.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())
}

async function load() {
  if (!props.store) return
  const request = ++sequence
  const value = month.value
  warning.value = ''
  if (props.mode === 'accounts' && !isEarningsMonth(value)) { loading.value = false; account.value = []; warning.value = '请选择有效月份。'; return }
  loading.value = true
  try {
    if (props.mode === 'accounts') {
      const [entries, items] = await Promise.all([props.store.listAccount(value), props.store.listStock()])
      if (sequence === request) { account.value = entries; stock.value = items }
    } else if (props.mode === 'prices') {
      const values = await props.store.listPrices()
      if (sequence === request) prices.value = values
    } else {
      const items = await props.store.listStock()
      if (sequence === request) stock.value = items
    }
  } catch {
    if (sequence === request) warning.value = '无法读取本机记录，请重试。'
  } finally {
    if (sequence === request) loading.value = false
  }
}

function start(kind: Action, item?: StockItem, trade?: AccountEntry['direction'], reference?: PricePoint) {
  form.value = blankForm()
  requestId = crypto.randomUUID()
  itemId = item?.id ?? crypto.randomUUID()
  if (item) {
    form.value.name = item.name
    form.value.category = item.category
    form.value.stockId = item.id
  }
  if (trade) form.value.direction = trade
  if (reference) {
    form.value.name = reference.name
    form.value.category = reference.category
    form.value.server = reference.server
    form.value.currency = reference.currency
  }
  selectedPrice.value = reference
  info.value = ''
  formError.value = ''
  pending.value = undefined
  action.value = kind
}

function bad(message: string) { formError.value = message }

function submit() {
  const store = props.store
  if (!store || saving.value) return
  if (pending.value) { void write(); return }
  const draft = form.value
  const name = currentStock.value?.name ?? draft.name.trim()
  const category = currentStock.value?.category ?? draft.category.trim()
  if (action.value === 'delete-price' && selectedPrice.value) {
    const id = selectedPrice.value.id
    pending.value = () => store.removePrice(id)
  } else if (!name || !category) bad('请填写项目名称和分类。')
  else if (action.value === 'stock') {
    const delta = Number(draft.delta)
    if (!/^[+-]?\d{1,9}$/.test(draft.delta.trim()) || !delta) { bad('请输入非零整数库存变化量。'); return }
    const request: StockChange = { id: requestId, itemId, name, category, delta }
    pending.value = () => store.changeStock(request)
  } else {
    const amount = parseMoney(draft.amount, draft.currency)
    if (!amount || !isCalendarDay(draft.day)) { bad('请检查日期与金额：梦幻币为整数，人民币最多两位小数。'); return }
    const base = { id: requestId, day: draft.day, name, category, currency: draft.currency, amount, note: draft.note.trim() }
    if (action.value === 'price') {
      if (!draft.server.trim()) { bad('请填写所在服务器。'); return }
      const point = { ...base, server: draft.server.trim() }
      pending.value = () => store.recordPrice(point)
    } else if (action.value === 'account') {
      const linked = draft.stockId !== '-'
      const quantity = positiveInteger(draft.quantity)
      const fee = feeEnabled.value ? exactFee.value : 0
      if (fee === undefined || fee >= amount) { bad('手续费必须小于实收前金额，且最多两位小数。'); return }
      if (linked && (!quantity || (draft.stockId === '+' ? draft.direction !== 'expense' : !currentStock.value))) {
        bad('请选择库存物品及有效数量。'); return
      }
      const entry: AccountEntry = { ...base, direction: draft.direction, fee, channel: draft.channel.trim(),
        ...(linked && quantity ? { stock: { id: draft.stockId === '+' ? itemId : draft.stockId, quantity } } : {}) }
      pending.value = () => store.recordAccount(entry)
    }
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
    if (props.mode === 'accounts' && action.value === 'account' && month.value !== form.value.day.slice(0, 7)) month.value = form.value.day.slice(0, 7)
    else void load()
    info.value = '本机记录已更新。'
    pending.value = undefined
    action.value = undefined
  } catch (error) {
    if (error === 'invalid-input' || error === 'insufficient-stock' || error === 'conflict') {
      pending.value = undefined
      formError.value = error === 'insufficient-stock' ? '库存不足，流水和库存都没有改变。'
        : error === 'conflict' ? '和已有记录冲突，请关闭弹窗并刷新后重试。' : '输入超出允许范围，请检查后重试。'
    } else formError.value = '保存结果未确认，可原样重试；或退出后重新读取。'
  } finally {
    saving.value = false
  }
}

function abandon() {
  pending.value = undefined
  action.value = undefined
  void load()
}

watch(month, load, { immediate: true })
watch(seriesOptions, (options) => { if (!options.some(({ value }) => value === priceSeries.value)) priceSeries.value = '' })
</script>

<template>
  <div class="workbench-view economy-page">
    <PageHeading :title="title" :description="mode === 'accounts' ? '人民币与梦幻币分开记，库存交易与流水一并保存。' : mode === 'prices' ? '按服务器、分类和币种记录物价。保存的行情不会更改账本。' : '维护本机库存，直接登记买进、卖出或非交易出入库。'" />
    <SurfacePanel v-if="!store" as="section" variant="quiet" class="economy-panel">请在 Aye 桌面应用中管理{{ title }}。</SurfacePanel>
    <template v-else>
      <div class="economy-controls">
        <label v-if="mode === 'accounts'" class="zj-field">
          <span class="zj-field-label">账目月份</span>
          <input v-model="month" class="zj-field-control" type="month" />
        </label>
        <SelectField v-if="mode !== 'warehouse'" v-model="currencyFilter" label="查看币种" :options="[{ value: 'all', label: '分别显示全部币种' }, ...currencies]" />
        <TextField v-model="query" label="筛选名称或分类" />
        <Button :loading="loading" @click="load">重新读取</Button>
        <Button variant="primary" :disabled="loading || !!warning" @click="start(mode === 'accounts' ? 'account' : mode === 'prices' ? 'price' : 'stock')">{{ mode === 'accounts' ? '记一笔' : mode === 'prices' ? '记录行情' : '新物品入库' }}</Button>
      </div>
      <p v-if="info" role="status">{{ info }}</p>
      <p v-if="warning" role="alert">{{ warning }}</p>
      <p v-else-if="loading" role="status">正在读取本机记录…</p>
      <template v-else>
        <template v-if="mode === 'accounts'">
          <section class="economy-cards" aria-label="本月分币种汇总">
            <SurfacePanel v-for="currency in currencies" :key="currency.value" as="section" variant="quiet" class="economy-panel">
              <h2>{{ currency.label }}</h2>
              <p>收入 {{ formatMoney(totals[currency.value].income, currency.value) }} · 支出 {{ formatMoney(totals[currency.value].expense, currency.value) }}</p>
              <p>净额 {{ formatMoney(totals[currency.value].income - totals[currency.value].expense, currency.value) }}</p>
            </SurfacePanel>
          </section>
          <SurfacePanel variant="quiet" as="section" class="economy-panel" aria-label="账号流水">
            <p v-if="!accountEntries.length">没有符合条件的账号流水。</p>
            <ul v-else class="economy-list">
              <li v-for="row in accountEntries" :key="row.id">
                <div><p>{{ row.name }} · {{ row.category }}</p><small>{{ [row.day, row.channel, row.stock ? `${row.stock.quantity} 件` : '', row.note].filter(Boolean).join(' · ') }}</small></div>
                <div><p>{{ row.direction === 'income' ? '+' : '−' }}{{ formatMoney(row.amount - row.fee, row.currency) }}</p><small v-if="row.fee">原金额 {{ formatMoney(row.amount, row.currency) }} · 手续费 {{ formatMoney(row.fee, row.currency) }}</small></div>
              </li>
            </ul>
          </SurfacePanel>
        </template>
        <SurfacePanel v-else-if="mode === 'prices'" variant="quiet" as="section" class="economy-panel" aria-label="行情记录">
          <SelectField v-model="priceSeries" label="查看单项走势" :options="[{ value: '', label: '全部记录' }, ...seriesOptions]" />
          <div v-if="plotted" class="economy-chart">
            <svg viewBox="0 0 300 105" aria-hidden="true"><path d="M4 96 H296" stroke="currentColor" opacity=".3" /><polyline :points="plotted" fill="none" stroke="currentColor" stroke-width="2" /></svg>
            <small>最多展示最近 45 笔；明细保留日期、币种和原始价格。</small>
          </div>
          <p v-if="!histories.length">没有符合条件的行情记录。</p>
          <ul v-else class="economy-list">
            <li v-for="row in histories" :key="row.id">
              <div><p>{{ row.name }} · {{ formatMoney(row.amount, row.currency) }}</p><small>{{ [row.day, row.category, row.server, row.note].filter(Boolean).join(' · ') }}</small></div>
              <div class="economy-actions">
                <Button v-if="row.currency === 'coin' && [...row.name].length <= 60" size="sm" @click="emit('reference', row)">带入物品速记</Button>
                <Button size="sm" @click="start('price', undefined, undefined, row)">同项目记价</Button>
                <Button size="sm" @click="start('delete-price', undefined, undefined, row)">删除行情</Button>
              </div>
            </li>
          </ul>
        </SurfacePanel>
        <SurfacePanel v-else variant="quiet" as="section" class="economy-panel" aria-label="仓库库存">
          <p v-if="!stock.some(searchable)">没有符合条件的库存物品。</p>
          <ul v-else class="economy-list">
            <li v-for="row in stock.filter(searchable)" :key="row.id">
              <div><p>{{ row.name }} · {{ row.category }}</p><small>库存 {{ numberFormat.format(row.quantity) }} 件</small></div>
              <div class="economy-actions">
                <Button size="sm" @click="start('account', row, 'expense')">登记买入</Button>
                <Button size="sm" :disabled="!row.quantity" @click="start('account', row, 'income')">登记卖出</Button>
                <Button size="sm" @click="start('stock', row)">调整库存</Button>
              </div>
            </li>
          </ul>
        </SurfacePanel>
      </template>

      <Dialog v-model:open="open" :title="action ? dialogTitles[action] : '本机经营记录'" :dismissible="!locked" size="lg">
        <form v-if="open" class="economy-panel economy-form" @submit.prevent="submit">
          <p v-if="action === 'delete-price'">删除「{{ selectedPrice?.name }}」的这一条行情，不会改变任何账目或库存。</p>
          <fieldset v-else class="economy-fields" :disabled="locked">
            <template v-if="action === 'account'">
              <SelectField v-model="form.direction" label="收支方向" :options="directions" @update:model-value="form.stockId = '-'" />
              <SelectField v-model="form.stockId" label="库存联动" :options="inventoryOptions" />
            </template>
            <TextField v-model="form.name" label="项目名称" maxlength="80" :disabled="!!currentStock" required :autofocus="!currentStock" />
            <TextField v-model="form.category" label="分类" maxlength="40" :disabled="!!currentStock" required />
            <TextField v-if="action === 'stock'" v-model="form.delta" label="库存增减（出库填负数）" inputmode="numeric" required />
            <template v-else>
              <label class="zj-field"><span class="zj-field-label">记录日期</span><input v-model="form.day" class="zj-field-control" type="date" required /></label>
              <SelectField v-model="form.currency" label="币种" :options="currencies" />
              <TextField v-model="form.amount" :label="action === 'price' ? '单价' : '总金额（手续费前）'" :inputmode="form.currency === 'cny' ? 'decimal' : 'numeric'" required />
              <TextField v-if="action === 'price'" v-model="form.server" label="服务器" maxlength="60" required />
              <TextField v-if="action === 'account' && form.stockId !== '-'" v-model="form.quantity" label="交易数量" inputmode="numeric" required />
              <TextField v-if="action === 'account'" v-model="form.channel" label="渠道（可填藏宝阁）" maxlength="60" />
              <TextField v-if="action === 'account' && feeEnabled" v-model="form.fee" label="实际手续费（人民币）" inputmode="decimal" required />
              <details v-if="action === 'account' && feeEnabled && form.channel.trim() === '藏宝阁'"
                class="economy-fee-reference">
                <summary>用旧规则试算手续费</summary>
                <div class="economy-panel economy-form">
                  <p>仅按 2026-11-16 旧版规则快照估算，不是在线报价。请以实际结算为准。</p>
                  <SelectField v-model="form.feeSource" label="寄售类型" :options="feeSources" />
                  <Button v-if="estimatedFee !== undefined" @click="form.fee = yuanInput(estimatedFee)">将 {{ formatMoney(estimatedFee, 'cny') }} 填入手续费</Button>
                  <p v-else>请先输入可计算的成交金额。</p>
                </div>
              </details>
              <p v-if="net !== undefined && action === 'account'">净到手：{{ formatMoney(net, 'cny') }}。手续费请按实际结算单填写。</p>
              <TextField v-model="form.note" label="备注" maxlength="500" />
            </template>
          </fieldset>
          <p v-if="formError" role="alert">{{ formError }}</p>
          <div class="economy-actions">
            <Button v-if="action === 'delete-price' && !pending" autofocus @click="open = false">取消</Button>
            <Button variant="primary" type="submit" :loading="saving">{{ pending ? '原样重试' : action === 'delete-price' ? '确认删除' : '保存记录' }}</Button>
            <Button v-if="pending" :disabled="saving" @click="abandon">退出并重新读取</Button>
          </div>
        </form>
      </Dialog>
    </template>
  </div>
</template>

<style scoped>
.economy-page, .economy-panel, .economy-fields { display: grid; gap: 12px; }
.economy-panel { padding: 16px; overflow-wrap: anywhere; }
.economy-form { padding: 0; }
.economy-panel :is(h2, p) { margin: 0; }
.economy-panel h2 { font-size: 17px; font-weight: 400; }
.economy-controls, .economy-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
.economy-cards, .economy-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap: 10px; }
.economy-fields { border: 0; padding: 0; margin: 0; min-inline-size: 0; }
.economy-fee-reference { grid-column: 1 / -1; }
.economy-fee-reference .economy-panel { margin-block-start: 8px; }
.economy-fields p { align-self: end; }
.economy-list { display: grid; gap: 8px; list-style: none; padding: 0; margin: 0; }
.economy-list li { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px 16px; padding-block: 8px; border-block-end: 1px solid var(--zj-border); }
.economy-chart { display: grid; gap: 5px; max-inline-size: 430px; }
</style>
