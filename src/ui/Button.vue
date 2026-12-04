<script setup lang="ts">
withDefaults(defineProps<{
  variant?: 'primary' | 'secondary' | 'ghost'
  size?: 'sm' | 'md'
  type?: 'button' | 'submit' | 'reset'
  disabled?: boolean
  loading?: boolean
}>(), { variant: 'secondary', size: 'md', type: 'button' })
const emit = defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
  <button class="zj-button" :class="[`is-${variant}`, `is-${size}`]" :type="type" :disabled="disabled"
    :aria-busy="loading || undefined" :aria-disabled="loading || undefined"
    @click="loading || disabled ? $event.preventDefault() : emit('click', $event)">
    <span v-if="loading" class="button-spinner" aria-hidden="true"></span>
    <slot v-else name="icon" />
    <slot />
  </button>
</template>

<style scoped>
.zj-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  max-inline-size: 100%;
  min-block-size: 34px;
  padding: 5px 12px;
  border: 0;
  border-radius: var(--zj-radius, 10px);
  color: var(--zj-ink, #101011);
  background-color: var(--_button-face, transparent);
  background-image: var(--_button-light, none);
  box-shadow: var(--_button-shadow, none);
  font-size: 13px;
  line-height: 1.35;
  overflow-wrap: anywhere;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out,
    box-shadow var(--zj-motion-fast, 140ms) ease-out, translate var(--zj-motion-fast, 140ms) ease-out;
}
.is-sm { min-block-size: 28px; padding-inline: 9px; font-size: 12px; }
.is-primary {
  --_button-face: #424746;
  --_button-hover: #505654;
  --_button-press: #393e3c;
  --_button-light: linear-gradient(180deg, #ffffff17, transparent 65%);
  --_button-shadow: inset 0 1px 1px #f2fbf236, 0 1px 2px #20232146, 0 3px 5px -3px #20232169;
  --_button-pressed-shadow: inset 0 2px 4px #171a1970;
  color: #f1f4f2;
}
.is-secondary {
  --_button-face: #d9ddda6b;
  --_button-hover: #e8eeea91;
  --_button-press: #b4bdb8;
  --_button-light: linear-gradient(180deg, #ffffff25, transparent 80%);
  --_button-shadow: inset 0 1px 1px #ffffff60, 0 1px 2px #272a292e, 0 3px 5px -4px #272a2959;
}
.is-ghost { --_button-hover: #f0f5f23d; --_button-press: #272a2910; }
.zj-button:hover:not(:disabled, [aria-disabled]) { background-color: var(--_button-hover); }
.zj-button:active:not(:disabled, [aria-disabled]) {
  translate: 0 1px;
  background-color: var(--_button-press);
  box-shadow: var(--_button-pressed-shadow, inset 0 1px 3px #24282630);
}
.zj-button:disabled { opacity: .55; box-shadow: none; cursor: not-allowed; }
.zj-button[aria-busy='true'] { cursor: progress; }
.button-spinner { flex: none; inline-size: 13px; block-size: 13px; border: 1.5px solid currentColor; border-inline-end-color: transparent; border-radius: 50%; animation: button-spin .75s linear infinite; }
@keyframes button-spin { to { rotate: 1turn; } }
@media (prefers-reduced-motion: reduce) { .button-spinner { animation: none; } }
@media (forced-colors: active) { .zj-button { border: 1px solid ButtonText; } }
</style>
