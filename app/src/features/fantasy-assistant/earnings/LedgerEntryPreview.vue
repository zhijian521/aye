<script setup lang="ts">
import { computed } from 'vue'

import type { EarningsEntry } from '../../../contracts/earnings'
import { t } from '../../../localization'
import MarketIcon from '../economy/MarketIcon.vue'
import { allocateQuickCoins } from './earnings-ledger'
import { coinText, recordedTime } from './ledger-report'

const props = defineProps<{ entry: EarningsEntry; names: ReadonlyMap<string, string>; selectedRole?: string }>()
const shares = computed(() => allocateQuickCoins(props.entry))
</script>

<template>
    <div class="entry-detail">
        <div class="entry-overview">
            <MarketIcon :name="entry.quick?.name || entry.note" />
            <div>
                <span
                    >{{ entry.quick?.name || entry.note || t('fantasy.ledger.note') }}
                    <template v-if="entry.quick">×{{ entry.quick.quantity }}</template></span
                >
                <small>{{ entry.occurredOn }} {{ recordedTime(entry) }}</small>
            </div>
            <div class="entry-total">
                <span :class="entry.direction === 'income' ? 'positive' : 'negative'"
                    >{{ entry.direction === 'income' ? '+' : '−' }}{{ coinText(entry.amountCoins) }}</span
                >
                <small v-if="entry.quick">{{
                    t('fantasy.ledger.perItem', { amount: coinText(entry.quick.unitCoins) })
                }}</small>
            </div>
        </div>
        <div v-if="shares.length" class="entry-shares">
            <span v-for="share in shares" :key="share.id" :class="{ selected: selectedRole === share.id }">
                {{
                    t('fantasy.ledger.shareLine', {
                        name: names.get(share.id) ?? share.id,
                        amount: coinText(share.amountCoins),
                    })
                }}
            </span>
        </div>
        <small v-else>{{ t('fantasy.ledger.unknown') }}</small>
        <p v-if="entry.quick && entry.note">{{ entry.note }}</p>
    </div>
</template>

<style scoped>
.entry-detail {
    --art-size: 38px;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
}
.entry-overview {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) minmax(0, auto);
    align-items: center;
    gap: 12px;
    background: var(--zj-control-track);
    border-radius: var(--zj-radius);
    padding: 14px;
}
.entry-total {
    text-align: end;
}
.entry-detail small {
    display: block;
    margin-top: 5px;
    color: var(--zj-muted);
}
.entry-shares {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    margin-block-start: 10px;
    gap: 4px 10px;
    font-size: var(--zj-text-control);
}
.entry-shares span {
    padding: 5px 8px;
    border-radius: var(--zj-radius);
}
.entry-shares .selected {
    background: var(--zj-accent);
}
</style>
