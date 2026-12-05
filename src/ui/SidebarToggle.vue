<script setup lang="ts">
import { computed } from 'vue'

import { vTooltip } from './tooltip'

const props = withDefaults(defineProps<{ expanded: boolean; expandLabel?: string; collapseLabel?: string }>(), {
  expandLabel: 'Expand sidebar',
  collapseLabel: 'Collapse sidebar',
})
const emit = defineEmits<{ toggle: [] }>()
const label = computed(() => props.expanded ? props.collapseLabel : props.expandLabel)
</script>

<template>
  <button type="button" class="sidebar-toggle" :aria-label="label" v-tooltip:bottom="label"
    :aria-expanded="expanded" @click="emit('toggle')">
    <svg class="zj-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="4.5" width="20" height="15" rx="2.4" fill="currentColor" fill-opacity=".07"
        stroke="var(--zj-sidebar-icon-outline, #565656)" stroke-width="1.65" />
      <rect :x="expanded ? 6 : 15" y="7.5" width="3" height="9" rx=".9"
        fill="var(--zj-sidebar-icon-detail, #171717)" />
    </svg>
  </button>
</template>

<style scoped>
.sidebar-toggle {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #535453;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out, color var(--zj-motion-fast, 140ms) ease-out;
}
.sidebar-toggle .zj-icon { width: 17px; height: 17px; }
.sidebar-toggle:hover { background: #ffffff32; color: #141414; }
.sidebar-toggle:active { background: #25282718; }
.sidebar-toggle:focus-visible { outline-offset: -2px; }
</style>
