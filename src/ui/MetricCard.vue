<script setup lang="ts">
import { ArrowUp } from '@lucide/vue'

defineProps<{ label: string; value: string | number; change?: string }>()
</script>

<template>
  <section class="metric-card" :aria-label="label">
    <div class="metric-label">{{ label }}</div>
    <div class="metric-summary">
      <strong>{{ value }}</strong>
      <span v-if="change" class="metric-change"><ArrowUp class="rg-icon" aria-hidden="true" />{{ change }}</span>
      <slot name="summary" />
    </div>
  </section>
</template>

<style scoped>
@font-face {
  font-family: 'Figtree Metric';
  src: url('../assets/figtree-latin-wght.woff2') format('woff2');
  font-weight: 300 900;
  font-style: normal;
  font-display: swap;
  unicode-range: U+0020-0025, U+0027-003A, U+00A0, U+00A2-00A5, U+2000-200A, U+202F, U+20AC, U+2212;
}
.metric-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 122px;
  padding: 11px 12px 2.5px;
  border: 1px solid #f9fdf83b;
  border-color: #f6fbf77d #eef4ef23 #eff5ef3d #f5faf44e;
  border-radius: 9px;
  background: var(--rg-metric-surface,
    linear-gradient(180deg, #e9eeea12, transparent 28%, #3539360d 94%, #eef3ef10),
    linear-gradient(108deg, #cad5cf4c, #edf3ef12));
  box-shadow: inset 0 1px 1px #f5faf73c, inset 0 3px 3px -2px #252c2742,
    inset 1px 0 2px #ffffff1b, 0 -1px 1px #3e48401a, 0 5px 12px #24242412;
}
.metric-label { font-size: 16px; font-weight: 480; letter-spacing: -.3px; }
.metric-summary { display: flex; gap: 5px; margin-left: -2px; align-items: baseline; }
.metric-summary strong {
  font-family: var(--rg-metric-font, 'Figtree Metric', var(--rg-font, sans-serif));
  font-size: clamp(42px, 8vw, 65px);
  line-height: .92;
  font-weight: 350;
  color: #383a39;
  letter-spacing: -2px;
}
.metric-change {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  transform: translateY(-8px);
  padding: 6px 9px;
  border-radius: 7px;
  color: #bee5d3;
  background: #59685f2b;
  font-size: 12px;
  font-weight: 650;
  letter-spacing: -.2px;
}
.metric-change .rg-icon { width: 11px; height: 11px; stroke-width: 2.25; }
</style>
