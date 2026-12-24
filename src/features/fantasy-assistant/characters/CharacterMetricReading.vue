<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'

const props = defineProps<{ name: string; value?: string | number; icon?: string; singleLine?: boolean }>()
const emit = defineEmits<{ edit: [] }>()
const missing = computed(() => props.value == null)
</script>

<template>
    <button
        type="button"
        class="reading"
        :class="{ 'single-line': singleLine }"
        aria-haspopup="dialog"
        :aria-label="t('fantasy.metrics.edit', { name, value: value ?? t('fantasy.metrics.missing') })"
        @click="emit('edit')"
    >
        <img v-if="icon" :src="icon" alt="" width="25" height="25" />
        <span class="metric-name" :title="name">{{ name }}</span>
        <span class="value" :class="{ missing }">{{ value ?? '—' }}</span>
    </button>
</template>

<style scoped>
.reading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px var(--_reading-gap, 7px);
    min-inline-size: 0;
    min-block-size: var(--_reading-height, 35px);
    padding: var(--_reading-padding-block, 5px) 8px;
    border: 0;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
    box-shadow: var(--zj-rule);
    color: var(--zj-ink);
    font-size: var(--_reading-font-size, 13px);
    line-height: var(--_reading-line-height, normal);
    text-align: start;
    overflow-wrap: anywhere;
    transition:
        background-color var(--zj-motion-fast),
        box-shadow var(--zj-motion-fast);
}
.reading img {
    flex: none;
    border-radius: 5px;
}
.reading:is(:hover, :focus-visible) {
    background: var(--zj-menu-hover);
    box-shadow: var(--zj-button-secondary-shadow);
}
.reading:active {
    box-shadow: var(--zj-inset-shadow);
}
.reading:focus-visible {
    outline: 2px solid var(--zj-focus);
}
.metric-name {
    min-inline-size: 0;
}
.single-line {
    flex-wrap: nowrap;
}
.single-line .metric-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.single-line .value {
    flex: none;
}
.value {
    min-inline-size: 3.6em;
    margin-inline-start: auto;
    padding: 1px 6px;
    border-radius: var(--zj-radius);
    background: var(--zj-button-secondary-surface);
    box-shadow: var(--zj-button-secondary-shadow);
    color: var(--zj-focus);
    font-size: calc(1em + 2px);
    text-align: center;
    font-variant-numeric: tabular-nums;
}
.missing {
    color: var(--zj-muted);
    font-size: var(--zj-text-control, 13px);
}
@media (prefers-reduced-motion: reduce) {
    .reading {
        transition: none;
    }
}
</style>
