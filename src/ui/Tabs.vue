<script setup lang="ts">
import { computed, useId } from 'vue'
import type { TabItem } from './types'

const model = defineModel<string>({ required: true })
const props = withDefaults(defineProps<{
  items: readonly TabItem[]
  label?: string
  focusPanel?: boolean
}>(), { label: 'Sections', focusPanel: true })
const prefix = useId()
const selected = computed(() => props.items.find((item) => item.id === model.value) ?? props.items[0])

function selectByKey(event: KeyboardEvent, index: number) {
  const total = props.items.length
  const indexes: Record<string, number> = {
    ArrowRight: (index + 1) % total,
    ArrowLeft: (index + total - 1) % total,
    Home: 0,
    End: total - 1,
  }
  const next = props.items[indexes[event.key]]
  if (!next) return
  event.preventDefault()
  model.value = next.id
  const list = (event.currentTarget as HTMLButtonElement).parentElement
  list?.querySelectorAll('button')[indexes[event.key]]?.focus()
}
</script>

<template>
  <div class="tabs">
    <div class="tab-list" role="tablist" :aria-label="label">
      <button v-for="(item, index) in items" :id="`${prefix}-${item.id}`" :key="item.id" type="button" role="tab"
        :aria-selected="selected?.id === item.id" :aria-controls="`${prefix}-panel`"
        :tabindex="selected?.id === item.id ? 0 : -1" @click="model = item.id" @keydown="selectByKey($event, index)">
        {{ item.label }}
      </button>
    </div>
    <div v-if="selected" :id="`${prefix}-panel`" role="tabpanel" :aria-labelledby="`${prefix}-${selected.id}`"
      :tabindex="focusPanel ? 0 : undefined">
      <slot :active="selected" />
    </div>
  </div>
</template>

<style scoped>
.tab-list { display: flex; flex-wrap: wrap; gap: 5px 22px; border-bottom: 1px solid var(--zj-border); box-shadow: var(--zj-rule); }
.tab-list button {
  position: relative;
  padding: 0 0 11px;
  border: 0;
  background: transparent;
  color: var(--zj-muted);
  white-space: nowrap;
  font-size: 13.5px;
  transition: color var(--zj-motion-fast, 140ms) ease-out;
}
.tab-list button:hover, .tab-list button[aria-selected='true'] { color: var(--zj-ink); }
.tab-list button[aria-selected='true']::after {
  content: '';
  position: absolute;
  inset: auto 0 -2px;
  height: 4px;
  border-radius: 4px;
  background: linear-gradient(#d7d7d7, #a5a5a5);
  box-shadow: 0 1px 2px #24242440;
  transform-origin: left center;
  animation: tab-indicator var(--zj-motion-enter, 180ms) var(--zj-motion-ease, ease-out) both;
}
@keyframes tab-indicator {
  from { opacity: .4; scale: .72 1; }
  to { opacity: 1; scale: 1; }
}
@media (prefers-reduced-motion: reduce) { .tab-list button[aria-selected='true']::after { animation: none; } }
@media (max-width: 480px) { .tab-list { column-gap: 12px; } .tab-list button { font-size: 12px; } }
</style>
