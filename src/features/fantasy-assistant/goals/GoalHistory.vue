<script setup lang="ts">
import { computed } from 'vue'

import type { GoalRecord } from '../../../contracts/goals'
import { formatDateKey, t } from '../../../localization'
import { IconButton, vTooltip } from '../../../ui'
import { TrashIcon } from '../../../ui/icons'
import { adjustmentBalances, formatHundredths } from './progress'

const props = defineProps<{ record: GoalRecord }>()
const emit = defineEmits<{ remove: [id: string] }>()
const rows = computed(() => adjustmentBalances(props.record))
</script>

<template>
    <div v-if="record.draft.kind === 'manual'" class="history">
        <p>
            {{
                t('fantasy.goals.sum', { amount: formatHundredths(record.progressHundredths), unit: record.draft.unit })
            }}
        </p>
        <span v-if="!rows.length">{{ t('fantasy.goals.noLogs') }}</span>
        <div v-for="(row, index) in rows" :key="row.id" class="log">
            <div>
                <span
                    >{{ row.deltaHundredths > 0 ? '+' : '' }}{{ formatHundredths(row.deltaHundredths) }}
                    {{ record.draft.unit }}</span
                >
                <small v-if="row.occurredOn">{{ formatDateKey(row.occurredOn) }}</small>
                <p v-if="row.note">{{ row.note }}</p>
            </div>
            <small>{{
                t('fantasy.goals.sum', { amount: formatHundredths(row.balance), unit: record.draft.unit })
            }}</small>
            <IconButton
                v-tooltip="t('fantasy.goals.deleteLog')"
                size="sm"
                :icon="TrashIcon"
                :label="t('fantasy.goals.removeLog', { n: index + 1 })"
                @click="emit('remove', row.id)"
            />
        </div>
    </div>
</template>

<style scoped>
.history {
    display: grid;
    gap: 10px;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.log {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto) auto;
    gap: 10px;
    align-items: center;
    padding: 10px;
    background: var(--zj-panel-quiet-background);
    border-radius: var(--zj-radius);
}
p {
    margin: 0;
}
small,
.log p {
    display: block;
    font-size: var(--zj-text-control, 13px);
    color: var(--zj-muted);
}
</style>
