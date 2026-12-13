<script setup lang="ts">
import { ArchiveIcon, ArrowDownLeftIcon, ArrowUpRightIcon, HistoryIcon, PlusIcon } from '../../../ui/icons'
import { computed, ref, shallowRef, watch } from 'vue'

import type { AccountEntry, Currency, EconomyStore, PricePoint, StockChange, StockItem } from '../../../contracts/economy'
import { Button, DateTimeField, Dialog, PageHeading, SelectField, SurfacePanel, TextField } from '../../../ui'
import { isCalendarDay, isEarningsMonth, positiveInteger, today } from '../earnings/earnings-ledger'
import WarehouseInventory from './WarehouseInventory.vue'
import LiquidPriceCard from './LiquidPriceCard.vue'
import { accountTotals, estimateLegacyConsignment, formatMoney, parseMoney, yuanInput } from './money'

type Mode = 'accounts' | 'prices' | 'warehouse'
type Action = 'account' | 'price' | 'stock' | 'correct-price' | 'delete-price'
const props = defineProps<{ title: string; mode: Mode; store?: EconomyStore; embedded?: boolean }>()
const emit = defineEmits<{ reference: [row: PricePoint]; busy: [locked: boolean] }>()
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
const editingQuote = computed(() => action.value === 'price' || action.value === 'correct-price')
const fixedQuote = computed(() => editingQuote.value && !!selectedPrice.value)
const currencyFilter = ref('all')
const accountHistory = ref(false)
const historyMonth = ref(month.value)
const historyRows = shallowRef<AccountEntry[]>([])
const historyLoading = ref(false)
const historyWarning = ref('')
let historySequence = 0
const warehouseOpen = ref(false)
const priceHistory = ref(false)
const priceSeries = ref('')
const category = ref('')
const server = ref('')
const query = ref('')
const directions = [{ value: 'income', label: '收入／出售' }, { value: 'expense', label: '支出／买入' }] as const
const currencies = [{ value: 'coin', label: '梦幻币' }, { value: 'cny', label: '人民币' }] as const
const shortcuts = [
  ['买入装备', '装备交易', 'expense', 'cny', '藏宝阁'],
  ['卖出装备', '装备交易', 'income', 'cny', '藏宝阁'],
  ['买入召唤兽', '召唤兽交易', 'expense', 'cny', '藏宝阁'],
  ['卖出召唤兽', '召唤兽交易', 'income', 'cny', '藏宝阁'],
  ['点卡充值', '点卡充值', 'expense', 'cny', '官方充值'],
  ['点卡购买', '点卡购买', 'expense', 'coin', '游戏内'],
  ['买入游戏币', '游戏币买入', 'expense', 'cny', '藏宝阁'],
  ['卖出游戏币', '游戏币卖出', 'income', 'cny', '藏宝阁'],
  ['养成投入', '养成投入', 'expense', 'coin', '游戏内'],
  ['游戏产出', '游戏产出', 'income', 'coin', '游戏内'],
  ['其他收支', '其他收支', 'expense', 'cny', ''],
] as const
const dialogTitles = { account: '新增收支流水', price: '新增物价记录', stock: '调整库存', 'correct-price': '更正物价记录', 'delete-price': '删除物价记录' }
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
const accountEntries = computed(() => historyRows.value.filter((row) => (currencyFilter.value === 'all' || row.currency === currencyFilter.value) && searchable(row)))
const flows = computed(() => directions.map(({ value, label }) => {
  const grouped = new Map<string, AccountEntry[]>()
  for (const row of account.value) {
    if (row.direction !== value) continue
    const key = row.channel || '未填写渠道'
    const rows = grouped.get(key) ?? []
    rows.push(row)
    grouped.set(key, rows)
  }
  return { label, groups: [...grouped].map(([name, rows]) => ({ name, totals: accountTotals(rows), direction: value })) }
}))
const categoryOptions = computed(() => filterOptions(prices.value.map((row) => row.category), '全部分类'))
const serverOptions = computed(() => filterOptions(prices.value.map((row) => row.server), '全部服务器'))
const priceGroups = computed(() => {
  const groups = new Map<string, PricePoint[]>()
  for (const row of prices.value) {
    const key = seriesKey(row)
    const history = groups.get(key) ?? []
    history.push(row)
    groups.set(key, history)
  }
  return groups
})
const priceCards = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  return [...priceGroups.value].flatMap(([key, history]) => {
    const point = history[0]
    if ((currencyFilter.value !== 'all' && point.currency !== currencyFilter.value)
      || (category.value && category.value !== point.category) || (server.value && server.value !== point.server)) return []
    return searchable(point) || history.some(({ note }) => note.toLocaleLowerCase().includes(term)) ? [{ key, point, history }] : []
  })
})
const histories = computed(() => priceGroups.value.get(priceSeries.value) ?? [])
const hasPriceFilters = computed(() => !!(query.value || category.value || server.value || currencyFilter.value !== 'all'))

