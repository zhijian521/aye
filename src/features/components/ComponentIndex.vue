<script setup lang="ts">
import { computed, ref } from 'vue'
import { SearchField, SidebarNav } from '../../ui'
import { componentCatalog, componentGroups } from './catalog'

const selected = defineModel<string>({ required: true })
const query = ref('')
const visibleGroups = computed(() => {
  const term = query.value.trim().toLowerCase()
  if (!term) return componentGroups
  const matching = new Set(componentCatalog.filter((item) => `${item.id} ${item.label}`.toLowerCase().includes(term)).map((item) => item.id))
  return componentGroups.map((group) => ({ ...group, items: group.items.filter((item) => matching.has(item.id)) }))
    .filter((group) => group.items.length)
})
</script>

<template>
  <section class="component-index zj-enter" aria-labelledby="component-index-title">
    <div class="index-title">
      <h2 id="component-index-title">组件目录</h2>
      <span>{{ componentCatalog.length }} 项</span>
    </div>
    <SearchField v-model="query" label="搜索组件" placeholder="搜索组件" />
    <SidebarNav v-if="visibleGroups.length" v-model="selected" label="组件示例" :groups="visibleGroups" />
    <p v-else class="no-components" role="status">没有匹配的组件</p>
  </section>
</template>

<style scoped>
.component-index { display: grid; align-content: start; gap: 12px; padding-block-start: 14px; border-top: 1px solid var(--zj-border); box-shadow: inset var(--zj-rule); }
.index-title { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
.index-title h2 { margin: 0; font-size: 13px; }
.index-title span, .no-components { color: var(--zj-muted); font-size: 12px; }
.no-components { margin: 0; }
</style>
