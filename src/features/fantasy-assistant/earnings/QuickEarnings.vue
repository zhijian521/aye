<script setup lang="ts">
import { CoinsIcon, PackageIcon, PackagePlusIcon, PlusIcon, SearchIcon } from '../../../ui/icons'
import { computed, ref, shallowRef, watch } from 'vue'

import type { PricePoint } from '../../../contracts/economy'
import type { EarningsEntry, EarningsStore, PointCardRole, QuickItem } from '../../../contracts/earnings'
import { Button, Dialog, SurfacePanel, TextField, vTooltip } from '../../../ui'
import { compactCoins, createEarningsEntry, ledgerErrorMessage, MAX_SPLIT_ROLES, numberFormat, positiveInteger, today, validName } from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'
import type { QuickWrite } from './ledger-writes'
import { fixedCatalog, variableCatalog } from '../quick-catalog'
import type { QuickCatalogItem } from '../quick-catalog'

interface Draft {
  kind: 'fixed' | 'variable' | 'custom'
  item?: QuickCatalogItem
  preset?: QuickItem
  reference?: PricePoint
}

const props = defineProps<{ store: EarningsStore; roles: readonly PointCardRole[]; dayCount: number; reference?: PricePoint }>()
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
const groups = computed(() => [
    { id: 'fixed', title: '固定价格', items: [...fixedCatalog, ...customItems.value] },
    { id: 'variable', title: '浮动价格', items: variableCatalog },
  ] as const)
const filteredGroups = computed(() => groups.value.map((group) => ({ ...group,
  items: group.items.filter((item) => item.name.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())),
})))
const hasResults = computed(() => filteredGroups.value.some((group) => group.items.length > 0))
const amount = computed(() => draft.value?.item?.id === 'catalog-99'
  ? positiveInteger(price.value) : multiply(positiveInteger(price.value), positiveInteger(quantity.value)))
const roleName = computed(() => selectedRoles.value.map(({ name }) => name).join('、'))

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
    if (sequence === itemsLoadSequence) loadError.value = ledgerErrorMessage(cause) || '无法读取物品单价。'
  } finally {
    if (sequence === itemsLoadSequence) loading.value = false
  }
}

function openDraft(kind: Draft['kind'], opener: HTMLElement, item?: QuickCatalogItem) {
  if (locked.value) return
  const preset = kind === 'fixed' && item ? savedPrices.value.get(item.name) : undefined
  draft.value = { kind, item, preset }
  name.value = item?.id === 'catalog-200' ? '' : item?.name ?? ''
  price.value = preset ? String(preset.unitCoins) : ''
  quantity.value = '1'
  error.value = ''
  status.value = ''
  opener.focus({ preventScroll: true })
  dialogOpen.value = true
}

function openReference(event: MouseEvent) {
  const quote = props.reference
  if (!quote || locked.value || quote.currency !== 'coin') return
  openDraft('variable', event.currentTarget as HTMLElement, { id: `quote-${quote.id}`, name: quote.name })
  draft.value = { ...draft.value!, reference: quote }
  price.value = String(quote.amount)
}

watch(dialogOpen, (open) => {
  if (!open) {
    if (draft.value?.reference) emit('clearReference')
    draft.value = undefined
    error.value = ''
  }
})

function makeEntry(itemName: string, unitCoins: number, count: number, total: number): EarningsEntry | undefined {
  const result = createEarningsEntry({ id: crypto.randomUUID(), occurredOn: today(), direction: 'income', amountCoinsText: String(total) })
  if ('error' in result) {
    error.value = '无法创建这笔速记。请检查系统日期后重试。'
    return undefined
  }
  const ids = selectedRoles.value.map(({ id }) => id)
  if (splitMode.value && (ids.length < 2 || ids.length > MAX_SPLIT_ROLES || ids.length > total)) {
    error.value = '请选择至少两个角色，且每个角色至少分得 1 币。'
    return undefined
  }
  const allocation = ids.length > 1 ? { splitRoleIds: ids } : ids.length === 1 ? { roleId: ids[0] } : {}
  return { ...result.entry, quick: { name: itemName, unitCoins, quantity: count, ...allocation } }
}

