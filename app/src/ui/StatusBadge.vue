<script setup lang="ts">
import type { StatusTone } from './types'

withDefaults(
    defineProps<{
        tone?: StatusTone
        variant?: 'flat' | 'raised'
        dot?: boolean
    }>(),
    { tone: 'neutral', variant: 'flat' },
)
</script>

<template>
    <span class="status-badge" :class="[`is-${tone}`, `is-${variant}`]">
        <slot name="icon"><span v-if="dot" class="status-dot" aria-hidden="true"></span></slot>
        <slot />
    </span>
</template>

<style scoped>
.status-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-block-size: 22px;
    max-inline-size: 100%;
    padding: 2px 8px;
    border-radius: 999px;
    --badge-face: color-mix(
        in srgb,
        var(--_status-surface, var(--zj-status-neutral-surface, #edf0ee)) 45%,
        var(--zj-surface, #a8a8a8)
    );
    background: var(--badge-face);
    color: var(--_status-ink, var(--zj-status-neutral-ink, #464e4a));
    font-size: var(--zj-text-fine, 11px);
    line-height: 1.3;
    overflow-wrap: anywhere;
}
.is-success {
    --_status-surface: var(--zj-status-success-surface, #e1eee6);
    --_status-ink: var(--zj-status-success-ink, #28513a);
}
.is-pending {
    --_status-surface: var(--zj-status-pending-surface, #e8edcd);
    --_status-ink: var(--zj-status-pending-ink, #3c4b1f);
}
.is-warning {
    --_status-surface: var(--zj-status-warning-surface, #f4e9d6);
    --_status-ink: var(--zj-status-warning-ink, #654519);
}
.is-danger {
    --_status-surface: var(--zj-status-danger-surface, #f4e1e2);
    --_status-ink: var(--zj-status-danger-ink, #722e39);
}
.status-dot {
    flex: none;
    inline-size: 6px;
    block-size: 6px;
    border-radius: 50%;
    background: currentColor;
}
.status-badge.is-raised {
    background: linear-gradient(
        to bottom,
        color-mix(in srgb, var(--badge-face) 94%, white),
        var(--badge-face) 60%,
        color-mix(in srgb, var(--badge-face) 92%, black)
    );
    box-shadow:
        inset 0 1px #ffffff55,
        inset 0 -1px #34393744,
        0 1px 1px #20242138;
}
.is-raised .status-dot {
    background: linear-gradient(to bottom, currentColor, color-mix(in srgb, currentColor 66%, var(--badge-face)));
    box-shadow:
        inset 0 1px 2px #161b1878,
        0 1px #ffffff65;
}
.status-badge :slotted(svg) {
    inline-size: 12px;
    block-size: 12px;
    flex: none;
}
@media (forced-colors: active) {
    .status-badge {
        border: 1px solid CanvasText;
    }
    .status-dot {
        border: 1px solid CanvasText;
    }
}
</style>
