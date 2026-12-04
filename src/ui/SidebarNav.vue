<script setup lang="ts">
import CountBadge from './CountBadge.vue'
import type { NavigationGroup } from './types'

const model = defineModel<string>({ required: true })
withDefaults(defineProps<{ groups: readonly NavigationGroup[]; label?: string }>(), { label: 'Workspace navigation' })
const emit = defineEmits<{ select: [id: string] }>()

function select(id: string) {
  model.value = id
  emit('select', id)
}
</script>

<template>
  <nav class="sidebar-nav" :aria-label="label">
    <div v-for="group in groups" :key="group.label" class="nav-group">
      <div class="group-label">{{ group.label }}</div>
      <ul :aria-label="group.label">
        <li v-for="item in group.items" :key="item.id">
          <button type="button" class="nav-item" :aria-current="model === item.id ? 'page' : undefined" @click="select(item.id)">
            <component :is="item.icon" class="zj-icon" aria-hidden="true" />
            <span class="label">{{ item.label }}</span>
            <CountBadge v-if="item.count !== undefined" :count="item.count" />
          </button>
        </li>
      </ul>
    </div>
  </nav>
</template>

<style scoped>
.nav-group + .nav-group { border-top: 1px solid var(--zj-border); box-shadow: inset var(--zj-rule); margin-top: 9px; padding-top: 14px; }
.group-label { color: var(--zj-muted); font-size: 12px; margin: 0 0 6px; }
ul { margin: 0; padding: 0; list-style: none; }
.nav-item {
  display: flex;
  align-items: center;
  gap: 10.5px;
  width: 100%;
  height: 35.5px;
  padding: 0 9.5px 0 10px;
  position: relative;
  isolation: isolate;
  border: 1px solid transparent;
  border-radius: var(--zj-radius);
  background: none;
  text-align: left;
  font-size: 13.25px;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out;
  letter-spacing: -.2px;
}
.nav-item .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav-item:hover:not([aria-current]) { background-color: #ffffff19; }
.nav-item[aria-current] { --zj-badge-surface: #ffffff61; }
.nav-item::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: -1px -1px .5px;
  border-radius: inherit;
  border: 1px solid #e9f2ed59;
  border-color: #eff6f37a #e9f2ed70 #f0f7f478 #ebf3ef55;
  background:
    linear-gradient(180deg, #242a2907, #242a2910 8%, transparent 24%, transparent 90%, #eef8f118),
    var(--zj-glow, linear-gradient(105deg, #a9abaa, #c5ccca));
  box-shadow: inset 0 1px 1px #f4f8f536, inset 0 3px 3px -2px #222a2917,
    inset 1px 0 2px #242a2924, inset -1px -1px 1px #ecf6f036,
    0 -1px 1px #242a2909, 0 2px 2px #edf5f11a;
  opacity: 0;
  transition: opacity var(--zj-motion-fast, 140ms) ease-out;
}
.nav-item[aria-current]::before { opacity: 1; }
</style>