function pick(item: QuickCatalogItem, kind: 'fixed' | 'variable', event: MouseEvent) {
  if (locked.value) return
  const opener = event.currentTarget as HTMLElement
  if (kind === 'fixed' && !items.value) return
  const saved = savedPrices.value.get(item.name)
  if (kind === 'fixed' && saved) {
    const entry = makeEntry(item.name, saved.unitCoins, 1, saved.unitCoins)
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
    error.value = '请填写物品名称和正整数梦幻币价格。'
    return
  }

  let entry: EarningsEntry | undefined
  let preset: QuickItem | undefined
  if (record) {
    if (!count || !amount.value) {
      error.value = '数量必须是正整数，且总额不能超出范围。'
      return
    }
    entry = makeEntry(itemName, unitCoins, count, amount.value)
    if (!entry) return
  }
  if (current.kind !== 'variable' && (!current.preset || current.preset.unitCoins !== unitCoins)) {
    if (current.kind === 'custom' && (savedPrices.value.has(itemName) || fixedNames.has(itemName))) {
      error.value = '该物品已在固定价格区，点它的价格标签即可修改。'
      return
    }
    preset = { id: current.preset?.id ?? current.item?.id ?? crypto.randomUUID(), name: itemName, unitCoins }
  }
  if (entry) void write({ entry, ...(preset && { preset }) })
  else if (preset) void write({ preset })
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
    if (entry) await props.store.saveEntry(entry, preset)
    else if (preset) await props.store.saveQuickItem(preset)
    // 确认后从库里重读：重试成功不一定代表当前单价仍是本次提交的值。
    if (preset) {
      if (requestWasPending) await loadItems()
      else items.value = [...(items.value ?? []).filter((item) => item.id !== preset.id), preset]
    }
    pending.value = undefined
    if (entry) {
      status.value = `已记 ${entry.quick?.name} · ${entry.direction === 'income' ? '+' : '−'}${numberFormat.format(entry.amountCoins)} 币`
      emit('recorded', entry)
    } else {
      status.value = '单价已保存。'
    }
    dialogOpen.value = false
  } catch (cause) {
    const message = ledgerErrorMessage(cause)
    if (message) pending.value = undefined
    error.value = message || '保存结果未确认。重试会沿用本次请求，不会重复记账。'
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
  status.value = '已取消重试，请核对本机记录。'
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
      <div>
        <h2 id="earnings-quick-title">物品速记</h2>
        <p>固定价点一下记一件，浮动价按本次成交填写。</p>
      </div>
      <div class="earnings-toolbar">
        <Button class="earnings-today-jump" size="sm" variant="ghost" @click="emit('today')">今日速记 · {{ dayCount }}</Button>
        <Button size="sm" variant="ghost" :disabled="locked || !items" @click="openDraft('custom', $event.currentTarget as HTMLElement)">
          <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>自定义物品
        </Button>
      </div>
    </header>

    <div v-if="reference" class="earnings-actions">
      <span>行情参考：{{ reference.name }} · {{ numberFormat.format(reference.amount) }} 币（{{ reference.server }} · {{ reference.day }}）</span>
      <Button size="sm" variant="secondary" :disabled="locked" @click="openReference">按参考价填写</Button>
      <Button size="sm" variant="ghost" @click="emit('clearReference')">清除参考</Button>
    </div>
    <div class="earnings-quick-controls">
      <fieldset v-if="!splitMode" class="earnings-role-picker" :disabled="locked">
        <legend class="earnings-sr-only">速记角色</legend>
        <label v-for="role in [{ id: '', name: '不指定' }, ...roles]" :key="role.id">
          <input v-model="roleId" type="radio" name="earnings-role" :value="role.id" />
          <span>{{ role.name }}</span>
        </label>
      </fieldset>
      <fieldset v-else class="earnings-role-picker" :disabled="locked">
        <legend class="earnings-sr-only">分账角色</legend>
        <label v-for="role in roles" :key="role.id">
          <input v-model="splitIds" type="checkbox" :value="role.id" :disabled="splitIds.length >= MAX_SPLIT_ROLES && !splitIds.includes(role.id)" />
          <span>{{ role.name }}</span>
        </label>
      </fieldset>
      <Button v-if="roles.length > 1 || splitMode" size="sm" variant="ghost" :disabled="locked" :aria-pressed="splitMode" @click="toggleSplit">多人分账</Button>
      <label class="earnings-search">
        <SearchIcon class="zj-icon" aria-hidden="true" />
        <span class="earnings-sr-only">查找物品</span>
        <input v-model="search" class="zj-field-control" type="search" placeholder="查找物品" />
      </label>
    </div>

    <div class="earnings-quick-feedback">
      <p v-if="!draft && error" class="earnings-feedback" role="alert">{{ error }}</p>
      <div v-if="!draft && pending" class="earnings-actions">
        <Button variant="primary" :loading="busy" @click="write()">重试速记保存</Button>
        <Button variant="ghost" :disabled="busy" @click="cancelRetry">取消速记重试</Button>
      </div>
      <p class="earnings-feedback" role="status">{{ status }}</p>
    </div>
    <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
    <Button v-if="loadError" variant="ghost" @click="loadItems">重试读取单价</Button>
    <p v-else-if="loading" class="earnings-feedback" role="status">正在读取物品单价…</p>
    <p v-if="!hasResults" class="earnings-feedback">没有匹配的物品。</p>
    <section v-for="group in filteredGroups.filter((entry) => entry.items.length)" :key="group.id" class="earnings-shelf" :aria-labelledby="`earnings-${group.id}-title`">
      <div class="earnings-shelf-heading">
        <h3 :id="`earnings-${group.id}-title`">{{ group.title }}</h3>
        <span>{{ group.id === 'fixed' ? '点价格可改价或记多件' : '每笔单独填写，不保存价格' }}</span>
      </div>
      <ul class="earnings-item-grid">
        <li v-for="item in group.items" :key="item.id" class="earnings-item">
          <button type="button" class="earnings-item-main" :aria-disabled="locked || (group.id === 'fixed' && !items) || undefined"
            :aria-label="item.name" v-tooltip="item.name" @click="pick(item, group.id, $event)"
            @contextmenu="group.id === 'fixed' && items ? ($event.preventDefault(), openDraft('fixed', $event.currentTarget as HTMLElement, item)) : undefined">
            <span class="earnings-item-icon">
              <img v-if="item.image" :src="item.image" alt="" width="32" height="32" decoding="async" />
              <PackageIcon v-else aria-hidden="true" width="16" height="16" />
            </span>
          </button>
          <button v-if="group.id === 'fixed'" type="button" class="earnings-price-chip" :aria-disabled="locked || !items || undefined"
            :aria-label="`设置${item.name}单价或按数量记`" v-tooltip="savedPrices.has(item.name) ? `${numberFormat.format(savedPrices.get(item.name)!.unitCoins)} 币` : '未定价'"
            @click="items && openDraft('fixed', $event.currentTarget as HTMLElement, item)">
            {{ savedPrices.has(item.name) ? compactCoins(savedPrices.get(item.name)!.unitCoins) : '设价' }}
          </button>
        </li>
      </ul>
    </section>


    <Dialog v-model:open="dialogOpen" :title="draft?.item?.name ?? '自定义物品'" :dismissible="!locked"
      :description="`${draft?.kind === 'variable' ? (draft.reference ? '行情参考 · 可修改本次成交价，不覆盖固定单价' : '浮动价格 · 只记录本次收入') : '固定价格 · 保存后可一键记入'} · ${roleName || '不指定角色'}`">
      <template #icon>
        <span class="earnings-item-icon" :class="{ 'has-image': draft?.item?.image }">
          <img v-if="draft?.item?.image" :src="draft.item.image" alt="" width="30" height="30" />
          <PackagePlusIcon v-else aria-hidden="true" width="16" height="16" />
        </span>
      </template>
      <form v-if="draft" class="earnings-form earnings-dialog-form" novalidate @submit.prevent="saveDraft(draft.kind !== 'custom')">
        <div class="earnings-fields">
          <TextField v-if="draft.kind === 'custom' || draft.item?.id === 'catalog-200'" v-model="name" label="物品名称" autofocus autocomplete="off" :disabled="locked" />
          <TextField v-model="price" presentation="large" :autofocus="draft.kind !== 'custom' && draft.item?.id !== 'catalog-200'"
            :label="draft.item?.id === 'catalog-99' ? '金额（梦幻币）' : '单价（梦幻币）'"
            inputmode="numeric" autocomplete="off" :disabled="locked" />
          <TextField v-if="draft.kind !== 'custom' && draft.item?.id !== 'catalog-99'" v-model="quantity" label="数量" inputmode="numeric" autocomplete="off" :disabled="locked" />
        </div>
        <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
        <div v-if="pending" class="earnings-actions">
          <Button variant="primary" :loading="busy" @click="write()">重试速记保存</Button>
          <Button variant="ghost" :disabled="busy" @click="cancelRetry">取消速记重试</Button>
        </div>
        <div v-else class="earnings-actions">
          <Button v-if="draft.kind === 'custom'" type="submit" variant="primary">保存物品</Button>
          <template v-else>
            <Button type="submit" variant="primary">
              <template #icon><CoinsIcon class="zj-icon" aria-hidden="true" /></template>
              记收入{{ amount ? ` +${numberFormat.format(amount)} 币` : '' }}
            </Button>
            <Button v-if="draft.kind === 'fixed'" @click="saveDraft(false)">只保存单价</Button>
          </template>
          <Button variant="ghost" @click="dialogOpen = false">取消</Button>
        </div>
      </form>
    </Dialog>
  </SurfacePanel>
</template>

<style scoped>
.earnings-fields > .zj-field--large { grid-column: 1 / -1; }
</style>
