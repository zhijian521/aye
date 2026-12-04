<script setup lang="ts">
import { useId } from 'vue'
import type { SelectOption } from './types'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string; options: readonly SelectOption[]; placeholder?: string; description?: string; disabled?: boolean }>()
const model = defineModel<string>({ required: true })
const fieldId = useId()
</script>

<template>
  <div class="zj-field">
    <label class="zj-field-label" :for="String($attrs.id ?? fieldId)">{{ label }}</label>
    <div class="select-control">
      <select v-bind="$attrs" :id="String($attrs.id ?? fieldId)" v-model="model" class="zj-field-control" :disabled="disabled"
        :multiple="false" :size="undefined"
        :aria-describedby="[description ? fieldId + '-description' : undefined, $attrs['aria-describedby']].filter(Boolean).join(' ') || undefined">
        <option v-if="placeholder" value="" :selected="model === ''" disabled>{{ placeholder }}</option>
        <option v-for="option in options" :key="option.value" :value="option.value" :selected="model === option.value" :disabled="option.disabled">{{ option.label }}</option>
      </select>
      <svg class="select-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </div>
    <span v-if="description" :id="fieldId + '-description'" class="zj-field-message">{{ description }}</span>
  </div>
</template>

<style scoped>
.select-control { display: grid; position: relative; min-inline-size: 0; }
.select-control select { appearance: none; padding-inline-end: 32px; cursor: pointer; }
.select-control select:disabled { cursor: not-allowed; }
.select-arrow { position: absolute; inset-inline-end: 10px; inset-block-start: 50%; translate: 0 -50%; inline-size: 14px; block-size: 14px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
/* Keep the platform picker on engines that do not support styling native select popups. */
@supports (appearance: base-select) and selector(::picker(select)) {
  .select-control select, .select-control select::picker(select) { appearance: base-select; }
  .select-control select::picker-icon { display: none; }
  .select-control select::picker(select) {
    margin-block: 4px;
    padding: 4px;
    border: 1px solid var(--zj-edge, #ffffff30);
    border-radius: var(--zj-radius, 10px);
    background: var(--zj-surface, #a8a8a8);
    color: var(--zj-ink, #101011);
    box-shadow: inset 0 1px #ffffff3d, 0 8px 18px #23252340;
  }
  .select-control option { padding: 6px 8px; border-radius: 6px; font-size: 13px; overflow-wrap: anywhere; }
  .select-control option:checked:not(:disabled) { background: var(--zj-glow, #cad3ce); }
  .select-control option:not(:disabled):is(:hover, :focus-visible) { background: #e3e9e5; }
  .select-control option:focus-visible { outline: 2px solid var(--zj-focus, #263e35); outline-offset: -2px; }
  .select-control option:disabled { color: var(--zj-muted, #626463); }
}
</style>
