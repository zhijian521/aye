<script setup lang="ts">
import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from './icons'

import StatusBadge from './StatusBadge.vue'
import type { MetricComparison } from './types'

withDefaults(
    defineProps<{
        label: string
        value: string | number
        change?: string
        unit?: string
        comparison?: MetricComparison
        variant?: 'card' | 'plain'
    }>(),
    { variant: 'card' },
)
const indicators = { up: ArrowUpIcon, down: ArrowDownIcon, flat: MinusIcon }
</script>

<template>
    <section
        class="metric-card"
        :class="{ 'is-plain': variant === 'plain', 'has-comparison': comparison }"
        :aria-label="label"
    >
        <div class="metric-label">{{ label }}</div>
        <div class="metric-summary">
            <strong>{{ value }}</strong>
            <span v-if="unit" class="metric-unit">{{ unit }}</span>
            <span v-if="change && !comparison" class="metric-change"
                ><ArrowUpIcon class="zj-icon" aria-hidden="true" />{{ change }}</span
            >
            <slot name="summary" />
        </div>
        <div v-if="comparison" class="metric-comparison">
            <StatusBadge :tone="comparison.tone">
                <template #icon
                    ><component :is="indicators[comparison.direction]" class="zj-icon" aria-hidden="true"
                /></template>
                {{ comparison.value }}
            </StatusBadge>
            <span>{{ comparison.baseline }}</span>
        </div>
    </section>
</template>

<style scoped>
.metric-card {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 122px;
    padding: 11px 12px 2.5px;
    border: 1px solid #f9fdf83b;
    border-color: #f6fbf77d #eef4ef23 #eff5ef3d #f5faf44e;
    border-radius: 9px;
    background: var(
        --zj-metric-surface,
        linear-gradient(180deg, #e9eeea12, transparent 28%, #3539360d 94%, #eef3ef10),
        linear-gradient(108deg, #cad5cf4c, #edf3ef12)
    );
    box-shadow:
        inset 0 1px 1px #f5faf73c,
        inset 0 3px 3px -2px #252c2742,
        inset 1px 0 2px #ffffff1b,
        0 -1px 1px #3e48401a,
        0 5px 12px #24242412;
}
.metric-label {
    font-size: var(--zj-text-subtitle, 16px);
    letter-spacing: -0.3px;
}
.metric-summary {
    display: flex;
    gap: 5px;
    margin-left: -2px;
    align-items: baseline;
}
.metric-summary strong {
    font-family: var(--zj-metric-font, var(--zj-font, sans-serif));
    font-size: clamp(42px, 8vw, 65px);
    line-height: 0.92;
    font-weight: 400;
    color: var(--zj-display-ink, #383a39);
    letter-spacing: -2px;
}
.metric-change {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    transform: translateY(-8px);
    padding: 6px 9px;
    border-radius: 7px;
    color: #bee5d3;
    background: #59685f2b;
    font-size: var(--zj-text-caption, 12px);
    letter-spacing: -0.2px;
}
.metric-unit,
.metric-comparison {
    color: var(--zj-ui-muted, #47554d);
    font-size: var(--zj-text-caption, 12px);
}
.has-comparison {
    height: auto;
    min-block-size: 122px;
    gap: 6px;
    padding-block-end: 11px;
}
.has-comparison .metric-summary,
.is-plain .metric-summary {
    flex-wrap: wrap;
    margin: 0;
    overflow-wrap: anywhere;
}
.metric-comparison {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px 8px;
    overflow-wrap: anywhere;
}
.metric-card.is-plain {
    justify-content: start;
    row-gap: 6px;
    height: auto;
    min-block-size: 0;
    padding: 0;
    border: 0;
    background: none;
    box-shadow: none;
}
.is-plain .metric-label {
    color: var(--zj-ui-muted, #47554d);
    font-size: var(--zj-text-caption, 12px);
    letter-spacing: 0;
}
.is-plain .metric-summary strong {
    color: var(--zj-metric-plain-ink, #1b2921);
    font-size: var(--zj-metric-number-size, 44px);
    line-height: 1;
    font-variant-numeric: tabular-nums;
}
.metric-change .zj-icon {
    width: 11px;
    height: 11px;
    --zj-icon-stroke-width: 2.25;
}
</style>
