<script setup lang="ts">
import { CoinsIcon, PackagePlusIcon, MinusIcon, PlusIcon } from '../../../ui/icons'
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { EconomyStore, PricePoint } from '../../../contracts/economy'
import type { EarningsEntry, EarningsStore, PointCardRole, QuickItem } from '../../../contracts/earnings'
import { Button, Dialog, IconButton, SearchField, SegmentedControl, SelectField, SurfacePanel, TextField, vTooltip } from '../../../ui'
import { coinText, ledgerCoins } from './ledger-report'
import { createEarningsEntry, ledgerErrorMessage, MAX_SPLIT_ROLES, positiveInteger, today, validName } from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'
import { t } from '../../../localization'
import MarketIcon from '../economy/MarketIcon.vue'
import { marketGroups, readMarketView } from '../economy/market'
import type { QuickDraft as Draft, QuickWrite } from './ledger-writes'
import { fixedCatalog, variableCatalog } from '../quick-catalog'
import type { QuickCatalogItem } from '../quick-catalog'

const props = defineProps<{ store: EarningsStore; economy?: EconomyStore; roles: readonly PointCardRole[]; dayCount: number; reference?: PricePoint }>()
const emit = defineEmits<{ recorded: [entry: EarningsEntry]; verify: []; today: []; clearReference: [] }>()
const items = shallowRef<readonly QuickItem[]>()
const loadError = ref('')
const writes = useLedgerWrites(props.store)
const { busy, pending, error } = writes.quick
if (!pending.value) error.value = ''
const status = ref('')
const loading = ref(false)
let itemsLoadSequence = 0
const roleId = ref('')
const splitMode = ref(false)
const splitIds = ref<string[]>([])
const selectedRoles = computed(() => props.roles.filter(({ id }) => splitMode.value ? splitIds.value.includes(id) : roleId.value === id))
// 弹窗只编辑本笔快照，取消、存草稿和恢复都不改变下一笔的默认归属。
const draftRoleId = ref('')
const draftSplitIds = ref<string[]>()
const feedback = shallowRef<{ id: string; entryId: string; quantity: number }>()
let feedbackTimer: ReturnType<typeof setTimeout>
onUnmounted(() => clearTimeout(feedbackTimer))
const search = ref('')
const draft = shallowRef<Draft>()
const dialogOpen = ref(false)
const name = ref('')
const price = ref('')
const quantity = ref('1')
const locked = computed(() => writes.restoring.value || busy.value || Boolean(pending.value))
const savedPrices = computed(() => new Map(items.value?.map((item) => [item.name, item])))
const fixedNames = new Set(fixedCatalog.map((item) => item.name))
const customItems = computed<QuickCatalogItem[]>(() => items.value?.filter((item) => !fixedNames.has(item.name))
  .map((item) => ({ id: item.id, name: item.name })) ?? [])
const { draft: savedDraft } = writes
const tab = ref('common')
const commonIds = [8, 9, 10, 11, 12, 20, 18, 21, 104, 101, 24, 25, 22, 23, 26, 27, 29, 13,
  14, 7, 15, 19, 36, 33, 38, 100, 102, 103, 105, 106, 107, 108, 109, 110, 115]
const pool = [...fixedCatalog, ...variableCatalog]
const byId = new Map(pool.map(item => [item.id, item]))
const common = commonIds.flatMap(id => byId.get('catalog-' + id) ?? [])
const variable = new Set(variableCatalog.map(item => item.id))
const nextCount = ref('1')
const usePrice = ref('once')
const resumed = ref(false)
const manage = ref(false)
const roleOptions = computed(() => [{ value: '', label: t('fantasy.ledger.unknown') },
  ...props.roles.map(({ id, name }) => ({ value: id, label: name }))])
const server = ref(readMarketView().server)
const quotes = shallowRef<(PricePoint & { iconId?: string })[]>([])
const quoteError = ref(false)
const servers = computed(() => [...new Set(quotes.value.map(point => point.server))].map(value => ({ value, label: value || '—' })))
const prices = computed(() => quotes.value.filter(point => point.server === server.value))
const marketItems = computed(() => prices.value.map(point => ({
  id: 'quote-' + point.id, name: point.name, point, iconId: point.iconId, category: point.category,
})))
const tools = computed(() => (['common', 'fixed', 'variable', 'market'] as const)
  .map(value => ({ value, label: t(`fantasy.ledger.${value}`) })))
