<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'
import { useId } from 'vue'

withDefaults(defineProps<{ title: string; reference?: string; time?: string; as?: 'li' | 'div' }>(), { as: 'div' })
const expanded = defineModel<boolean>({ default: false })
const panelId = useId()
</script>

<template>
  <component :is="as" class="queue-item" :class="{ 'is-open': expanded }">
    <button type="button" class="queue-trigger" :aria-expanded="expanded" :aria-controls="panelId"
      @click="expanded = !expanded">
      <span v-if="reference || time" class="queue-meta"><span>{{ reference }}</span><span>{{ time }}</span></span>
      <span class="queue-title">{{ title }}<ChevronDown class="zj-icon" aria-hidden="true" /></span>
    </button>
    <div v-show="expanded" :id="panelId" class="queue-content">
      <slot />
      <div v-if="$slots.actions" class="queue-actions"><slot name="actions" /></div>
    </div>
  </component>
</template>

<style scoped>
.queue-item {
  min-inline-size: 0;
  border: 1px solid var(--zj-border, #34423929);
  border-radius: var(--zj-radius, 10px);
  background: var(--zj-queue-surface, #25382a08);
}
.queue-item.is-open { background: var(--zj-queue-open-surface, #f1f6f1); box-shadow: 0 2px 5px #29382e13; }
.queue-trigger {
  display: grid;
  gap: 4px;
  inline-size: 100%;
  min-block-size: var(--zj-control-height, 34px);
  padding: 8px 10px;
  border: 0;
  border-radius: inherit;
  color: inherit;
  background: transparent;
  text-align: start;
  overflow-wrap: anywhere;
}
.queue-trigger:hover { background: #fff5; }
.queue-trigger:focus-visible { outline-offset: -2px; }
.queue-meta { display: flex; justify-content: space-between; gap: 4px 8px; color: var(--zj-ui-muted, #47554d); font-size: 11px; font-variant-numeric: tabular-nums; }
.queue-title { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; }
.queue-title .zj-icon { inline-size: 13px; block-size: 13px; }
.queue-trigger[aria-expanded='true'] .zj-icon { rotate: 180deg; }
.queue-content { display: grid; gap: 8px; padding: 0 10px 10px; color: var(--zj-ui-muted, #47554d); font-size: 12px; overflow-wrap: anywhere; }
.queue-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
</style>
