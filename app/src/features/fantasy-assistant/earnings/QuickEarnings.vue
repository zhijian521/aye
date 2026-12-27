<script setup lang="ts">
import { useFantasyUpdates } from '../sync'
import { CharactersIcon, CoinsIcon, PackagePlusIcon } from '../../../ui/icons'
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'

import type { EarningsEntry, EarningsStore, PointCardRole, QuickItem } from '../../../contracts/earnings'
import { Button, Dialog, IconButton, SegmentedControl, SurfacePanel, TextField, vTooltip } from '../../../ui'
import { coinText } from './ledger-report'
import LedgerCoinField from './LedgerCoinField.vue'
import {
    coinUnits,
    parseCoinUnits,
    createEarningsEntry,
    ledgerErrorMessage,
    MAX_SPLIT_ROLES,
    positiveInteger,
    today,
    validName,
} from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'
import { activeLocale, t } from '../../../localization'
import MarketIcon from '../economy/MarketIcon.vue'
import type { QuickDraft as Draft, QuickWrite } from './ledger-writes'
import { fixedCatalog, variableCatalog } from '../quick-catalog'
import type { QuickCatalogItem } from '../quick-catalog'

const props = defineProps<{ store: EarningsStore; roles: readonly PointCardRole[]; dayCount: number }>()
const emit = defineEmits<{ recorded: [entry: EarningsEntry]; verify: []; today: [] }>()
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
const selectedRoles = computed(() =>
    props.roles.filter(({ id }) => (splitMode.value ? splitIds.value.includes(id) : roleId.value === id)),
)
// 弹窗只编辑本笔快照，取消、存草稿和恢复都不改变下一笔的默认归属。
const draftRoleId = ref('')
const draftSplitIds = ref<string[]>()
const feedback = shallowRef<{ id: string; entryId: string; quantity: number }>()
let feedbackTimer: ReturnType<typeof setTimeout>
onUnmounted(() => clearTimeout(feedbackTimer))
const draft = shallowRef<Draft>()
const dialogOpen = ref(false)
const name = ref('')
const price = ref('')
const quantity = ref('1')
const locked = computed(() => writes.restoring.value || busy.value || Boolean(pending.value))
const savedPrices = computed(() => new Map(items.value?.map((item) => [item.name, item])))
const fixedNames = new Set(fixedCatalog.map((item) => item.name))
const customItems = computed<QuickCatalogItem[]>(
    () =>
        items.value?.filter((item) => !fixedNames.has(item.name)).map((item) => ({ id: item.id, name: item.name })) ??
        [],
)
const { draft: savedDraft } = writes
const usePrice = ref('once')
const resumed = ref(false)
const mode = ref<'record' | 'price' | 'details'>('record')
const detailed = computed(() => mode.value === 'details')
const roleOptions = computed(() => [
    { value: '', label: t('fantasy.ledger.noRole') },
    ...props.roles.map(({ id, name }) => ({ value: id, label: name })),
])
const groups = computed(
    () =>
        [
            {
                kind: 'fixed',
                title: t('fantasy.ledger.fixed'),
                items: [...fixedCatalog, ...customItems.value].map((item) => tileInfo(item, 'fixed')),
            },
            {
                kind: 'variable',
                title: t('fantasy.ledger.variable'),
                items: variableCatalog.map((item) => tileInfo(item, 'variable')),
            },
        ] as const,
)

function tileInfo(item: QuickCatalogItem, kind: Draft['kind']) {
    const preset = kind === 'fixed' ? savedPrices.value.get(item.name) : undefined
    return {
        item,
        unit: preset ? coinUnits(preset.unitCoins) : '',
        hint: [
            item.name,
            preset && coinText(preset.unitCoins),
            kind === 'fixed' && t('fantasy.ledger.editHint'),
            t('fantasy.ledger.quantityHint'),
        ]
            .filter(Boolean)
            .join(' · '),
    }
}

function allocationIds() {
    const split = draft.value ? draftSplitIds.value : splitMode.value ? splitIds.value : undefined
    const single = draft.value ? draftRoleId.value : roleId.value
    const ids = split ?? (single ? [single] : [])
    if (ids.some((id) => !props.roles.some((role) => role.id === id))) {
        error.value = t('fantasy.ledger.roleMissing')
        return
    }
    if (split && (ids.length < 2 || ids.length > MAX_SPLIT_ROLES)) {
        error.value = t('fantasy.ledger.splitError')
        return
    }
    return draft.value ? ids : selectedRoles.value.map((role) => role.id)
}

