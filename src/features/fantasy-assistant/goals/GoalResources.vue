<script setup lang="ts">
import { t } from '../../../localization'
import { Button } from '../../../ui'
import { resourceIcons } from './goal-icons'
import { resourceAmount, resourceKeys, resourceNumber, summaryKeys, type Estimate } from './goal-resources'

defineProps<{ estimate: Estimate; compact?: boolean; before?: Estimate; inline?: boolean }>()
const emit = defineEmits<{ details: [] }>()
</script>

<template>
    <div class="resources" :class="{ compact, inline }">
        <component
            :is="compact ? Button : 'div'"
            v-for="key in compact
                ? summaryKeys
                : resourceKeys.filter((key) => estimate.totals[key] || before?.totals[key])"
            :key="key"
            class="resource"
            :class="{ stat: compact }"
            v-bind="compact ? { variant: 'ghost', 'aria-haspopup': 'dialog', onClick: () => emit('details') } : {}"
        >
            <img class="resource-icon" :src="resourceIcons[key]" alt="" />
            <span>{{ t(`fantasy.goals.resource.${key}`) }}</span>
            <span class="amount" :class="{ money: key === 'money' }">
                <span
                    v-if="before && before.totals[key] !== estimate.totals[key]"
                    class="before"
                    :title="resourceNumber(before.totals[key])"
                    >{{ resourceAmount(key, before.totals[key]) }} →
                </span>
                <span :title="resourceNumber(estimate.totals[key])">{{
                    resourceAmount(key, estimate.totals[key], compact || inline)
                }}</span>
            </span>
        </component>
    </div>
</template>

<style scoped>
.resources {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 115px), 1fr));
    gap: 8px;
}
.resource {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 3px 8px;
    align-items: center;
    text-align: start;
    padding: 6px;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.resource-icon {
    grid-row: span 2;
    inline-size: 26px;
    block-size: 26px;
}
.amount {
    overflow-wrap: anywhere;
    font-size: var(--zj-text-section);
    font-variant-numeric: tabular-nums;
    color: var(--zj-ink);
}
.amount.money {
    color: var(--zj-status-warning-ink);
}
.before {
    font-size: var(--zj-text-control);
    color: var(--zj-muted);
}
.inline {
    display: flex;
    flex-wrap: wrap;
    gap: 3px 8px;
}
.inline .resource {
    padding: 0;
    gap: 3px;
}
.inline .resource-icon {
    grid-row: auto;
    inline-size: 17px;
    block-size: 17px;
}
.inline .resource > span:first-of-type {
    position: absolute;
    clip-path: inset(50%);
}
.inline .amount {
    font-size: var(--zj-text-caption);
}
.inline .resource:nth-child(n + 3) {
    display: none;
}
@container card (min-width: 300px) {
    .inline .resource:nth-child(3) {
        display: grid;
    }
}
</style>
