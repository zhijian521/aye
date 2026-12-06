<script setup lang="ts">
import { PageHeading, StatusBadge, SurfacePanel } from '../../ui'
import type { Component } from 'vue'

defineProps<{ title: string; description: string; detail: string; icon: Component }>()
</script>

<template>
  <div class="planned-page">
    <PageHeading :title="title" :description="description" />
    <SurfacePanel as="section" variant="quiet" class="planned-panel" aria-label="规划说明">
      <component :is="icon" class="zj-icon planned-icon" aria-hidden="true" />
      <div class="planned-content">
        <div class="planned-heading">
          <h2>功能规划</h2>
          <StatusBadge>未开放</StatusBadge>
        </div>
        <p>{{ detail }}</p>
        <p class="planned-note">此页仅作规划展示，不读取或修改任何数据。</p>
      </div>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.planned-page { display: grid; gap: 16px; }
.planned-panel { display: flex; align-items: start; gap: 12px; }
.planned-icon { --zj-icon-size: 22px; margin-block-start: 2px; flex: none; }
.planned-content { display: grid; gap: 6px; min-inline-size: 0; overflow-wrap: anywhere; }
.planned-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.planned-heading h2 { margin: 0; font-size: 15px; font-weight: 400; }
.planned-content p { margin: 0; font-size: 13px; line-height: 1.55; }
.planned-content .planned-note { color: var(--zj-muted); font-size: 12px; }
</style>
