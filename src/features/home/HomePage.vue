<script setup lang="ts">
import { ActionRow, MetricCard, PageHeading, SurfacePanel } from '../../ui'
import type { NavigationItem } from '../../ui'

defineProps<{ description: string; destinations: readonly (NavigationItem & { description: string })[] }>()
const emit = defineEmits<{ navigate: [page: string] }>()
</script>

<template>
  <div class="workbench-view rg-enter">
    <PageHeading title="个人工作台" :description="description" />
    <MetricCard v-if="destinations.length" class="module-count" label="可用模块" :value="destinations.length" />
    <section class="module-section" aria-labelledby="module-section-title">
      <h2 id="module-section-title">工作台入口</h2>
      <SurfacePanel class="module-panel" corners>
        <ul class="module-list">
          <li v-for="item in destinations" :key="item.id">
            <ActionRow :label="item.label" :aria-describedby="`module-${item.id}-description`" @click="emit('navigate', item.id)">
              <template #icon><component :is="item.icon" class="rg-icon" aria-hidden="true" /></template>
            </ActionRow>
            <p :id="`module-${item.id}-description`">{{ item.description }}</p>
          </li>
        </ul>
      </SurfacePanel>
    </section>
  </div>
</template>

<style scoped>
.module-count { margin-block-start: 32px; }
.module-section { display: grid; gap: 14px; margin-block-start: 32px; }
.module-section h2 { margin: 0; font-size: 19px; }
.module-panel { --rg-panel-padding: 18px; }
.module-list { display: grid; gap: 16px 20px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr)); margin: 0; padding: 0; list-style: none; }
.module-list p { margin: 6px 3px 0; color: var(--rg-muted); font-size: 12px; }
</style>
