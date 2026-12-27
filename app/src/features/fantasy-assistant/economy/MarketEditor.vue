<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import type { Currency, EconomyStore, MarketItem, PricePoint } from '../../../contracts/economy'
import type { EarningsStore, QuickItem } from '../../../contracts/earnings'
import { t } from '../../../localization'
import { Button, Checkbox, DateTimeField, Dialog, SelectField, TextField } from '../../../ui'
import { fixedCatalog } from '../quick-catalog'
import { isCalendarDay, today, validName } from '../earnings/earnings-ledger'
import { useLedgerWrites } from '../earnings/ledger-writes'
import { currencyOptions, marketAmount, marketKey, marketLabel, type MarketSeries } from './market'
import { parseMoney, yuanInput } from './money'
import { findMarketIcons, marketIcon } from './market-icons'
import MarketChoiceField from './MarketChoiceField.vue'
import MarketIcon from './MarketIcon.vue'
import MarketIconPicker from './MarketIconPicker.vue'

export interface MarketAction {
    mode: 'create' | 'record' | 'correct' | 'delete' | 'icon' | 'forget'
    row?: MarketSeries
    point?: PricePoint
}
const props = defineProps<{
    action: MarketAction
    groups: Map<string, MarketSeries>
    store: EconomyStore
    ledger: EarningsStore
    server: string
    servers: string[]
    currency: string
}>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ saved: [item: MarketItem, pin: boolean]; refresh: [] }>()
const { mode, row, point } = props.action
const initial = row?.item
const picking = ref(false)
const name = ref(initial?.name ?? '')
const selected = computed(() => marketIcon(name.value, iconId.value))
const category = ref(initial?.category ?? '')
const iconId = ref(initial?.iconId ?? '')
const server = ref(initial?.server ?? (props.server || (props.servers.length === 1 ? props.servers[0] : '')))
const currency = ref<Currency>(initial?.currency ?? (props.currency === 'cny' ? 'cny' : 'coin'))
const day = ref(point?.day ?? today())
const initialPrice = point?.amount ?? row?.latest?.amount
const amount = ref(initialPrice ? (currency.value === 'coin' ? String(initialPrice) : yuanInput(initialPrice)) : '')
const note = ref(point?.note ?? '')
const pinned = ref(false)
const updateFixed = ref(false)
const writes = useLedgerWrites(props.ledger)
const presets = shallowRef<readonly QuickItem[]>()
const presetsFailed = ref(false)
const error = ref('')
const saving = ref(false)
const pending = shallowRef<() => Promise<void>>()
const locked = computed(() => saving.value || !!pending.value)
const id = useId()
const adding = mode === 'create'
const pricing = adding || mode === 'record' || mode === 'correct'
const removing = mode === 'delete' || mode === 'forget'
const title = computed(() => t(`fantasy.market.${mode}Title`))
const item = computed<MarketItem>(() => ({
    name: name.value.trim(),
    category: category.value.trim(),
    server: server.value.trim(),
    currency: currency.value,
    iconId: iconId.value,
}))
const amountValue = computed(() => parseMoney(amount.value, currency.value))
const difference = computed(() => {
    if (mode !== 'record' || !row?.latest || !amountValue.value) return ''
    if (day.value < row.latest.day) return t('fantasy.market.backfill')
    const delta = amountValue.value - row.latest.amount
    return delta ? (delta > 0 ? '+' : '') + marketAmount(delta, currency.value) : ''
})
const categories = computed(() => [
    ...new Set([
        '物品',
        '珍宝 · 五宝',
        '养成',
        '宝石',
        '装备 · 材料',
        '装备 · 武器',
        '装备 · 防具',
        '装备 · 灵饰',
        '召唤兽',
        '召唤兽 · 物品',
        '召唤兽 · 技能',
        '其他',
        ...[...props.groups.values()].map((g) => g.item.category),
    ]),
])
const suggestions = computed(() => {
    const term = name.value.trim()
    if (!term || marketIcon(term)) return []
    return findMarketIcons(term)
        .filter((icon) => icon.name.includes(term))
        .slice(0, 5)
})
const preset = computed(() => presets.value?.find((p) => p.name === item.value.name))
const fixedEnabled = computed(
    () =>
        (adding || mode === 'record') &&
        currency.value === 'coin' &&
        validName(item.value.name) &&
        !!amountValue.value &&
        day.value === today(),
)
const fixedLabel = computed(
    () => t('fantasy.market.fixed') + (preset.value ? ' · ' + marketAmount(preset.value.unitCoins, 'coin') : ''),
)
if (adding || mode === 'record') {
    props.ledger
        .listQuickItems()
        .then((items) => {
            presets.value = items
        })
        .catch(() => {
            presetsFailed.value = true
        })
}

