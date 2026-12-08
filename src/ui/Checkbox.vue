<script setup lang="ts">
defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{ label: string; size?: 'sm' | 'md'; disabled?: boolean }>(), { size: 'md' })
const checked = defineModel<boolean>({ required: true })
</script>

<template>
  <label class="checkbox-field" :class="{ 'is-sm': size === 'sm', 'is-disabled': disabled }">
    <input v-bind="$attrs" class="zj-choice-input" v-model="checked" type="checkbox" :disabled="disabled" />
    <span class="check-box zj-choice-indicator" aria-hidden="true">
      <svg viewBox="0 0 16 16"><path d="m3.8 8.1 2.7 2.8 5.7-6" /></svg>
    </span>
    <span>{{ label }}</span>
  </label>
</template>

<style scoped>
.checkbox-field { position: relative; display: inline-grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: center; cursor: pointer; overflow-wrap: anywhere; }
.checkbox-field.is-sm { min-block-size: 18px; font-size: 12px; }
.checkbox-field.is-disabled { opacity: .58; cursor: not-allowed; }
.check-box {
  display: grid;
  place-items: center;
  inline-size: 17px;
  block-size: 17px;
  border: 1px solid transparent;
  border-radius: 4px;
  background-color: #24262518;
  box-shadow: inset 0 1px 2px #24262557, 0 1px #ffffff51;
  color: #f0f4f2;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out;
}
.check-box svg { visibility: hidden; inline-size: 14px; block-size: 14px; fill: none; stroke: currentColor; stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round; }
.is-sm .check-box { inline-size: 1em; block-size: 1em; border-radius: 2px; }
.is-sm .check-box svg { inline-size: 10px; block-size: 10px; }
input:checked + .check-box { background-color: #455953; }
input:checked + .check-box svg { visibility: visible; }
@media (forced-colors: active) { .check-box { border-color: ButtonText; color: ButtonText; } }
</style>
