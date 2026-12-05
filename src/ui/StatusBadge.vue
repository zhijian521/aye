<script setup lang="ts">
import type { StatusTone } from './types'

withDefaults(defineProps<{
  tone?: StatusTone
  dot?: boolean
}>(), { tone: 'neutral' })
</script>

<template>
  <span class="status-badge" :class="`is-${tone}`">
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
  background: var(--_status-surface, var(--zj-status-neutral-surface, #edf0ee));
  color: var(--_status-ink, var(--zj-status-neutral-ink, #464e4a));
  font-size: 11px;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.is-success { --_status-surface: var(--zj-status-success-surface, #e1eee6); --_status-ink: var(--zj-status-success-ink, #28513a); }
.is-pending { --_status-surface: var(--zj-status-pending-surface, #e8edcd); --_status-ink: var(--zj-status-pending-ink, #3c4b1f); }
.is-warning { --_status-surface: var(--zj-status-warning-surface, #f4e9d6); --_status-ink: var(--zj-status-warning-ink, #654519); }
.is-danger { --_status-surface: var(--zj-status-danger-surface, #f4e1e2); --_status-ink: var(--zj-status-danger-ink, #722e39); }
.status-dot { flex: none; inline-size: 6px; block-size: 6px; border-radius: 50%; background: currentColor; }
.status-badge :slotted(svg) { inline-size: 12px; block-size: 12px; flex: none; }
@media (forced-colors: active) {
  .status-badge { border: 1px solid CanvasText; }
  .status-dot { border: 1px solid CanvasText; }
}
</style>