function resetPriceFilters() {
  query.value = ''
  category.value = ''
  server.value = ''
  currencyFilter.value = 'all'
}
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
function filterOptions(values: string[], label: string) {
  return [{ value: '', label }, ...[...new Set(values)].sort((a, b) => a.localeCompare(b, 'zh-CN')).map((value) => ({ value, label: value }))]
}

function startShortcut([, category, direction, currency, channel]: typeof shortcuts[number]) {
  start('account', undefined, direction)
  Object.assign(form.value, { category, currency, channel })
}

function showPriceHistory(row: PricePoint) {
  priceSeries.value = seriesKey(row)
  priceHistory.value = true
}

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

async function loadAccountHistory() {
  const request = ++historySequence
  historyRows.value = []
  historyLoading.value = false
  historyWarning.value = ''
  if (!props.store || !accountHistory.value) return
  const value = historyMonth.value
  if (!isEarningsMonth(value)) {
    historyWarning.value = '请选择有效月份。'
    return
  }
  historyLoading.value = true
  try {
    const entries = await props.store.listAccount(value)
    if (request === historySequence) historyRows.value = entries
  } catch {
    if (request === historySequence) historyWarning.value = '无法读取收支历史，请重试。'
  } finally {
    if (request === historySequence) historyLoading.value = false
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
    if (kind === 'correct-price') {
      requestId = reference.id
      form.value.day = reference.day
      form.value.amount = reference.currency === 'coin' ? String(reference.amount) : yuanInput(reference.amount)
      form.value.note = reference.note
    }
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
    if (editingQuote.value) {
      if (!draft.server.trim()) { bad('请填写所在服务器。'); return }
      const point = { ...base, server: draft.server.trim() }
      const original = action.value === 'correct-price' ? selectedPrice.value : undefined
      pending.value = original ? () => store.correctPrice(original, point) : () => store.recordPrice(point)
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
watch([accountHistory, historyMonth], loadAccountHistory)
watch(locked, (value) => { if (props.embedded) emit('busy', value) })
</script>

<template>
  <div class="economy-page">
    <PageHeading v-if="!embedded" :title="title">
      <template v-if="store" #actions>
        <Button v-if="mode === 'accounts'" aria-haspopup="dialog" @click="accountHistory = true"><template #icon><HistoryIcon class="zj-icon" /></template>历史</Button>
        <Button v-if="mode === 'accounts'" aria-haspopup="dialog" @click="warehouseOpen = true"><template #icon><ArchiveIcon class="zj-icon" /></template>仓库</Button>
        <Button variant="primary" :disabled="loading || !!warning" aria-haspopup="dialog"
          @click="start(mode === 'accounts' ? 'account' : mode === 'prices' ? 'price' : 'stock')">
          <template #icon><PlusIcon class="zj-icon" /></template>{{ mode === 'accounts' ? '记一笔' : mode === 'prices' ? '记录行情' : '新物品入库' }}
        </Button>
      </template>
    </PageHeading>
    <SurfacePanel v-if="!store" as="section" variant="quiet" class="economy-panel">请在 Aye 桌面应用中管理{{ title }}。</SurfacePanel>
    <template v-else>
      <div v-if="embedded" class="economy-controls">
        <Button variant="primary" :disabled="loading || !!warning" @click="start('stock')">新物品入库</Button>
      </div>
      <div v-if="mode === 'prices'" class="economy-controls">
        <TextField v-model="query" label="搜索物品" placeholder="搜索物品、分类或备注" inputmode="search" />
        <SelectField v-model="category" label="分类" :options="categoryOptions" />
        <SelectField v-model="server" label="服务器" :options="serverOptions" />
        <SelectField v-model="currencyFilter" label="查看币种" :options="[{ value: 'all', label: '全部币种' }, ...currencies]" />
        <Button v-if="hasPriceFilters" size="sm" @click="resetPriceFilters">重置筛选</Button>
        <Button :loading="loading" @click="load">重新读取</Button>
      </div>
      <p v-if="info" role="status">{{ info }}</p>
      <p v-if="warning" role="alert">{{ warning }} <Button size="sm" @click="load">重试</Button></p>
      <p v-else-if="loading && (mode !== 'prices' || !prices.length)" role="status">正在读取本机记录…</p>
      <template v-else>
        <template v-if="mode === 'accounts'">
          <section class="economy-cards" aria-label="本月分币种汇总">
            <SurfacePanel v-for="currency in currencies" :key="currency.value" as="section" variant="quiet" class="economy-panel">
              <header class="economy-card-head"><h2>{{ currency.label }}收支</h2><small>{{ month }}</small></header>
              <dl class="economy-stats">
                <div><dt>收入</dt><dd>{{ formatMoney(totals[currency.value].income, currency.value) }}</dd></div>
                <div><dt>支出</dt><dd>{{ formatMoney(totals[currency.value].expense, currency.value) }}</dd></div>
                <div><dt>净额</dt><dd>{{ formatMoney(totals[currency.value].income - totals[currency.value].expense, currency.value) }}</dd></div>
              </dl>
            </SurfacePanel>
          </section>
          <SurfacePanel as="section" variant="quiet" class="economy-panel" aria-labelledby="account-shortcuts">
            <h2 id="account-shortcuts">快捷记账</h2>
            <div class="economy-shortcuts">
              <button v-for="preset in shortcuts" :key="preset[0]" type="button" aria-haspopup="dialog" @click="startShortcut(preset)">
                <component :is="preset[2] === 'income' ? ArrowDownLeftIcon : ArrowUpRightIcon" width="18" height="18" aria-hidden="true" />
                <span>{{ preset[0] }}</span><small>{{ [preset[4], currencies.find(({ value }) => value === preset[3])?.label].filter(Boolean).join(' · ') }}</small>
              </button>
            </div>
          </SurfacePanel>
          <div class="economy-account-detail">
            <SurfacePanel as="section" variant="quiet" class="economy-panel" aria-labelledby="account-flows">
              <h2 id="account-flows">收支渠道</h2>
              <div class="economy-cards">
                <div v-for="flow in flows" :key="flow.label">
                  <h3>{{ flow.label }}</h3>
                  <p v-if="!flow.groups.length">暂无记录</p>
                  <ul v-else class="economy-list">
                    <li v-for="group in flow.groups" :key="group.name">
                      <span>{{ group.name }}</span>
                      <span>{{ currencies.filter(({ value }) => group.totals[value][group.direction] > 0n).map(({ value }) => formatMoney(group.totals[value][group.direction], value)).join(' · ') }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </SurfacePanel>
            <SurfacePanel variant="quiet" as="section" class="economy-panel" aria-label="收支流水">
              <header class="economy-card-head"><h2>最近记录</h2><Button size="sm" variant="ghost" @click="accountHistory = true">查看历史</Button></header>
              <p v-if="!account.length">所选月份没有收支流水。</p>
              <ul v-else class="economy-list">
                <li v-for="row in account.slice(0, 6)" :key="row.id">
                  <div><p>{{ row.name === row.category ? row.name : `${row.name} · ${row.category}` }}</p><small>{{ [row.day, row.channel].filter(Boolean).join(' · ') }}</small></div>
                  <p>{{ row.direction === 'income' ? '+' : '−' }}{{ formatMoney(row.amount - row.fee, row.currency) }}</p>
                </li>
              </ul>
            </SurfacePanel>
          </div>
        </template>
        <section v-else-if="mode === 'prices'" aria-label="行情记录">
          <p v-if="!priceCards.length">没有符合条件的行情记录。</p>
          <div v-else class="economy-prices">
            <LiquidPriceCard v-for="{ key, point, history } in priceCards" :key="key" :point="point" :history="history"
              @history="showPriceHistory(point)" @record="start('price', undefined, undefined, point)" @reference="emit('reference', point)" />
          </div>
        </section>
        <WarehouseInventory v-else :items="stock" @trade="(row, direction) => start('account', row, direction)" @adjust="(row) => start('stock', row)" />
      </template>

      <Dialog v-if="mode === 'accounts'" v-model:open="warehouseOpen" title="仓库" :dismissible="!locked" size="lg">
        <div v-if="warehouseOpen" class="economy-panel economy-form">
          <div class="economy-actions"><Button variant="primary" :disabled="loading || !!warning" @click="start('stock')">新物品入库</Button></div>
          <p v-if="warning" role="alert">{{ warning }} <Button size="sm" @click="load">重试</Button></p>
          <WarehouseInventory :items="stock" @trade="(row, direction) => start('account', row, direction)" @adjust="(row) => start('stock', row)" />
        </div>
      </Dialog>
      <Dialog v-if="mode === 'accounts'" v-model:open="accountHistory" title="收支历史" size="lg">
        <div class="economy-controls">
          <DateTimeField label="账目月份" v-model="historyMonth" type="month" autofocus />
          <SelectField v-model="currencyFilter" label="查看币种" :options="[{ value: 'all', label: '全部币种' }, ...currencies]" />
          <TextField v-model="query" label="搜索物品" placeholder="搜索物品、分类或备注" inputmode="search" />
        </div>
        <p v-if="historyWarning" role="alert">{{ historyWarning }} <Button v-if="isEarningsMonth(historyMonth)" size="sm" @click="loadAccountHistory">重试</Button></p>
        <p v-else-if="historyLoading" role="status">正在读取收支历史…</p>
        <p v-else-if="!accountEntries.length">没有符合条件的收支流水。</p>
        <ul v-else class="economy-list" aria-label="收支历史记录">
          <li v-for="row in accountEntries" :key="row.id">
            <div><p>{{ row.name === row.category ? row.name : `${row.name} · ${row.category}` }}</p><small>{{ [row.day, row.channel, row.stock ? `${row.stock.quantity} 件` : '', row.note].filter(Boolean).join(' · ') }}</small></div>
            <div><p>{{ row.direction === 'income' ? '+' : '−' }}{{ formatMoney(row.amount - row.fee, row.currency) }}</p><small v-if="row.fee">原金额 {{ formatMoney(row.amount, row.currency) }} · 手续费 {{ formatMoney(row.fee, row.currency) }}</small></div>
          </li>
        </ul>
      </Dialog>
      <Dialog v-if="mode === 'prices'" v-model:open="priceHistory" :title="histories.length ? `${histories[0].name} · 物价历史` : '物价历史'" size="lg">
        <p v-if="histories.length">{{ histories[0].server }} · {{ histories[0].category }} · {{ histories[0].currency === 'coin' ? '梦幻币' : '人民币' }}</p>
        <div v-if="plotted" class="economy-chart">
          <svg viewBox="0 0 300 105" aria-hidden="true"><path d="M4 96 H296" stroke="currentColor" opacity=".3" /><polyline :points="plotted" fill="none" stroke="currentColor" stroke-width="2" /></svg>
          <small>最近 {{ Math.min(45, histories.length) }} 笔走势</small>
        </div>
        <p v-if="!histories.length">该物品没有历史价格。</p>
        <ul v-else class="economy-list" aria-label="单项物价记录">
          <li v-for="row in histories" :key="row.id">
            <div><p>{{ formatMoney(row.amount, row.currency) }}</p><small>{{ [row.day, row.note].filter(Boolean).join(' · ') }}</small></div>
            <div class="economy-actions">
              <Button size="sm" variant="ghost" @click="start('correct-price', undefined, undefined, row)">更正行情</Button>
              <Button size="sm" variant="ghost" @click="start('delete-price', undefined, undefined, row)">删除行情</Button>
            </div>
          </li>
        </ul>
      </Dialog>

      <Dialog v-model:open="open" :title="action ? dialogTitles[action] : '本机经营记录'" :dismissible="!locked" size="lg">
        <form v-if="open" class="economy-panel economy-form" @submit.prevent="submit">
          <p v-if="action === 'delete-price'">删除「{{ selectedPrice?.name }}」的这一条行情，不会改变任何账目或库存。</p>
          <fieldset v-else class="economy-fields" :disabled="locked">
            <template v-if="action === 'account'">
              <SelectField v-model="form.direction" label="收支方向" :options="directions" @update:model-value="form.stockId = '-'" />
              <SelectField v-model="form.stockId" label="库存联动" :options="inventoryOptions" />
            </template>
            <TextField v-model="form.name" label="项目名称" maxlength="80" :disabled="!!currentStock || fixedQuote" required :autofocus="!currentStock && !fixedQuote" />
            <TextField v-model="form.category" label="分类" maxlength="40" :disabled="!!currentStock || fixedQuote" required />
            <TextField v-if="action === 'stock'" v-model="form.delta" label="库存增减（出库填负数）" inputmode="numeric" required />
            <template v-else>
              <div v-if="editingQuote" class="economy-quote-fields">
                <TextField v-model="form.amount" label="单价" presentation="large" :autofocus="fixedQuote"
                  :inputmode="form.currency === 'cny' ? 'decimal' : 'numeric'" required />
                <DateTimeField v-model="form.day" label="记录日期" type="date" presentation="large" required />
              </div>
              <DateTimeField v-else v-model="form.day" label="记录日期" type="date" required />
              <SelectField v-model="form.currency" label="币种" :options="currencies" :disabled="fixedQuote" />
              <TextField v-if="!editingQuote" v-model="form.amount" label="总金额（手续费前）"
                :inputmode="form.currency === 'cny' ? 'decimal' : 'numeric'" required />
              <TextField v-if="editingQuote" v-model="form.server" label="服务器" :disabled="fixedQuote" maxlength="60" required />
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
.economy-panel h3 { margin: 0 0 5px; font-size: 14px; }
.economy-panel h2 { font-size: 17px; font-weight: 400; }
.economy-controls, .economy-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
.economy-cards, .economy-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap: 10px; }
.economy-fields { border: 0; padding: 0; margin: 0; min-inline-size: 0; }
.economy-quote-fields { display: grid; grid-column: 1 / -1; gap: 10px; }
.economy-fee-reference { grid-column: 1 / -1; }
.economy-fee-reference .economy-panel { margin-block-start: 8px; }
.economy-fields p { align-self: end; }
.economy-list { display: grid; gap: 8px; list-style: none; padding: 0; margin: 0; }
.economy-list li { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px 16px; padding-block: 8px; border-block-end: 1px solid var(--zj-border); }
.economy-page { container: economy / inline-size; }
.economy-stats { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 0; }
.economy-stats div { flex: 1 1 60px; }
.economy-stats dt { font-size: 12px; color: var(--zj-muted); }
.economy-stats dd { margin: 4px 0 0; font-size: 17px; font-variant-numeric: tabular-nums; }
.economy-shortcuts, .economy-prices { display: grid; gap: 10px; }
.economy-shortcuts { grid-template-columns: repeat(auto-fill, minmax(min(100%, 108px), 1fr)); }
.economy-prices { grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); }
.economy-shortcuts button { display: grid; justify-items: start; gap: 5px; padding: 10px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); background: transparent; color: inherit; cursor: pointer; text-align: start; }
.economy-shortcuts button:hover { background: #ffffff25; }
.economy-shortcuts small { color: var(--zj-muted); }
.economy-card-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; }
.economy-account-detail { display: grid; gap: 12px; align-items: start; }
@container economy (min-width: 670px) {
  .economy-account-detail { grid-template-columns: minmax(0, 5fr) minmax(0, 4fr); }
}
.economy-chart { display: grid; gap: 5px; max-inline-size: 430px; }
</style>
