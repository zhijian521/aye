<script setup lang="ts">
import { computed } from 'vue'

import { t } from '../../../localization'
import { experienceFields, metricKey, setMetric, type MetricInput } from './metrics'

const props = defineProps<{ metrics: MetricInput[]; editing?: boolean; disabled?: boolean; autofocus?: boolean }>()
const emit = defineEmits<{ edit: [] }>()
const values = computed(() => experienceFields.map(field => props.metrics.find(row => metricKey(row) === metricKey(field))?.value))
const percent = computed(() => {
  const [current, required] = values.value
  if (current == null || current === '' || !Number.isFinite(Number(current)) || !(Number(required) > 0)) return null
  return Math.min(100, Math.max(0, Number(current) / Number(required) * 100))
})
</script>

<template>
  <component :is="editing ? 'div' : 'button'" class="experience" :type="editing ? undefined : 'button'"
    :aria-haspopup="editing ? undefined : 'dialog'" @click="!editing && emit('edit')">
    <span class="heading">
      {{ t('fantasy.metrics.experience') }}
      <span v-if="percent != null" class="percent">{{ Math.floor(percent) }}%</span>
    </span>
    <span class="track" aria-hidden="true"><span :style="{ width: (percent ?? 0) + '%' }" /></span>
    <span class="amounts">
      <template v-for="(field, i) in experienceFields" :key="field.name">
        <span v-if="i" class="separator">/</span>
        <input v-if="editing" class="zj-field-control" type="text" inputmode="numeric" :data-metric="metricKey(field)"
          :autofocus="autofocus && i === 0" :disabled="disabled" :value="values[i] ?? ''"
          :aria-label="t(i ? 'fantasy.metrics.requiredExp' : 'fantasy.metrics.currentExp')"
          :placeholder="t(i ? 'fantasy.metrics.requiredExp' : 'fantasy.metrics.currentExp')"
          @input="setMetric(metrics, field, ($event.target as HTMLInputElement).value)" />
        <span v-else :class="{ 'character-value': values[i] != null }">{{ values[i] ?? '—' }}</span>
      </template>
    </span>
  </component>
</template>

<style scoped>
.experience {
  display: grid; grid-column: 1 / -1; grid-template-columns: 1fr auto; align-items: center; gap: 9px 14px;
  min-width: 0; padding: 3px 2px; border: 0; color: var(--zj-muted); background: transparent;
  font-size: 13px; font-variant-numeric: tabular-nums;
}
button.experience { padding: 8px; border-radius: var(--zj-radius); transition: background-color var(--zj-motion-fast); }
button.experience:hover { background: var(--zj-menu-hover); }
button.experience:focus-visible { outline: 2px solid var(--zj-focus); }
.heading, .amounts { display: flex; align-items: center; gap: 8px; }
.heading { grid-column: 1 / -1; }
.percent { margin-inline-start: auto; color: var(--zj-focus); }
.track { height: 10px; border-radius: 99px; background: var(--zj-control-track); box-shadow: var(--zj-inset-shadow); overflow: hidden; }
.track span { display: block; height: 100%; border-radius: inherit; background: var(--zj-focus); box-shadow: var(--zj-rule); transition: width var(--zj-motion-fast); }
.amounts { color: var(--zj-focus); justify-content: center; }
.separator { color: var(--zj-muted); }
.amounts input { inline-size: 96px; min-block-size: 30px; text-align: center; color: inherit; font-size: 13px; padding: 4px; }
@container metrics (max-width: 360px) {
  .experience { grid-template-columns: minmax(0, 1fr); }
  .amounts input { flex: 1; min-width: 0; }
}
@media (prefers-reduced-motion: reduce) { button.experience, .track span { transition: none; } }
@media (forced-colors: active) { .track { border: 1px solid CanvasText; } .track span { background: Highlight; forced-color-adjust: none; } }
</style>
