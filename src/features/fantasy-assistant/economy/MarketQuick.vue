<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'

import type { EarningsEntry, EarningsStore, PointCardRole } from '../../../contracts/earnings'
import type { PricePoint } from '../../../contracts/economy'
import { t } from '../../../localization'
import { paginationLabels } from '../../../localization/pagination'
import { Button, Dialog, IconButton, Pagination, SelectField, SurfacePanel, TextField } from '../../../ui'
import { MinusIcon, PlusIcon } from '../../../ui/icons'
import { createEarningsEntry, ledgerErrorMessage, positiveInteger, today } from '../earnings/earnings-ledger'
import { ledgerRoles } from '../earnings/role-links'
import { useLedgerWrites } from '../earnings/ledger-writes'
import { marketAmount } from './market'
import MarketIcon from './MarketIcon.vue'

const props = defineProps<{ ledger: EarningsStore; quote?: PricePoint; iconId?: string }>()
const emit = defineEmits<{ saved: [entry: EarningsEntry] }>()
const open = defineModel<boolean>('open', { required: true })
const { quick, restoring } = useLedgerWrites(props.ledger)
const { pending, busy, error } = quick
const locked = computed(() => !!pending.value || busy.value || restoring.value)
const price = ref(String(props.quote?.amount ?? ''))
const quantity = ref('1')
const direction = ref('income')
const roleId = ref('')
const roles = shallowRef<readonly PointCardRole[]>([])
const receipts = shallowRef<readonly EarningsEntry[]>([])
const loading = ref(true)
const loadError = ref(false)
const page = ref(1)
const size = 8
const pages = computed(() => Math.ceil(receipts.value.length / size))
const visible = computed(() => receipts.value.slice((page.value - 1) * size, page.value * size))
const total = computed(() => (positiveInteger(price.value) ?? 0) * (positiveInteger(quantity.value) ?? 0))
const valid = computed(() => total.value > 0 && Number.isSafeInteger(total.value))
const roleOptions = computed(() => [
    { value: '', label: t('fantasy.market.noRole') },
    ...roles.value.filter((r) => !r.unavailable).map((r) => ({ value: r.id, label: r.name })),
])

async function load() {
    loading.value = true
    loadError.value = false
    try {
        const day = today()
        if (props.quote)
            roles.value = ledgerRoles(await props.ledger.listPointCards(day.slice(0, 7)), props.ledger.spaceId)
        else receipts.value = await props.ledger.listQuickEntriesForDay(day)
    } catch {
        loadError.value = true
    } finally {
        loading.value = false
    }
}
void load()

function adjust(delta: number) {
    quantity.value = String(Math.max(1, (positiveInteger(quantity.value) ?? 0) + delta))
}

async function submit() {
    const point = props.quote
    if (!point || busy.value || restoring.value) return
    let entry = pending.value?.entry
    if (pending.value && !entry) return
    if (!entry) {
        const result = createEarningsEntry({
            id: crypto.randomUUID(),
            occurredOn: today(),
            direction: direction.value,
            amountCoinsText: String(total.value),
            note: point.server,
        })
        if ('error' in result || !valid.value) {
            error.value = t('fantasy.market.invalidTotal')
            return
        }
        entry = {
            ...result.entry,
            recordedAt: Date.now(),
            quick: {
                name: point.name,
                quantity: Number(quantity.value),
                unitCoins: Number(price.value),
                ...(roleId.value ? { roleId: roleId.value } : {}),
            },
        }
        pending.value = { entry }
    }
    error.value = ''
    busy.value = true
    try {
        await props.ledger.saveEntry(entry)
        pending.value = undefined
        open.value = false
        emit('saved', entry)
    } catch (cause) {
        const reason = ledgerErrorMessage(cause)
        if (reason) pending.value = undefined
        error.value = reason || t('fantasy.market.unknown')
    } finally {
        busy.value = false
    }
}

function cancel() {
    pending.value = undefined
    error.value = ''
    open.value = false
}
</script>