const shortNames: Record<string, string> = {
  高级魔兽要诀: '高级兽诀', 低级召唤兽内丹: '低级内丹', 高级召唤兽内丹: '高级内丹',
  超级金柳露: '超金柳露', 超级净瓶玉露: '超净瓶', 仙露小丸子: '仙露丸子',
  法宝任务书: '法宝书', 制造指南书: '制造书', 灵饰指南书: '灵饰书', 上古锻造图册: '上古图册',
}
function displayName(item: QuickCatalogItem) {
  return byId.has(item.id) ? shortNames[item.name] ?? item.name : item.name
}
const visible = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  const fixed = [...fixedCatalog, ...customItems.value]
  const items: readonly (QuickCatalogItem & { point?: PricePoint; category?: string; iconId?: string })[] = tab.value === 'market' ? marketItems.value
    : query ? [...fixed, ...variableCatalog] : tab.value === 'fixed' ? fixed : tab.value === 'variable' ? variableCatalog : common
  return items.filter(item => [item.name, displayName(item), item.category].some(text => text?.toLocaleLowerCase().includes(query)))
})
const quoteForDraft = computed(() => {
  if (draft.value?.reference) return draft.value.reference
  const matches = prices.value.filter(point => point.name === draft.value?.item?.name)
  return matches.length === 1 ? matches[0] : undefined
})
function chooseTab(value: string) {
  tab.value = value
  search.value = ''
}
async function readQuotes() {
  if (!props.economy) return
  quoteError.value = false
  try {
    const [history, icons] = await Promise.all([props.economy.listPrices(), props.economy.listMarketItems()])
    quotes.value = [...marketGroups(icons, history).values()].flatMap(group =>
      group.latest?.currency === 'coin' ? [{ ...group.latest, iconId: group.item.iconId }] : [])
    if (!servers.value.some(option => option.value === server.value)) server.value = servers.value[0]?.value ?? ''
  } catch { quoteError.value = true }
}
void readQuotes()

function adjustCount(delta: number) {
  nextCount.value = String(Math.min(9999, Math.max(1, (positiveInteger(nextCount.value) ?? 0) + delta)))
}

function allocationIds() {
  const split = draft.value ? draftSplitIds.value : splitMode.value ? splitIds.value : undefined
  const single = draft.value ? draftRoleId.value : roleId.value
  const ids = split ?? (single ? [single] : [])
  if (ids.some(id => !props.roles.some(role => role.id === id))) {
    error.value = t('fantasy.ledger.roleMissing')
    return
  }
  if (split && (ids.length < 2 || ids.length > MAX_SPLIT_ROLES)) {
    error.value = t('fantasy.ledger.splitError')
    return
  }
  return draft.value ? ids : selectedRoles.value.map(role => role.id)
}

function storeDraft() {
  if (!draft.value || locked.value) return
  const roles = allocationIds()
  if (!roles) return
  savedDraft.value = { draft: draft.value, name: name.value, price: price.value, quantity: quantity.value,
    update: usePrice.value === 'update', roles: [...roles] }
  dialogOpen.value = false
}

function resumeDraft() {
  const saved = savedDraft.value
  if (!saved || locked.value) return
  const missingRole = saved.roles.some(id => !props.roles.some(role => role.id === id))
  const preset = savedPrices.value.get(saved.name)
  const changed = saved.draft.preset?.unitCoins !== preset?.unitCoins || saved.draft.preset?.id !== preset?.id
  draft.value = { ...saved.draft, preset }
  resumed.value = true
  name.value = saved.name
  price.value = saved.price
  quantity.value = saved.quantity
  usePrice.value = saved.update && !changed ? 'update' : 'once'
  draftSplitIds.value = !missingRole && saved.roles.length > 1 ? [...saved.roles] : undefined
  draftRoleId.value = missingRole ? ':missing' : saved.roles[0] ?? ''
  error.value = missingRole ? t('fantasy.ledger.roleMissing') : changed && saved.update ? t('fantasy.ledger.priceConflict') : ''
  dialogOpen.value = true
}