function storeDraft() {
    if (!draft.value || locked.value) return
    const roles = allocationIds()
    if (!roles) return
    savedDraft.value = {
        draft: draft.value,
        name: name.value,
        price: price.value,
        quantity: quantity.value,
        update: usePrice.value === 'update',
        roles: [...roles],
    }
    dialogOpen.value = false
}

function resumeDraft() {
    const saved = savedDraft.value
    if (!saved || locked.value) return
    const missingRole = saved.roles.some((id) => !props.roles.some((role) => role.id === id))
    const preset = saved.draft.kind === 'fixed' ? savedPrices.value.get(saved.name) : undefined
    const changed = saved.draft.preset?.unitCoins !== preset?.unitCoins || saved.draft.preset?.id !== preset?.id
    draft.value = { ...saved.draft, preset }
    resumed.value = true
    mode.value = 'details'
    name.value = saved.name
    price.value = saved.price
    quantity.value = saved.quantity
    usePrice.value = saved.update && !changed ? 'update' : 'once'
    draftSplitIds.value = !missingRole && saved.roles.length > 1 ? [...saved.roles] : undefined
    draftRoleId.value = missingRole ? ':missing' : (saved.roles[0] ?? '')
    error.value = missingRole
        ? t('fantasy.ledger.roleMissing')
        : changed && saved.update
          ? t('fantasy.ledger.priceConflict')
          : ''
    dialogOpen.value = true
}

const draftUnitCoins = computed(() => parseCoinUnits(price.value))
const priceText = (coins: number) => coinUnits(coins) + ' ' + t('fantasy.ledger.tenThousand')
const amount = computed(() =>
    draft.value?.item.id === 'catalog-99'
        ? draftUnitCoins.value
        : multiply(draftUnitCoins.value, positiveInteger(quantity.value)),
)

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
        if (sequence === itemsLoadSequence)
            loadError.value = ledgerErrorMessage(cause) || t('fantasy.ledger.readPriceError')
    } finally {
        if (sequence === itemsLoadSequence) loading.value = false
    }
}

function pick(item: QuickCatalogItem, kind: Draft['kind'], event: Event, action: typeof mode.value) {
    if (locked.value || dialogOpen.value || (kind === 'fixed' && !items.value)) return
    if (action === 'price' && kind !== 'fixed') return
    const preset = kind === 'fixed' ? savedPrices.value.get(item.name) : undefined
    if (action === 'record' && preset) {
        const entry = makeEntry(item.name, preset.unitCoins, 1, preset.unitCoins)
        if (entry) void write({ entry })
        return
    }
    const allocation = action === 'record' ? allocationIds() : undefined
    if (action === 'record' && !allocation) return
    mode.value = action
    draftRoleId.value = roleId.value
    // 首次定价和直接速记按同一名单顺序分余数，详细表单仍允许补选角色。
    draftSplitIds.value = splitMode.value ? (allocation ?? [...splitIds.value]) : undefined
    draft.value = { kind, item, preset }
    name.value = detailed.value && item.id === 'catalog-200' ? '' : item.name
    price.value = preset ? coinUnits(preset.unitCoins) : ''
    quantity.value = '1'
    usePrice.value = kind === 'fixed' && !preset ? 'update' : 'once'
    resumed.value = false
    error.value = ''
    status.value = ''
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
    dialogOpen.value = true
}

watch(dialogOpen, (open) => {
    if (!open) {
        draft.value = undefined
        error.value = ''
    }
})

function makeEntry(itemName: string, unitCoins: number, count: number, total: number): EarningsEntry | undefined {
    const result = createEarningsEntry({
        id: crypto.randomUUID(),
        occurredOn: today(),
        direction: 'income',
        amountCoinsText: String(total),
    })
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
    return {
        ...result.entry,
        recordedAt: Date.now(),
        quick: { name: itemName, unitCoins, quantity: count, ...allocation },
    }
}

function selectValue(event: FocusEvent) {
    const input = event.target
    // 原生弹窗完成自动聚焦后再选中，直接键入即可替换旧值。
    void nextTick(() => {
        if (input instanceof HTMLInputElement && document.activeElement === input) input.select()
    })
}

