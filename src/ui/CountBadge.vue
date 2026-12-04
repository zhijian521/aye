<script setup lang="ts">
defineProps<{ count: number }>()
</script>

<template><span class="count-badge">{{ count }}</span></template>

<style scoped>
.count-badge {
  display: inline-grid;
  place-items: center;
  min-width: 17px;
  height: 17px;
  padding-inline: 3px;
  flex: none;
  border-radius: 999px;
  background: var(--rg-badge-surface, #ffffff1f);
  box-shadow: inset 0 1px 1px #ffffff28;
  color: var(--rg-muted);
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
</style>
