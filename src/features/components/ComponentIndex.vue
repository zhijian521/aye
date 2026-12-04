<script setup lang="ts">
import { computed, ref } from 'vue'
import { SearchField, SidebarNav } from '../../ui'
import { componentGroups } from './catalog'

const selected = defineModel<string>({ required: true })
const query = ref('')
const visibleGroups = computed(() => {
  const term = query.value.trim().toLowerCase()
  return componentGroups.map(({ label, items }) => ({
    label,
    items: (term ? items.filter((item) => `${item.id} ${item.label}`.toLowerCase().includes(term)) : items)
      .map((item) => ({ id: item.id, label: item.id, icon: item.icon })),
  })).filter((group) => group.items.length)
})
</script>

<template>
  <section class="component-index" aria-label="组件目录">
    <SearchField v-model="query" label="搜索组件" placeholder="搜索组件" />
    <SidebarNav v-if="visibleGroups.length" v-model="selected" label="组件分类" :groups="visibleGroups" />
    <p v-else class="no-components" role="status">没有匹配的组件</p>
  </section>
</template>

<style scoped>
.component-index { gap: 14px; }
.no-components { margin: 0; color: var(--zj-muted); font-size: 12px; }
</style>