function saveDraft(record: boolean) {
    const current = draft.value
    if (!current || locked.value) return
    const itemName = name.value.trim()
    const unitCoins = draftUnitCoins.value
    const count = current.item.id === 'catalog-99' ? 1 : positiveInteger(quantity.value)
    if (!validName(itemName) || !unitCoins) {
        error.value = t(detailed.value ? 'fantasy.ledger.invalidQuick' : 'fantasy.ledger.invalidAmount')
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
    if (
        (!record || usePrice.value === 'update') &&
        current.kind !== 'variable' &&
        (!current.preset || current.preset.unitCoins !== unitCoins)
    ) {
        preset = { id: current.preset?.id ?? current.item.id, name: itemName, unitCoins }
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
            status.value = t('fantasy.ledger.recorded', {
                name: entry.quick?.name ?? '',
                amount: coinText(entry.amountCoins),
            })
            const id =
                draft.value?.item.id ??
                groups.value.flatMap((group) => group.items).find(({ item }) => item.name === entry.quick?.name)?.item
                    .id
            if (id && entry.quick) {
                clearTimeout(feedbackTimer)
                feedback.value = { id, entryId: entry.id, quantity: entry.quick.quantity }
                feedbackTimer = setTimeout(() => {
                    feedback.value = undefined
                }, 1600)
            }
            emit('recorded', entry)
        } else {
            status.value = t('fantasy.ledger.priceSaved')
        }
        dialogOpen.value = false
    } catch (cause) {
        if (cause === 'price-conflict') {
            await loadItems()
            if (draft.value && !loadError.value) {
                const latest = savedPrices.value.get(name.value)
                draft.value = { ...draft.value, preset: latest }
                if (!detailed.value) price.value = latest ? coinUnits(latest.unitCoins) : ''
                usePrice.value = 'once'
            }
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
    watch(
        busy,
        () => {
            void loadItems()
            emit('verify')
        },
        { once: true },
    )
}
void loadItems()
useFantasyUpdates(['preset'], loadItems)
</script>

<template>
    <SurfacePanel
        as="section"
        variant="raised"
        class="earnings-quick fantasy-panel"
        aria-labelledby="earnings-quick-title"
    >
        <header class="earnings-section-heading">
            <h2 id="earnings-quick-title">{{ t('fantasy.ledger.quick') }}</h2>
            <Button class="earnings-today-jump" size="sm" variant="ghost" @click="emit('today')"
                >{{ t('fantasy.ledger.jump') }} · {{ dayCount }}</Button
            >
            <div class="quick-roles">
                <SegmentedControl
                    v-if="!splitMode && (roles.length || roleId)"
                    v-model="roleId"
                    :label="t('fantasy.ledger.quickRole')"
                    :options="roleOptions"
                    :disabled="locked"
                    @update:model-value="error = ''"
                />
                <IconButton
                    v-if="roles.length > 1 || splitMode"
                    :icon="CharactersIcon"
                    size="sm"
                    :variant="splitMode ? 'secondary' : 'ghost'"
                    :label="t('fantasy.ledger.split')"
                    v-tooltip="t('fantasy.ledger.split')"
                    :disabled="locked"
                    :aria-pressed="splitMode"
                    @click="toggleSplit"
                />
            </div>
        </header>
        <fieldset v-if="splitMode" class="earnings-role-picker" :disabled="locked">
            <legend class="earnings-sr-only">{{ t('fantasy.ledger.splitRoles') }}</legend>
            <label v-for="role in roles" :key="role.id">
                <input
                    v-model="splitIds"
                    type="checkbox"
                    :value="role.id"
                    :disabled="splitIds.length >= MAX_SPLIT_ROLES && !splitIds.includes(role.id)"
                />
                <span>{{ role.name }}</span>
            </label>
        </fieldset>
        <div v-if="savedDraft" class="earnings-toolbar draft-line">
            <span>{{ t('fantasy.ledger.restore') }} · {{ savedDraft.name }}</span>
            <Button size="sm" variant="ghost" :disabled="locked" @click="savedDraft = undefined">{{
                t('fantasy.ledger.discard')
            }}</Button>
            <Button size="sm" :disabled="locked || !items" @click="resumeDraft">{{
                t('fantasy.ledger.resume')
            }}</Button>
        </div>
        <div class="earnings-quick-feedback">
            <p v-if="!draft && error" class="earnings-feedback" role="alert">{{ error }}</p>
            <div v-if="!draft && pending && error" class="earnings-actions">
                <Button variant="primary" :loading="busy" @click="write()">{{ t('fantasy.ledger.retryQuick') }}</Button>
                <Button variant="ghost" :disabled="busy" @click="cancelRetry">{{
                    t('fantasy.ledger.cancelQuick')
                }}</Button>
            </div>
            <p class="earnings-sr-only" role="status">{{ status }}</p>
        </div>
        <p v-if="loadError" class="earnings-feedback" role="alert">{{ loadError }}</p>
        <Button v-if="loadError" variant="ghost" @click="loadItems">{{ t('fantasy.ledger.retryPrices') }}</Button>
        <p v-else-if="loading" class="earnings-feedback" role="status">{{ t('fantasy.ledger.loadingPrices') }}</p>
        <div class="quick-catalog">
            <section v-for="group in groups" :key="group.kind" :aria-label="group.title">
                <h3>{{ group.title }}</h3>
                <ul class="earnings-item-grid" :lang="activeLocale" :class="{ 'has-prices': group.kind === 'fixed' }">
                    <li
                        v-for="{ item, unit, hint } in group.items"
                        :key="item.id"
                        class="earnings-item"
                        :class="{ 'wide-price': unit.length > 4 }"
                    >
                        <button
                            type="button"
                            class="earnings-item-main"
                            :class="{ 'is-variable': group.kind === 'variable' }"
                            :aria-disabled="locked || (!items && group.kind === 'fixed') || undefined"
                            :aria-label="item.name"
                            v-tooltip="dialogOpen ? undefined : hint"
                            :aria-keyshortcuts="group.kind === 'fixed' ? 'Shift+Enter Shift+F10' : 'Shift+Enter'"
                            @click="pick(item, group.kind, $event, $event.shiftKey ? 'details' : 'record')"
                            @keydown.shift.enter.prevent="pick(item, group.kind, $event, 'details')"
                            @contextmenu.prevent="pick(item, group.kind, $event, 'price')"
                            @keydown.shift.f10.prevent="pick(item, group.kind, $event, 'price')"
                        >
                            <MarketIcon :name="item.name" />
                            <span v-if="group.kind === 'fixed'" class="earnings-price-chip" :class="{ unset: !unit }">
                                {{ unit ? unit + ' ' + t('fantasy.ledger.tenThousand') : '' }}
                            </span>
                        </button>
                        <span
                            v-if="feedback?.id === item.id"
                            :key="feedback.entryId"
                            aria-hidden="true"
                            class="quick-confirmed"
                            >+{{ feedback.quantity }}</span
                        >
                    </li>
                </ul>
            </section>
        </div>
        <Dialog
            :close-label="t('common.closeDialog')"
            v-model:open="dialogOpen"
            :title="draft?.item.name ?? ''"
            :size="detailed ? 'md' : 'sm'"
            :dismissible="!locked"
        >
            <template #icon>
                <span class="earnings-item-icon">
                    <img v-if="draft?.item.image" :src="draft.item.image" alt="" width="30" height="30" />
                    <PackagePlusIcon v-else aria-hidden="true" width="16" height="16" />
                </span>
            </template>
            <form
                v-if="draft"
                :class="{ 'earnings-form': detailed }"
                class="earnings-dialog-form"
                novalidate
                @submit.prevent="saveDraft(mode !== 'price')"
            >
                <fieldset v-if="detailed && draftSplitIds" class="earnings-role-picker" :disabled="locked">
                    <legend class="earnings-sr-only">{{ t('fantasy.ledger.splitRoles') }}</legend>
                    <label v-for="role in roles" :key="role.id">
                        <input
                            v-model="draftSplitIds"
                            type="checkbox"
                            :value="role.id"
                            :disabled="draftSplitIds.length >= MAX_SPLIT_ROLES && !draftSplitIds.includes(role.id)"
                        />
                        <span>{{ role.name }}</span>
                    </label>
                </fieldset>
                <SegmentedControl
                    v-else-if="detailed && (roles.length || draftRoleId)"
                    v-model="draftRoleId"
                    :label="t('fantasy.ledger.draftRole')"
                    :options="roleOptions"
                    :disabled="locked"
                    @update:model-value="error = ''"
                />
                <div :class="detailed ? 'earnings-fields price-fields' : 'ledger-price-line'">
                    <TextField
                        v-if="detailed && draft.item.id === 'catalog-200'"
                        v-model="name"
                        :label="t('fantasy.ledger.name')"
                        autofocus
                        autocomplete="off"
                        :disabled="locked"
                    />
                    <LedgerCoinField
                        v-model="price"
                        presentation="large"
                        @focus="selectValue"
                        :autofocus="!detailed || (!draft.preset && draft.item.id !== 'catalog-200')"
                        :label="
                            draft.item.id === 'catalog-99' ? t('fantasy.ledger.amountField') : t('fantasy.ledger.unit')
                        "
                        :disabled="locked"
                    />
                    <TextField
                        v-if="detailed && draft.item.id !== 'catalog-99'"
                        v-model="quantity"
                        presentation="large"
                        :autofocus="!!draft.preset"
                        @focus="selectValue"
                        :label="t('fantasy.ledger.count')"
                        inputmode="numeric"
                        autocomplete="off"
                        :disabled="locked"
                    />
                </div>
                <div v-if="detailed && draft.kind === 'fixed'" class="draft-line earnings-toolbar">
                    <span>{{
                        usePrice === 'update'
                            ? t('fantasy.ledger.priceHint')
                            : draft.preset
                              ? priceText(draft.preset.unitCoins)
                              : t('fantasy.ledger.noPrice')
                    }}</span>
                    <SegmentedControl
                        v-model="usePrice"
                        :disabled="locked"
                        :label="t('fantasy.ledger.purpose')"
                        :options="[
                            { value: 'once', label: t('fantasy.ledger.current') },
                            { value: 'update', label: t('fantasy.ledger.update') },
                        ]"
                    />
                </div>
                <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
                <div v-if="pending && error" class="earnings-actions">
                    <Button variant="primary" :loading="busy" @click="write()">{{
                        t('fantasy.ledger.retryQuick')
                    }}</Button>
                    <Button variant="ghost" :disabled="busy" @click="cancelRetry">{{
                        t('fantasy.ledger.cancelQuick')
                    }}</Button>
                </div>
                <div v-else-if="!detailed" class="earnings-actions price-confirm">
                    <Button type="submit" variant="primary" :disabled="locked" :loading="busy">{{
                        t('common.confirm')
                    }}</Button>
                </div>
                <div v-else class="earnings-actions price-actions" :inert="locked">
                    <Button variant="ghost" @click="dialogOpen = false">{{ t('fantasy.ledger.cancel') }}</Button>
                    <Button variant="ghost" @click="storeDraft">{{
                        t(savedDraft && !resumed ? 'fantasy.ledger.replace' : 'fantasy.ledger.draft')
                    }}</Button>
                    <Button v-if="draft.kind === 'fixed'" @click="saveDraft(false)">{{
                        t('fantasy.ledger.justPrice')
                    }}</Button>
                    <Button type="submit" variant="primary">
                        <template #icon><CoinsIcon class="zj-icon" aria-hidden="true" /></template>
                        {{ t('fantasy.ledger.record') }}{{ amount ? ' +' + priceText(amount) : '' }}
                    </Button>
                </div>
            </form>
        </Dialog>
    </SurfacePanel>
</template>

<style scoped>
.earnings-item-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 30px;
    height: 30px;
}
.earnings-item-icon img {
    object-fit: contain;
}
.earnings-dialog-form .earnings-fields.price-fields {
    margin-block: 14px;
    align-items: end;
    grid-template-columns: minmax(0, 1.8fr) minmax(0, 1fr);
}
.price-fields > :only-child,
.price-fields:has(> :nth-child(3)) > :first-child {
    grid-column: 1 / -1;
}
.price-fields :deep(.zj-field-control) {
    min-block-size: 48px;
    text-align: center;
}
.price-fields :deep(.zj-field-label) {
    text-align: center;
}
.price-actions {
    justify-content: flex-end;
}
.price-actions > :first-child {
    margin-inline-end: auto;
}
</style>
