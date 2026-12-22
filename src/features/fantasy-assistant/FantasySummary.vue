<script setup lang="ts">
import { SurfacePanel } from '../../ui'

defineProps<{ title: string }>()
</script>

<template>
  <SurfacePanel variant="raised" class="panorama fantasy-panel">
    <header class="summary-head">
      <h2>{{ title }}</h2>
      <slot name="actions" />
    </header>
    <slot />
  </SurfacePanel>
</template>

<style scoped>
.panorama {
  --zj-panel-padding: 16px 20px 18px;
  isolation: isolate;
  overflow: clip;
}
.panorama::before, .panorama::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background: var(--summary-art) right center / auto 100% no-repeat;
  mask-image: linear-gradient(to left, black 15%, #0004 min(35%, 315px), transparent 575px);
}
.panorama::after {
  inset-inline-end: 38%;
  background-position: left center;
  background-size: 180% 100%;
  mask-image: linear-gradient(to right, #0004, #0003 45%, transparent);
}
.summary-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
h2 { margin: 0; font-size: var(--zj-text-subtitle); font-weight: 400; }
.panorama :slotted(.summary-stats) {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  margin-block-start: 10px;
  max-inline-size: min(100%, var(--summary-width, clamp(580px, 65cqi, 850px)));
}
.panorama :deep(.stat) {
  position: relative;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 3px 8px;
  align-items: center;
  text-align: start;
  padding: 4px 0 4px clamp(10px, 1.6cqi, 24px);
  font-size: var(--zj-text-control);
  color: var(--zj-ink);
}
.panorama :deep(.stat:first-child) { padding-inline-start: 0; }
.panorama :deep(.stat + .stat::before) { content: ''; position: absolute; inset: 12% auto 12% 0; border-inline-start: 1px solid var(--zj-border); }
.panorama :deep(.stat img) { grid-row: span 2; inline-size: clamp(30px, 3cqi, 39px); block-size: auto; }
.panorama :deep(.stat .amount) { font-size: clamp(17px, 1.85cqi, 23px); font-variant-numeric: tabular-nums; }
@container (max-width: 730px) {
  .panorama::before { opacity: .52; }
  .panorama :slotted(.summary-stats) { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 6px; }
  .panorama :deep(.stat:nth-child(odd)) { padding-inline-start: 0; }
  .panorama :deep(.stat:nth-child(odd)::before) { display: none; }
}
@media (forced-colors: active) { .panorama::before, .panorama::after { display: none; } }
</style>