const autoCategory = ref(true)
watch(
    name,
    (value) => {
        if (!adding) return
        const match = marketIcon(value)
        if (autoCategory.value) category.value = match?.category ?? (value.trim() ? '其他' : '')
    },
    { flush: 'sync' },
)
watch([name, fixedEnabled, server], () => {
    updateFixed.value = false
})

function prepare() {
    const current = item.value
    if (!current.name || !current.category || !current.server) {
        error.value = t('fantasy.market.required')
        return
    }
    if (adding && props.groups.has(marketKey(current))) {
        error.value = t('fantasy.market.duplicate')
        return
    }
    const store = props.store
    if (mode === 'forget' || mode === 'icon' || (adding && !amount.value.trim())) {
        return () => store.saveMarketItem(current, initial, mode === 'forget')
    }
    if (mode === 'delete' && point) return () => store.removePrice(point.id, point)
    if (!amountValue.value || !isCalendarDay(day.value) || day.value > today()) {
        error.value = t('fantasy.market.invalid')
        return
    }
    const next: PricePoint = {
        id: point?.id ?? crypto.randomUUID(),
        day: day.value,
        name: current.name,
        category: current.category,
        server: current.server,
        currency: current.currency,
        amount: amountValue.value,
        note: note.value.trim(),
        ...(!point ? { time: new Date().toTimeString().slice(0, 5) } : point.time ? { time: point.time } : {}),
    }
    if (point) return () => store.correctPrice(point, next)
    const sync = updateFixed.value && fixedEnabled.value
    if (sync && (!presets.value || writes.quick.pending.value || writes.restoring.value)) {
        error.value = t('fantasy.market.ledgerBusy')
        return
    }
    const fixed = sync
        ? {
              id: preset.value?.id ?? fixedCatalog.find((p) => p.name === current.name)?.id ?? crypto.randomUUID(),
              previous: preset.value?.unitCoins,
          }
        : undefined
    return () => store.recordPrice(next, adding ? current : undefined, fixed)
}

async function submit() {
    if (saving.value) return
    error.value = ''
    const task = pending.value ?? prepare()
    if (!task) return
    pending.value = task
    saving.value = true
    try {
        await task()
        pending.value = undefined
        open.value = false
        emit('saved', item.value, pinned.value)
    } catch (cause) {
        if (cause === 'conflict' || cause === 'invalid-input') {
            pending.value = undefined
            error.value = t(cause === 'conflict' ? 'fantasy.market.conflict' : 'fantasy.market.invalid')
        } else error.value = t('fantasy.market.unknown')
    } finally {
        saving.value = false
    }
}
function cancel() {
    if (pending.value) emit('refresh')
    open.value = false
}
</script>