const amount = computed(() => draft.value?.item?.id === 'catalog-99'
  ? positiveInteger(price.value) : multiply(positiveInteger(price.value), positiveInteger(quantity.value)))

function toggleSplit() {
  if (splitMode.value) roleId.value = selectedRoles.value[0]?.id ?? ''
  else splitIds.value = roleId.value ? [roleId.value] : []
  splitMode.value = !splitMode.value
  error.value = ''
}

function multiply(price?: number, quantity?: number) {
  const result = (price ?? 0) * (quantity ?? 0)
  return result > 0 && Number.isSafeInteger(result) ? result : undefined
}

async function loadItems() {
  const sequence = ++itemsLoadSequence
  loadError.value = ''
  loading.value = true
  try {
    const next = await props.store.listQuickItems()
    if (sequence === itemsLoadSequence) items.value = next
  } catch (cause) {
    if (sequence === itemsLoadSequence) loadError.value = ledgerErrorMessage(cause) || t('fantasy.ledger.readPriceError')
  } finally {
    if (sequence === itemsLoadSequence) loading.value = false
  }
}

function openDraft(kind: Draft['kind'], opener: HTMLElement, item?: QuickCatalogItem) {
  if (locked.value) return
  const preset = kind === 'fixed' && item ? savedPrices.value.get(item.name) : undefined
  draftRoleId.value = roleId.value
  draftSplitIds.value = splitMode.value ? [...splitIds.value] : undefined
  draft.value = { kind, item, preset }
  name.value = item?.id === 'catalog-200' ? '' : item?.name ?? ''
  price.value = preset ? String(preset.unitCoins) : ''
  quantity.value = nextCount.value
  usePrice.value = kind === 'fixed' && !preset ? 'update' : 'once'
  resumed.value = false
  error.value = ''
  status.value = ''
  opener.focus({ preventScroll: true })
  dialogOpen.value = true
}

function openReference(event: MouseEvent, quote = props.reference) {
  if (!quote || locked.value || quote.currency !== 'coin') return
  const item = [...fixedCatalog, ...customItems.value].find(i => i.name === quote.name)
  openDraft(item ? 'fixed' : 'variable', event.currentTarget as HTMLElement, item ?? { id: 'quote-' + quote.id, name: quote.name })
  draft.value = { ...draft.value!, reference: quote }
  usePrice.value = 'once'
  price.value = String(quote.amount)
}

function showPrice(event: MouseEvent, item: QuickCatalogItem & { point?: PricePoint }) {
  if (item.point) return openReference(event, item.point)
  openDraft(variable.has(item.id) ? 'variable' : 'fixed', event.currentTarget as HTMLElement, item)
}

watch(dialogOpen, (open) => {
  if (!open) {
    if (draft.value?.reference && props.reference?.id === draft.value.reference.id) emit('clearReference')
    draft.value = undefined
    error.value = ''
  }
})

function makeEntry(itemName: string, unitCoins: number, count: number, total: number): EarningsEntry | undefined {
  const result = createEarningsEntry({ id: crypto.randomUUID(), occurredOn: today(), direction: 'income', amountCoinsText: String(total) })
  if ('error' in result) {
    error.value = t('fantasy.ledger.quickError')
    return undefined
  }
  const ids = allocationIds()
  if (!ids) return
  if (ids.length > total) {
    error.value = t('fantasy.ledger.splitError')
    return
  }
  const allocation = ids.length > 1 ? { splitRoleIds: ids } : ids.length === 1 ? { roleId: ids[0] } : {}
  return { ...result.entry, recordedAt: Date.now(), quick: { name: itemName, unitCoins, quantity: count, ...allocation } }
}

function pick(item: QuickCatalogItem & { point?: PricePoint }, event: MouseEvent) {
  if (item.point) return openReference(event, item.point)
  const kind = variable.has(item.id) ? 'variable' : 'fixed'
  if (locked.value) return
  const opener = event.currentTarget as HTMLElement
  if (kind === 'fixed' && !items.value) return
  const saved = savedPrices.value.get(item.name)
  if (kind === 'fixed' && saved) {
    const count = positiveInteger(nextCount.value)
    const total = multiply(count, saved.unitCoins)
    if (!count || !total) return openDraft(kind, opener, item)
    const entry = makeEntry(item.name, saved.unitCoins, count, total)
    if (entry) void write({ entry })
  } else {
    void openDraft(kind, opener, item)
  }
}

