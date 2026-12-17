<script setup lang="ts">
import type { Component } from 'vue'
import { SurfacePanel } from '../../../ui'

defineProps<{ title: string; icon?: Component; metrics: readonly { label: string; value: string; previous?: string; change?: string }[] }>()
</script>

<template>
  <SurfacePanel as="section" variant="quiet" class="metric-strip" :aria-label="title">
    <h2><component :is="icon" v-if="icon" class="zj-icon" aria-hidden="true" />{{ title }}</h2>
    <dl>
      <div v-for="metric in metrics" :key="metric.label">
        <dt>{{ metric.label }}</dt>
        <dd>{{ metric.value }}</dd>
        <dd v-if="metric.previous" class="metric-comparison">
          <span>{{ metric.previous }}</span><span v-if="metric.change">{{ metric.change }}</span>
        </dd>
      </div>
    </dl>
  </SurfacePanel>
</template>

<style scoped>
.metric-strip {
  display: grid;
  align-content: start;
  gap: 12px;
  --zj-panel-radius: var(--mh-tool-radius, var(--zj-radius));
}
.metric-strip h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: var(--zj-text-subtitle, 16px); }
.metric-strip dl { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 0; }
.metric-strip dl div { padding-inline: 6px; text-align: center; overflow-wrap: anywhere; }
.metric-strip dl div + div { border-inline-start: 1px solid var(--mh-tool-border, var(--zj-border)); }
.metric-strip dt { color: var(--mh-tool-muted, var(--zj-muted)); font-size: var(--zj-text-caption, 12px); }
.metric-strip dd { margin: 4px 0 0; font-size: var(--zj-text-subtitle, 16px); font-variant-numeric: tabular-nums; }
.metric-strip dd.metric-comparison { display: flex; flex-wrap: wrap; justify-content: center; gap: 2px 8px; color: var(--mh-tool-muted, var(--zj-muted)); font-size: var(--zj-text-fine, 11px); }
</style>
