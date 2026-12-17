<script setup lang="ts">
import HoverFlyout from './HoverFlyout.vue'
import SidebarNav from './SidebarNav.vue'
import type { RailFlyoutMenu } from './types'

defineProps<{ menu?: RailFlyoutMenu }>()
const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <HoverFlyout :enabled="Boolean(menu)" variant="navigation">
    <template #default="trigger"><slot v-bind="trigger" /></template>
    <template #heading><h2 v-if="menu" class="rail-flyout-title">{{ menu.title }}</h2></template>
    <template #content="{ close }">
      <SidebarNav v-if="menu" :groups="menu.groups" :label="menu.title" :model-value="menu.selected ?? ''" @select="close(); emit('select', $event)" />
    </template>
  </HoverFlyout>
</template>

<style scoped>
.rail-flyout-title {
  margin: 0 4px 5px;
  padding: 0 4px 8px;
  border-block-end: 1px solid #263d3424;
  font-size: var(--zj-text-subtitle, 16px);
  font-weight: 400;
  overflow-wrap: anywhere;
}
</style>