function saveDraft(record: boolean) {
  const current = draft.value
  if (!current || locked.value) return
  const itemName = name.value.trim()
  const unitCoins = positiveInteger(price.value)
  const count = current.item?.id === 'catalog-99' ? 1 : positiveInteger(quantity.value)
  if (!validName(itemName) || !unitCoins) {
    error.value = t('fantasy.ledger.invalidQuick')
    return
  }

  let entry: EarningsEntry | undefined
  let preset: QuickItem | undefined
  if (record) {
    if (!count || !amount.value) {
      error.value = t('fantasy.ledger.invalidQuantity')
      return
    }
    entry = makeEntry(itemName, unitCoins, count, amount.value)
    if (!entry) return
  }
  if ((!record || usePrice.value === 'update') && current.kind !== 'variable' && (!current.preset || current.preset.unitCoins !== unitCoins)) {
    if (current.kind === 'custom' && (savedPrices.value.has(itemName) || fixedNames.has(itemName))) {
      error.value = t('fantasy.ledger.duplicate')
      return
    }
    preset = { id: current.preset?.id ?? current.item?.id ?? crypto.randomUUID(), name: itemName, unitCoins }
  }
  const expected = current.preset?.unitCoins ?? 0
  if (preset) void write({ entry, preset, expected })
  else if (entry) void write({ entry })
  else dialogOpen.value = false
}

async function write(request: QuickWrite | undefined = pending.value) {
  if (!request || writes.restoring.value || busy.value || (pending.value && request !== pending.value)) return
  const { entry, preset } = request
  const requestWasPending = request === pending.value
  pending.value = request
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    if (entry) await props.store.saveEntry(entry, preset, preset && request.expected)
    else if (preset) await props.store.saveQuickItem(preset, request.expected)
    // 确认后从库里重读：重试成功不一定代表当前单价仍是本次提交的值。
    if (preset) {
      if (requestWasPending) await loadItems()
      else items.value = [...(items.value ?? []).filter((item) => item.id !== preset.id), preset]
    }
    pending.value = undefined
    if (entry && resumed.value && draft.value) savedDraft.value = undefined
    if (entry) {
      status.value = t('fantasy.ledger.recorded', { name: entry.quick?.name ?? '', amount: coinText(entry.amountCoins) })
      nextCount.value = '1'
      const id = draft.value?.reference ? 'quote-' + draft.value.reference.id
        : draft.value?.item?.id ?? visible.value.find(item => item.name === entry.quick?.name)?.id
      if (id && entry.quick) {
        clearTimeout(feedbackTimer)
        feedback.value = { id, entryId: entry.id, quantity: entry.quick.quantity }
        feedbackTimer = setTimeout(() => { feedback.value = undefined }, 1600)
      }
      emit('recorded', entry)
    } else {
      status.value = t('fantasy.ledger.priceSaved')
    }
    dialogOpen.value = false
  } catch (cause) {
    if (cause === 'price-conflict') {
      await loadItems()
      if (draft.value) draft.value = { ...draft.value, preset: savedPrices.value.get(name.value) }
      usePrice.value = 'once'
    }
    const message = ledgerErrorMessage(cause)
    if (message) pending.value = undefined
    error.value = message || t('fantasy.ledger.unknownQuick')
  } finally {
    busy.value = false
  }
}

function cancelRetry() {
  if (!pending.value || busy.value) return
  if (pending.value.preset) void loadItems()
  if (pending.value.entry) emit('verify')
  pending.value = undefined
  error.value = ''
  status.value = t('fantasy.ledger.canceled')
  dialogOpen.value = false
}

if (busy.value) {
  watch(busy, () => { void loadItems(); emit('verify') }, { once: true })
}
void loadItems()
</script>

