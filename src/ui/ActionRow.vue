<script setup lang="ts">
import { ArrowRight } from '@lucide/vue'

withDefaults(defineProps<{ label: string; showArrow?: boolean }>(), { showArrow: true })
</script>

<template>
  <button type="button" class="action-row">
    <slot name="icon" />
    <span>{{ label }}</span>
    <ArrowRight v-if="showArrow" class="rg-icon action-arrow" aria-hidden="true" />
  </button>
</template>

<style scoped>
.action-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 34px;
  padding: 5px 9px;
  border: 1px dotted #5e605c78;
  border-radius: var(--rg-radius, 10px);
  background: transparent;
  text-align: start;
  font-weight: 500;
  transition: background-color var(--rg-motion-fast, 140ms) ease-out;
}
.action-row:hover { background-color: #ffffff24; }
.action-row:active { background-color: #24242412; }
.action-row .action-arrow {
  width: 12px;
  height: 12px;
  transition: translate var(--rg-motion-fast, 140ms) var(--rg-motion-ease, ease-out);
}
@media (prefers-reduced-motion: no-preference) {
  .action-row:hover .action-arrow, .action-row:focus-visible .action-arrow { translate: 3px; }
}
</style>
