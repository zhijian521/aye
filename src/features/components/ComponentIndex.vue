<script setup lang="ts">
import { computed, ref } from 'vue'
import { SearchField, SidebarNav } from '../../ui'
import { componentNavigation } from './catalog'

const selected = defineModel<string>({ required: true })
const query = ref('')
const visibleGroups = computed(() => componentNavigation(query.value))
</script>

<template>
  <section class="component-index" aria-label="组件目录">
    <SearchField v-model="query" label="搜索组件" placeholder="搜索组件" />
    <SidebarNav v-if="visibleGroups.length" v-model="selected" class="component-index-list" label="组件分类" :groups="visibleGroups" />
    <p v-else class="no-components" role="status">没有匹配的组件</p>
  </section>
</template>

<style scoped>
.component-index { gap: 12px; }
:global(.workbench:not(.is-desktop) .component-index-list) {
  max-block-size: min(650px, calc(100dvh - 190px));
  padding: 3px;
  margin: -3px;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: #66766c66 transparent;
}
@media (max-width: 760px) {
  :global(.workbench:not(.is-desktop) .component-index-list) { max-block-size: min(160px, 27dvh); }
}
.no-components { margin: 0; color: var(--zj-muted); font-size: 12px; }
</style>
