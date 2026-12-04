<script setup lang="ts">
import { PageHeading, SurfacePanel } from '../../ui'

defineProps<{ description: string }>()
const sidebarOpen = defineModel<boolean>('sidebarOpen', { required: true })
</script>

<template>
  <div class="workbench-view rg-enter">
    <PageHeading title="设置" :description="description" />
    <SurfacePanel as="section" class="settings-panel" variant="quiet" aria-labelledby="preferences-title">
      <h2 id="preferences-title">外观</h2>
      <label><input v-model="sidebarOpen" type="checkbox" /> 展开工作台侧栏</label>
      <p>此设置仅在当前会话生效。组件库始终保留目录侧栏。</p>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.settings-panel { --rg-panel-padding: 18px; margin-block-start: 28px; }
.settings-panel h2 { margin: 0 0 14px; font-size: 16px; }
.settings-panel label { display: inline-flex; align-items: center; gap: 8px; }
.settings-panel p { margin: 8px 0 0; color: var(--rg-muted); font-size: 12px; }
</style>