<template>
    <Dialog
        v-model:open="open"
        class="market-editor"
        :class="{ 'edit-icon': mode === 'icon' }"
        :title="title"
        :close-label="t('common.closeDialog')"
        :description="initial ? initial.name + ' · ' + marketLabel(initial) : undefined"
        size="lg"
        :dismissible="!locked"
    >
        <template v-if="initial" #icon><MarketIcon :name="initial.name" :icon-id="iconId" /></template>
        <form :id="id" @submit.prevent="submit">
            <fieldset :disabled="locked">
                <template v-if="adding">
                    <TextField
                        v-model="name"
                        :label="t('fantasy.market.name')"
                        maxlength="80"
                        required
                        autofocus
                        autocomplete="off"
                    />
                    <Button
                        class="chooser"
                        :aria-label="t('fantasy.market.pickIcon')"
                        aria-haspopup="dialog"
                        @click="picking = true"
                    >
                        <MarketIcon :name="name" :icon-id="iconId" />
                        <span
                            >{{ selected?.name ?? t('fantasy.market.fallback')
                            }}<small>{{ t('fantasy.market.pickIcon') }}</small></span
                        >
                    </Button>
                    <div v-if="suggestions.length" class="suggestions">
                        <Button v-for="icon in suggestions" :key="icon.id" size="sm" @click="name = icon.name">
                            <MarketIcon :name="icon.name" :icon-id="icon.id" />{{ icon.name }}
                        </Button>
                    </div>
                    <MarketChoiceField
                        v-model="category"
                        :label="t('fantasy.market.category')"
                        :add-label="t('fantasy.market.addCategory')"
                        :choices="categories"
                        :maxlength="40"
                        @update:model-value="autoCategory = false"
                    />
                    <MarketChoiceField
                        v-model="server"
                        :label="t('fantasy.market.server')"
                        :add-label="t('fantasy.market.addServer')"
                        :choices="servers"
                        :maxlength="60"
                    />
                </template>
                <MarketIconPicker v-if="mode === 'icon'" v-model="iconId" :name="name" />
                <template v-if="pricing">
                    <TextField
                        v-model="amount"
                        :label="t('fantasy.market.price', { unit: t(`fantasy.market.${currency}`) })"
                        presentation="large"
                        :autofocus="!adding"
                        :placeholder="adding ? t('fantasy.market.optional') : undefined"
                        :inputmode="currency === 'coin' ? 'numeric' : 'decimal'"
                        :required="!adding"
                    />
                    <DateTimeField
                        v-model="day"
                        :label="t('fantasy.market.day')"
                        type="date"
                        :max="today()"
                        presentation="large"
                        required
                    />
                    <SelectField
                        v-if="adding"
                        v-model="currency"
                        :label="t('fantasy.market.currency')"
                        :options="currencyOptions()"
                    />
                    <div :class="{ full: !adding }">
                        <TextField
                            v-model="note"
                            :disabled="adding && !amount.trim()"
                            :label="t('fantasy.market.note')"
                            maxlength="500"
                        />
                    </div>
                    <div v-if="difference && row?.latest" class="comparison">
                        <span>{{ t('fantasy.market.latest') }} {{ marketAmount(row.latest.amount, currency) }}</span>
                        <span>{{ difference }}</span>
                    </div>
                    <div v-if="adding || fixedEnabled" class="options full">
                        <Checkbox v-if="adding" v-model="pinned" :label="t('fantasy.market.pin')" />
                        <template v-if="fixedEnabled">
                            <small v-if="presetsFailed">{{ t('fantasy.market.fixedFailed') }}</small>
                            <Checkbox v-else v-model="updateFixed" :label="fixedLabel" :disabled="!presets" />
                        </template>
                    </div>
                </template>
                <p v-if="mode === 'delete' && point">
                    {{ point.day }} · {{ marketAmount(point.amount, point.currency) }}
                </p>
                <p v-if="removing">{{ t('fantasy.market.deleteHint') }}</p>
            </fieldset>
            <p v-if="error" role="alert">{{ error }}</p>
        </form>
        <Dialog
            v-if="picking"
            v-model:open="picking"
            :title="t('fantasy.market.pickIcon')"
            size="lg"
            :close-label="t('common.closeDialog')"
        >
            <MarketIconPicker v-model="iconId" :name="name" @picked="picking = false" />
        </Dialog>
        <template #footer>
            <Button :disabled="saving" :autofocus="removing" @click="cancel">{{
                t(pending ? 'fantasy.market.abandon' : 'common.cancel')
            }}</Button>
            <Button variant="primary" type="submit" :form="id" :loading="saving">
                {{
                    t(
                        pending
                            ? 'fantasy.market.retry'
                            : removing
                              ? 'common.confirmDelete'
                              : mode === 'icon'
                                ? 'common.save'
                                : 'fantasy.market.submit',
                    )
                }}
            </Button>
        </template>
    </Dialog>
</template>

<style scoped>
.market-editor.is-lg:not(.edit-icon) {
    --_dialog-width: 40rem;
}
.market-editor :deep(.zj-dialog-footer) {
    display: flex;
    justify-content: end;
    gap: 8px;
}
.chooser {
    justify-content: start;
    text-align: start;
    padding: 6px 10px;
    min-inline-size: 0;
}
.chooser small {
    display: block;
    color: var(--zj-muted);
    margin-top: 3px;
}
fieldset {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: end;
    gap: 14px;
    padding: 0;
    margin: 0;
    border: 0;
    min-inline-size: 0;
}
fieldset > :is(p, .full, .comparison, .suggestions, small) {
    grid-column: 1 / -1;
}
p {
    margin: 0;
    overflow-wrap: anywhere;
}
.suggestions,
.comparison {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
}
.options {
    display: flex;
    align-items: center;
    gap: 10px 18px;
    flex-wrap: wrap;
    min-block-size: 35px;
}
.suggestions {
    --art-size: 22px;
}
.suggestions .zj-button {
    padding-inline: 7px;
}
.comparison {
    justify-content: space-between;
    color: var(--zj-muted);
    font-size: var(--zj-text-control);
}
[role='alert'] {
    margin-top: 12px;
    color: var(--zj-status-danger-ink);
}
</style>
