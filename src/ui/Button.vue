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
  gap: 7px;
  max-inline-size: 100%;
  min-block-size: 35px;
  padding: 5px 13px;
  border: 1px solid transparent;
  border-radius: var(--zj-radius, 10px);
  color: var(--zj-ink, #101011);
  background: transparent;
  font-size: 13px;
  overflow-wrap: anywhere;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out, box-shadow var(--zj-motion-fast, 140ms) ease-out;
}
.is-sm { min-block-size: 28px; padding-inline: 9px; font-size: 12px; }
.is-primary {
  color: #f1f4f2;
  background: linear-gradient(180deg, #4c4e4e, #363838);
  box-shadow: inset 0 1px 1px #ffffff30, 0 2px 4px #181a193f;
}
.is-primary:hover:not(:disabled, [aria-disabled]) { background: linear-gradient(180deg, #585b5a, #424443); }
.is-secondary {
  background-color: #ffffff2b;
  box-shadow: inset 0 1px 1px #ffffff67, inset 0 -1px 1px #4146422c, 0 2px 4px #23252328;
}
.is-secondary:hover:not(:disabled, [aria-disabled]), .is-ghost:hover:not(:disabled, [aria-disabled]) { background-color: #ffffff46; }
.zj-button:active:not(:disabled, [aria-disabled]) { box-shadow: inset 0 1px 3px #11141254; }
.zj-button:disabled { opacity: .58; cursor: not-allowed; }
.zj-button[aria-busy='true'] { cursor: progress; }
.button-spinner { flex: none; inline-size: 13px; block-size: 13px; border: 1.5px solid currentColor; border-inline-end-color: transparent; border-radius: 50%; animation: button-spin .75s linear infinite; }
@keyframes button-spin { to { rotate: 1turn; } }
@media (prefers-reduced-motion: reduce) { .button-spinner { animation: none; } }
@media (forced-colors: active) { .zj-button { border-color: ButtonText; } }
</style>
