<script setup lang="ts">
import { CountBadge, PageHeading, ShortcutCard } from '../../ui'
import type { ShortcutItem } from '../../ui'

defineProps<{
  description: string
  destinations: readonly ShortcutItem[]
}>()
const emit = defineEmits<{ navigate: [page: string] }>()
</script>

<template>
  <div>
    <PageHeading title="Aye" :description="description" />
    <section class="module-section" aria-labelledby="module-section-title">
      <div class="module-heading"><h2 id="module-section-title">快捷入口</h2><CountBadge :count="destinations.length" /></div>
      <ShortcutCard :items="destinations" @select="emit('navigate', $event)" />
    </section>
  </div>
</template>

<style scoped>
.module-heading { display: flex; align-items: center; gap: 8px; }
.module-section { display: grid; gap: 14px; margin-block-start: 32px; }
.module-section h2 { margin: 0; font-size: 19px; }
</style>
