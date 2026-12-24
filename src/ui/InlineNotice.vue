<script setup lang="ts">
import { CircleCheckIcon, CircleCloseIcon, InfoIcon, RecentIcon, WarningIcon } from './icons'

import type { StatusTone } from './types'

withDefaults(defineProps<{ tone?: StatusTone }>(), { tone: 'neutral' })
const icons = {
    neutral: InfoIcon,
    success: CircleCheckIcon,
    pending: RecentIcon,
    warning: WarningIcon,
    danger: CircleCloseIcon,
}
</script>

<template>
    <div class="inline-notice" :class="`is-${tone}`">
        <component :is="icons[tone]" class="zj-icon notice-icon" aria-hidden="true" />
        <div class="notice-content"><slot /></div>
        <div v-if="$slots.actions" class="notice-actions"><slot name="actions" /></div>
    </div>
</template>

<style scoped>
.inline-notice {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    gap: 6px 8px;
    padding: 8px 10px;
    border: 1px solid var(--zj-border, #34423929);
    border-radius: var(--zj-control-radius-inner, 7px);
    background: color-mix(
        in srgb,
        var(--_notice-surface, var(--zj-status-neutral-surface, #edf0ee)) 28%,
        var(--zj-surface, #a8a8a8)
    );
    color: color-mix(in srgb, var(--_notice-ink, var(--zj-status-neutral-ink, #464e4a)) 82%, var(--zj-ink, #101011));
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.5;
}
.is-success {
    --_notice-surface: var(--zj-status-success-surface, #e1eee6);
    --_notice-ink: var(--zj-status-success-ink, #28513a);
}
.is-pending {
    --_notice-surface: var(--zj-status-pending-surface, #e8edcd);
    --_notice-ink: var(--zj-status-pending-ink, #3c4b1f);
}
.is-warning {
    --_notice-surface: var(--zj-status-warning-surface, #f4e9d6);
    --_notice-ink: var(--zj-status-warning-ink, #654519);
}
.is-danger {
    --_notice-surface: var(--zj-status-danger-surface, #f4e1e2);
    --_notice-ink: var(--zj-status-danger-ink, #722e39);
}
.notice-icon {
    --zj-icon-accent: initial;
    inline-size: 15px;
    block-size: 15px;
    margin-block-start: 2px;
}
.notice-content {
    overflow-wrap: anywhere;
}
.notice-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    grid-column: 2;
}
</style>
