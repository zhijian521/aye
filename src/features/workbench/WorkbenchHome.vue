<script setup lang="ts">
import { MetricCard, PageHeading, ShortcutCard } from '../../ui'
import type { ShortcutItem } from '../../ui'

defineProps<{
  description: string
  destinations: readonly ShortcutItem[]
}>()
const emit = defineEmits<{ navigate: [page: string] }>()
</script>

<template>
  <div class="workbench-view">
    <PageHeading title="Aye" :description="description" />
    <MetricCard class="module-count" label="工作台入口" :value="destinations.length" />
    <section class="module-section" aria-labelledby="module-section-title">
      <h2 id="module-section-title">快捷入口</h2>
      <ShortcutCard :items="destinations" @select="emit('navigate', $event)" />
    </section>
  </div>
</template>

<style scoped>
.module-count { margin-block-start: 32px; }
.module-section { display: grid; gap: 14px; margin-block-start: 32px; }
.module-section h2 { margin: 0; font-size: 19px; }
</style>
