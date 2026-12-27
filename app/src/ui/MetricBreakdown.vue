<script setup lang="ts">
import type { MetricBreakdownItem } from './types'

defineProps<{ label: string; items: readonly MetricBreakdownItem[] }>()
</script>

<template>
    <dl class="metric-breakdown" :aria-label="label">
        <div v-for="item in items" :key="item.id" class="metric-line">
            <dt>{{ item.label }}</dt>
            <dd>{{ item.value }}</dd>
        </div>
    </dl>
</template>

<style scoped>
.metric-breakdown {
    margin: 0;
    min-inline-size: 0;
    font-size: var(--zj-text-caption, 12px);
}
.metric-line {
    display: grid;
    grid-template-columns: minmax(0, 1fr) fit-content(55%);
    gap: 4px 12px;
    align-items: baseline;
    padding-block: 7px;
    border-block-start: 1px solid var(--zj-border, #24262522);
}
.metric-line dt {
    color: var(--zj-ui-muted, #47554d);
    overflow-wrap: anywhere;
}
.metric-line dd {
    margin: 0;
    text-align: end;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
    color: var(--zj-ink, #101011);
}
</style>
