<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { EarningsEntry, EarningsStore, PointCardRole } from '../../../contracts/earnings'
import { Button, Checkbox, DateTimeField, Dialog, TextField } from '../../../ui'
import LedgerCoinField from './LedgerCoinField.vue'
import {
    coinUnits,
    parseCoinUnits,
    allocateQuickCoins,
    createEarningsEntry,
    ledgerErrorMessage,
    MAX_EARNINGS_NOTE_LENGTH,
    MAX_SPLIT_ROLES,
    positiveInteger,
    validName,
} from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'
import { coinText } from './ledger-report'
import { t } from '../../../localization'

const props = defineProps<{ store: EarningsStore; entry?: EarningsEntry; roles: readonly PointCardRole[] }>()
const emit = defineEmits<{ corrected: []; reload: [] }>()
const open = defineModel<boolean>('open', { required: true })
const {
    correction: { busy, pending, error },
    restoring,
} = useLedgerWrites(props.store)
const date = ref('')
const note = ref('')
const direction = ref('income')
const name = ref('')
const amount = ref('')
const price = ref('')
const quantity = ref('')
const roleIds = ref<string[]>([])
const locked = computed(() => restoring.value || busy.value || Boolean(pending.value))
const quick = computed(() => pending.value?.quick ?? props.entry?.quick)
const unitCoins = computed(() => parseCoinUnits(price.value) ?? 0)
const total = computed(() => unitCoins.value * (positiveInteger(quantity.value) ?? 0))
const preview = computed(() =>
    quick.value && Number.isSafeInteger(total.value) && total.value >= roleIds.value.length && roleIds.value.length > 1
        ? allocateQuickCoins({ amountCoins: total.value, quick: { ...quick.value, splitRoleIds: roleIds.value } })
        : [],
)
const roleLabel = (id: string) => props.roles.find((role) => role.id === id)?.name ?? id

watch(
    open,
    (value) => {
        const source = pending.value ?? props.entry
        if (!value || !source) return
        if (!pending.value) error.value = ''
        date.value = source.occurredOn
        note.value = source.note
        direction.value = source.direction
        amount.value = coinUnits(source.amountCoins)
        name.value = source.quick?.name ?? ''
        price.value = source.quick ? coinUnits(source.quick.unitCoins) : ''
        quantity.value = source.quick ? String(source.quick.quantity) : ''
        roleIds.value = source.quick?.splitRoleIds?.slice() ?? (source.quick?.roleId ? [source.quick.roleId] : [])
    },
    { immediate: true },
)

function toggleRole(id: string, checked: boolean) {
    roleIds.value = checked ? [...roleIds.value, id] : roleIds.value.filter((value) => value !== id)
}

async function save() {
    if (busy.value || restoring.value) return
    let request = pending.value
    if (!request) {
        const source = props.entry
        if (!source) return
        const result = createEarningsEntry({
            id: source.id,
            occurredOn: date.value,
            direction: direction.value,
            amountCoinsText: String(quick.value ? total.value : (parseCoinUnits(amount.value) ?? '')),
            note: note.value,
        })
        if ('error' in result) {
            error.value = t('fantasy.ledger.checkEditFields')
            return
        }
        if (quick.value && (!validName(name.value.trim()) || roleIds.value.length > total.value)) {
            error.value = t('fantasy.ledger.shareInvalid')
            return
        }
        const ids = roleIds.value
        const allocation = ids.length > 1 ? { splitRoleIds: ids.slice() } : ids.length === 1 ? { roleId: ids[0] } : {}
        request = {
            ...result.entry,
            revision: source.revision ?? 0,
            ...(quick.value && {
                quick: {
                    name: name.value.trim(),
                    unitCoins: unitCoins.value,
                    quantity: Number(quantity.value),
                    ...allocation,
                },
            }),
        }
        pending.value = request
    }
    error.value = ''
    busy.value = true
    try {
        await props.store.correctEntry(request)
        pending.value = undefined
        open.value = false
        emit('corrected')
    } catch (cause) {
        if (cause === 'entry-conflict') {
            pending.value = undefined
            open.value = false
            emit('reload')
        } else {
            const known = ledgerErrorMessage(cause)
            if (known) pending.value = undefined
            error.value = known || t('fantasy.ledger.editUnconfirmed')
        }
    } finally {
        busy.value = false
    }
}

function abandon() {
    pending.value = undefined
    open.value = false
    emit('reload')
}
</script>

<template>
    <Dialog
        :close-label="t('common.closeDialog')"
        v-model:open="open"
        :title="t('fantasy.ledger.correct')"
        :description="t('fantasy.ledger.correctHint')"
        :dismissible="!locked"
    >
        <form v-if="open" class="earnings-form earnings-correction" @submit.prevent="save">
            <fieldset class="earnings-fields" :disabled="locked">
                <DateTimeField :label="t('fantasy.ledger.occurred')" v-model="date" type="date" required autofocus />
                <span v-if="direction === 'expense'">{{ t('fantasy.ledger.expenseLabel') }}</span>
                <template v-if="quick">
                    <TextField v-model="name" :label="t('fantasy.ledger.name')" maxlength="60" required />
                    <LedgerCoinField v-model="price" :label="t('fantasy.ledger.priceField')" required />
                    <TextField v-model="quantity" :label="t('fantasy.ledger.count')" inputmode="numeric" required />
                    <details v-if="roles.length">
                        <summary>{{ t('fantasy.ledger.assigned', { n: roleIds.length }) }}</summary>
                        <div class="earnings-actions">
                            <Checkbox
                                v-for="role in roles"
                                :key="role.id"
                                :label="role.name"
                                :model-value="roleIds.includes(role.id)"
                                :disabled="
                                    (role.unavailable || roleIds.length >= MAX_SPLIT_ROLES) &&
                                    !roleIds.includes(role.id)
                                "
                                @update:model-value="toggleRole(role.id, $event)"
                            />
                        </div>
                    </details>
                    <p v-if="preview.length">
                        {{
                            preview
                                .map((share) =>
                                    t('fantasy.ledger.shareLine', {
                                        name: roleLabel(share.id),
                                        amount: coinText(share.amountCoins),
                                    }),
                                )
                                .join(' · ')
                        }}
                    </p>
                </template>
                <template v-else>
                    <LedgerCoinField v-model="amount" :label="t('fantasy.ledger.amountField')" required />
                </template>
                <TextField v-model="note" :label="t('fantasy.ledger.comment')" :maxlength="MAX_EARNINGS_NOTE_LENGTH" />
            </fieldset>
            <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
            <div class="earnings-actions">
                <Button variant="primary" type="submit" :loading="busy" :disabled="restoring">{{
                    pending ? t('fantasy.ledger.retryEdit') : t('fantasy.ledger.saveEdit')
                }}</Button>
                <Button v-if="pending" :disabled="busy" @click="abandon">{{ t('fantasy.ledger.checkEdit') }}</Button>
            </div>
        </form>
    </Dialog>
</template>

<style scoped>
.earnings-correction fieldset {
    min-inline-size: 0;
    border: 0;
    padding: 0;
    margin: 0;
}
.earnings-correction details,
.earnings-correction p {
    grid-column: 1 / -1;
    overflow-wrap: anywhere;
}
</style>