<template>
  <SurfacePanel as="section" variant="quiet" class="earnings-quick" aria-labelledby="earnings-quick-title">
    <header class="earnings-section-heading">
      <h2 id="earnings-quick-title">{{ t('fantasy.ledger.quick') }}</h2>
      <div class="quick-count">
        <IconButton :icon="MinusIcon" :label="t('fantasy.ledger.fewer')" size="sm" :disabled="locked" @click="adjustCount(-1)" />
        <input v-model="nextCount" :aria-label="t('fantasy.ledger.next')" inputmode="numeric" maxlength="4" :disabled="locked" />
        <IconButton :icon="PlusIcon" :label="t('fantasy.ledger.more')" size="sm" :disabled="locked" @click="adjustCount(1)" />
      </div>
      <Button class="earnings-today-jump" size="sm" variant="ghost" @click="emit('today')">{{ t('fantasy.ledger.jump') }} · {{ dayCount }}</Button>
      <div class="earnings-toolbar">
        <Button v-if="roles.length > 1 || splitMode" size="sm" variant="ghost" :disabled="locked" :aria-pressed="splitMode" @click="toggleSplit">{{ t('fantasy.ledger.split') }}</Button>
        <div v-if="!splitMode" class="inline-select">
          <SelectField v-model="roleId" :label="t('fantasy.ledger.quickRole')" :options="roleOptions" :disabled="locked" truncate />
        </div>
      </div>
    </header>
    <fieldset v-if="splitMode" class="earnings-role-picker" :disabled="locked">
      <legend class="earnings-sr-only">{{ t('fantasy.ledger.splitRoles') }}</legend>
      <label v-for="role in roles" :key="role.id">
        <input v-model="splitIds" type="checkbox" :value="role.id" :disabled="splitIds.length >= MAX_SPLIT_ROLES && !splitIds.includes(role.id)" />
        <span>{{ role.name }}</span>
      </label>
    </fieldset>
    <div v-if="savedDraft" class="earnings-toolbar draft-line">
      <span>{{ t('fantasy.ledger.restore') }} · {{ savedDraft.name }}</span>
      <Button size="sm" variant="ghost" :disabled="locked" @click="savedDraft = undefined">{{ t('fantasy.ledger.discard') }}</Button>
      <Button size="sm" :disabled="locked || !items" @click="resumeDraft">{{ t('fantasy.ledger.resume') }}</Button>
    </div>
    <div v-if="reference" class="earnings-actions">
      <span>{{ t('fantasy.ledger.reference', { name: reference.name }) }} · {{ coinText(reference.amount) }} · {{ reference.server }} · {{ reference.day }}</span>
      <Button size="sm" variant="secondary" :disabled="locked" @click="openReference">{{ t('fantasy.ledger.applyQuote') }}</Button>
      <Button size="sm" variant="ghost" @click="emit('clearReference')">{{ t('fantasy.ledger.dismissQuote') }}</Button>
    </div>
    <div class="earnings-quick-controls">
      <SegmentedControl :model-value="tab" :options="tools" :label="t('fantasy.ledger.category')" @update:model-value="chooseTab" />
      <SearchField v-model="search" :label="t('fantasy.ledger.query')" :placeholder="t('fantasy.ledger.query')" />
    </div>
    <div v-if="tab === 'market'" class="earnings-toolbar">
      <div v-if="servers.length" class="inline-select">
        <SelectField v-model="server" :label="t('fantasy.ledger.quoteServer')" :options="servers" truncate />
      </div>
      <Button v-if="quoteError" size="sm" @click="readQuotes">{{ t('common.retry') }}</Button>
    </div>
    <div class="earnings-quick-feedback">
      <p v-if="!draft && error" class="earnings-feedback" role="alert">{{ error }}</p>
      <div v-if="!draft && pending && error" class="earnings-actions">
        <Button variant="primary" :loading="busy" @click="write()">{{ t('fantasy.ledger.retryQuick') }}</Button>
        <Button variant="ghost" :disabled="busy" @click="cancelRetry">{{ t('fantasy.ledger.cancelQuick') }}</Button>
      </div>
      <p class="earnings-sr-only" role="status">{{ status }}</p>
    </div>
    <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
    <Button v-if="loadError" variant="ghost" @click="loadItems">{{ t('fantasy.ledger.retryPrices') }}</Button>
    <p v-else-if="loading" class="earnings-feedback" role="status">{{ t('fantasy.ledger.loadingPrices') }}</p>
    <p v-if="!visible.length" class="earnings-feedback">{{ tab === 'market' && !quotes.length ? t('fantasy.ledger.noQuotes') : t('fantasy.ledger.noItems') }}</p>
    <ul class="earnings-item-grid" :class="{ 'market-grid': tab === 'market' }">
      <li v-for="item in visible" :key="item.id" class="earnings-item">
        <button type="button" class="earnings-item-main" :aria-disabled="locked || (!items && !variable.has(item.id)) || undefined"
          :aria-label="item.category ? item.name + ' · ' + item.category : item.name" v-tooltip="dialogOpen ? undefined : item.point ? [item.name, item.point.category, item.point.day].join(' · ') : item.name.length > 4 ? item.name : undefined"
          @click="pick(item, $event)" @contextmenu.prevent="showPrice($event, item)">
          <MarketIcon :name="item.name" :icon-id="item.iconId" />
          <span>{{ displayName(item) }}{{ item.category ? ' · ' + item.category : '' }}</span>
        </button>
        <button type="button" class="earnings-price-chip" :class="{ floating: !item.point && variable.has(item.id), unset: !item.point && !variable.has(item.id) && !savedPrices.has(item.name) }"
          :disabled="locked || (!items && !variable.has(item.id))" :aria-label="t('fantasy.ledger.adjustPrice', { name: item.name })"
          @click="showPrice($event, item)">
          {{ item.point ? ledgerCoins(item.point.amount) : variable.has(item.id) ? t('fantasy.ledger.variable')
            : savedPrices.has(item.name) ? ledgerCoins(savedPrices.get(item.name)!.unitCoins) : t('fantasy.ledger.noPrice') }}
        </button>
        <span v-if="feedback?.id === item.id" :key="feedback.entryId" aria-hidden="true" class="quick-confirmed">+{{ feedback.quantity }}</span>
      </li>
    </ul>
    <footer class="earnings-receipt-total">
      <span>{{ t('fantasy.ledger.kinds', { n: visible.length }) }}</span>
      <Button size="sm" variant="ghost" :disabled="locked || !items" @click="openDraft('custom', $event.currentTarget as HTMLElement)">{{ t('fantasy.ledger.custom') }}</Button>
      <Button size="sm" variant="ghost" :disabled="locked || !items" @click="manage = true">{{ t('fantasy.ledger.prices') }}</Button>
    </footer>
    <Dialog :close-label="t('common.closeDialog')" v-model:open="manage" :title="t('fantasy.ledger.prices')">
      <p class="earnings-feedback">{{ t('fantasy.ledger.priceHint') }}</p>
      <div v-for="item in [...fixedCatalog, ...customItems]" :key="item.id" class="timer-row price-row">
        <MarketIcon :name="item.name" /><span>{{ item.name }}</span>
        <Button size="sm" :disabled="locked" @click="showPrice($event, item)">
          {{ savedPrices.has(item.name) ? ledgerCoins(savedPrices.get(item.name)!.unitCoins) : t('fantasy.ledger.noPrice') }}
        </Button>
      </div>
    </Dialog>
    <Dialog :close-label="t('common.closeDialog')" v-model:open="dialogOpen" :title="draft?.item?.name ?? t('fantasy.ledger.custom')" :dismissible="!locked">
      <template #icon>
        <span class="earnings-item-icon" :class="{ 'has-image': draft?.item?.image }">
          <img v-if="draft?.item?.image" :src="draft.item.image" alt="" width="30" height="30" />
          <PackagePlusIcon v-else aria-hidden="true" width="16" height="16" />
        </span>
      </template>
      <form v-if="draft" class="earnings-form earnings-dialog-form" novalidate @submit.prevent="saveDraft(draft.kind !== 'custom' && !manage)">
        <template v-if="!manage && draft.kind !== 'custom'">
          <fieldset v-if="draftSplitIds" class="earnings-role-picker" :disabled="locked">
            <legend class="earnings-sr-only">{{ t('fantasy.ledger.splitRoles') }}</legend>
            <label v-for="role in roles" :key="role.id">
              <input v-model="draftSplitIds" type="checkbox" :value="role.id" :disabled="draftSplitIds.length >= MAX_SPLIT_ROLES && !draftSplitIds.includes(role.id)" />
              <span>{{ role.name }}</span>
            </label>
          </fieldset>
          <SelectField v-else v-model="draftRoleId" @update:model-value="error = ''" :label="t('fantasy.ledger.draftRole')" :options="roleOptions" :disabled="locked" />
        </template>
        <div v-if="quoteForDraft" class="draft-line earnings-toolbar">
          <span>{{ quoteForDraft.server }} · {{ quoteForDraft.category }} · {{ quoteForDraft.day }} · {{ ledgerCoins(quoteForDraft.amount) }}</span>
          <Button size="sm" :disabled="locked" @click="price = String(quoteForDraft.amount)">{{ t('fantasy.ledger.use') }}</Button>
        </div>
        <div class="earnings-fields price-fields" :class="{ 'custom-fields': draft.kind === 'custom' }">
          <TextField v-if="draft.kind === 'custom' || draft.item?.id === 'catalog-200'" v-model="name" :label="t('fantasy.ledger.name')" autofocus autocomplete="off" :disabled="locked" />
          <TextField v-model="price" presentation="large" :autofocus="draft.kind !== 'custom' && draft.item?.id !== 'catalog-200'"
            :label="draft.item?.id === 'catalog-99' ? t('fantasy.ledger.amountField') : t('fantasy.ledger.priceField')"
            inputmode="numeric" autocomplete="off" :disabled="locked" />
          <TextField v-if="!manage && draft.kind !== 'custom' && draft.item?.id !== 'catalog-99'" v-model="quantity" presentation="large" :label="t('fantasy.ledger.count')" inputmode="numeric" autocomplete="off" :disabled="locked" />
        </div>
        <div v-if="draft.kind === 'fixed' && !manage" class="draft-line earnings-toolbar">
          <span>{{ usePrice === 'update' ? t('fantasy.ledger.priceHint') : draft.preset ? ledgerCoins(draft.preset.unitCoins) : t('fantasy.ledger.noPrice') }}</span>
          <SegmentedControl v-model="usePrice" :disabled="locked" :label="t('fantasy.ledger.purpose')" :options="[
            { value: 'once', label: t('fantasy.ledger.current') }, { value: 'update', label: t('fantasy.ledger.update') }]" />
        </div>
        <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
        <div v-if="pending && error" class="earnings-actions">
          <Button variant="primary" :loading="busy" @click="write()">{{ t('fantasy.ledger.retryQuick') }}</Button>
          <Button variant="ghost" :disabled="busy" @click="cancelRetry">{{ t('fantasy.ledger.cancelQuick') }}</Button>
        </div>
        <div v-else class="earnings-actions price-actions" :inert="locked">
          <Button variant="ghost" @click="dialogOpen = false">{{ t('fantasy.ledger.cancel') }}</Button>
          <Button v-if="draft.kind === 'custom'" type="submit" variant="primary">{{ t('fantasy.ledger.saveItem') }}</Button>
          <Button v-else-if="manage" type="submit" variant="primary">{{ t('fantasy.ledger.justPrice') }}</Button>
          <template v-else>
            <Button variant="ghost" @click="storeDraft">{{ t(savedDraft && !resumed ? 'fantasy.ledger.replace' : 'fantasy.ledger.draft') }}</Button>
            <Button v-if="draft.kind === 'fixed'" variant="secondary" @click="saveDraft(false)">{{ t('fantasy.ledger.justPrice') }}</Button>
            <Button type="submit" variant="primary">
              <template #icon><CoinsIcon class="zj-icon" aria-hidden="true" /></template>
              {{ t('fantasy.ledger.record') }}{{ amount ? ' +' + coinText(amount) : '' }}
            </Button>
          </template>
        </div>
      </form>
    </Dialog>
  </SurfacePanel>
</template>

<style scoped>
.price-fields { margin-block: 14px; align-items: end; }
.price-fields > :only-child, .price-fields:has(> :nth-child(3)) > :first-child, .price-fields.custom-fields > * { grid-column: 1 / -1; }
.price-fields :deep(.zj-field-control) { min-block-size: 48px; text-align: center; }
.price-fields :deep(.zj-field-label) { text-align: center; }
.price-actions { justify-content: flex-end; }
.price-actions > :first-child { margin-inline-end: auto; }
</style>
