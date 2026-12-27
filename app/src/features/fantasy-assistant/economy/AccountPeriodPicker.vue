<script setup lang="ts">
import { computed } from 'vue'
import type { HistoryPeriod } from './account-dashboard'
import { t } from '../../../localization'
import { DateTimeField, SegmentedControl } from '../../../ui'

const month = defineModel<string>('month', { required: true })
const period = defineModel<HistoryPeriod>('period', { required: true })
const choices = computed(() => [
    { value: 'month', label: t('fantasy.accounts.oneMonth') },
    { value: 'week', label: t('fantasy.accounts.week') },
    { value: 'threeMonths', label: t('fantasy.accounts.threeMonths') },
    { value: 'all', label: t('fantasy.accounts.allTime') },
])
</script>

<template>
    <div class="period">
        <div class="month">
            <DateTimeField
                v-model="month"
                type="month"
                :label="t('fantasy.accounts.month')"
                :disabled="period === 'all' || period === 'week'"
            />
        </div>
        <SegmentedControl v-model="period" :label="t('fantasy.accounts.period')" :options="choices" />
    </div>
</template>

<style scoped>
.period {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
.month {
    width: 174px;
}
.month :deep(.zj-field-control) {
    min-block-size: var(--zj-control-height);
}
.month :deep(.zj-field-label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
}
</style>