<template>
    <Dialog
        v-model:open="open"
        class="quick-dialog"
        :dismissible="!quote || !locked"
        size="lg"
        :title="t(quote ? 'fantasy.market.toLedger' : 'fantasy.market.receipts')"
        :close-label="t('common.closeDialog')"
        :description="quote ? [quote.name, quote.server, quote.day].join(' · ') : today()"
    >
        <template v-if="quote" #icon><MarketIcon :name="quote.name" :icon-id="iconId" /></template>
        <p v-if="loadError" role="alert">
            {{ t('fantasy.market.loadError') }} <Button size="sm" @click="load">{{ t('common.retry') }}</Button>
        </p>
        <form v-if="quote" @submit.prevent="submit">
            <fieldset :disabled="locked">
                <TextField
                    v-model="price"
                    presentation="large"
                    :label="t('fantasy.market.tradePrice')"
                    inputmode="numeric"
                    required
                />
                <div class="quantity">
                    <IconButton
                        :icon="MinusIcon"
                        :label="t('fantasy.market.less')"
                        variant="secondary"
                        @click="adjust(-1)"
                    />
                    <TextField
                        v-model="quantity"
                        :label="t('fantasy.market.qty')"
                        presentation="large"
                        inputmode="numeric"
                        autofocus
                        required
                    />
                    <IconButton
                        :icon="PlusIcon"
                        :label="t('fantasy.market.more')"
                        variant="secondary"
                        @click="adjust(1)"
                    />
                </div>
                <SelectField
                    v-model="direction"
                    :label="t('fantasy.market.direction')"
                    :options="[
                        { value: 'income', label: t('fantasy.market.income') },
                        { value: 'expense', label: t('fantasy.market.expense') },
                    ]"
                />
                <SelectField
                    v-model="roleId"
                    :label="t('fantasy.market.role')"
                    :options="roleOptions"
                    :disabled="loading"
                />
                <SurfacePanel class="total" variant="quiet">
                    <span>{{ t(direction === 'income' ? 'fantasy.market.income' : 'fantasy.market.expense') }}</span>
                    <output>{{ valid ? marketAmount(total, 'coin') : '—' }}</output>
                </SurfacePanel>
            </fieldset>
            <p v-if="error" role="alert">{{ error }}</p>
            <div class="tools">
                <Button :disabled="busy" @click="cancel">{{
                    t(pending ? 'fantasy.market.checkLedger' : 'common.cancel')
                }}</Button>
                <Button type="submit" variant="primary" :loading="busy" :disabled="restoring">{{
                    t(pending ? 'fantasy.market.retry' : 'fantasy.market.post')
                }}</Button>
            </div>
        </form>
        <template v-else-if="!loadError">
            <p v-if="loading">{{ t('fantasy.market.loading') }}</p>
            <p v-else-if="!visible.length">{{ t('fantasy.market.noReceipts') }}</p>
            <ul v-else>
                <li v-for="entry in visible" :key="entry.id">
                    <template v-if="entry.quick">
                        <MarketIcon :name="entry.quick.name" />
                        <span
                            >{{ entry.quick.name
                            }}<small
                                >{{ marketAmount(entry.quick.unitCoins, 'coin') }} × {{ entry.quick.quantity }}</small
                            ></span
                        >
                        <span
                            >{{ entry.direction === 'income' ? '+' : '−'
                            }}{{ marketAmount(entry.amountCoins, 'coin') }}</span
                        >
                    </template>
                </li>
            </ul>
            <Pagination
                v-if="pages > 1"
                v-model="page"
                :page-count="pages"
                size="sm"
                :label="t('fantasy.market.receipts')"
                v-bind="paginationLabels"
            />
        </template>
    </Dialog>
</template>

<style scoped>
.quick-dialog.is-lg {
    --_dialog-width: 35rem;
}
fieldset {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    border: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
}
.tools,
.quantity,
.total,
li {
    display: flex;
    align-items: center;
    gap: 8px;
}
.quantity {
    align-items: end;
}
.quantity button {
    margin-bottom: 7px;
}
.total {
    grid-column: 1 / -1;
    justify-content: space-between;
    padding: 12px;
}
output {
    font-size: var(--zj-text-heading);
}
.tools {
    margin-top: 14px;
    flex-wrap: wrap;
}
.tools > :first-child {
    margin-inline-end: auto;
}
ul {
    list-style: none;
    margin: 0 0 12px;
    padding: 0;
}
li {
    border-bottom: 1px solid var(--zj-border);
    padding: 8px 0;
    overflow-wrap: anywhere;
}
li span:last-child {
    margin-inline-start: auto;
}
small {
    display: block;
    color: var(--zj-muted);
}
[role='alert'] {
    color: var(--zj-status-danger-ink);
}
</style>
