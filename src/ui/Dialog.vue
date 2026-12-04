<script setup lang="ts">
import { X } from '@lucide/vue'
import { onBeforeUnmount, ref, useId, useTemplateRef, watchPostEffect } from 'vue'

withDefaults(defineProps<{
  title: string
  description?: string
  size?: 'sm' | 'md' | 'lg'
  dismissible?: boolean
}>(), { size: 'md', dismissible: true })

const open = defineModel<boolean>('open', { required: true })
const panel = useTemplateRef<HTMLDialogElement>('panel')
const id = useId()
let opener: HTMLElement | undefined
const backdropPress = ref(false)

function restoreFocus() {
  if (opener?.isConnected && document.activeElement === document.body) opener.focus({ preventScroll: true })
  opener = undefined
}

watchPostEffect(() => {
  const dialog = panel.value
  if (!dialog || dialog.open === open.value) return
  if (open.value) {
    const active = document.activeElement
    opener = active instanceof HTMLElement && active !== document.body ? active : undefined
    dialog.showModal()
  } else {
    dialog.close()
    restoreFocus()
  }
})

function nativeClose() {
  if (panel.value?.open || !open.value) return
  open.value = false
  restoreFocus()
}

onBeforeUnmount(() => {
  if (panel.value?.open) panel.value.close()
  restoreFocus()
})
</script>

<template>
  <dialog ref="panel" class="zj-dialog" :class="`is-${size}`" :aria-labelledby="`${id}-title`"
    :aria-describedby="description ? `${id}-description` : undefined"
    @cancel.prevent="dismissible && (open = false)" @close="nativeClose"
    @pointerdown="backdropPress = $event.target === panel"
    @click="dismissible && backdropPress && $event.target === panel && (open = false)">
    <div class="zj-dialog-frame">
      <header class="zj-dialog-header">
        <div class="zj-dialog-heading">
          <slot name="icon" />
          <div>
            <h2 :id="`${id}-title`" class="zj-dialog-title">{{ title }}</h2>
            <p v-if="description" :id="`${id}-description`" class="zj-dialog-description">{{ description }}</p>
          </div>
        </div>
        <button type="button" class="zj-dialog-close" aria-label="关闭弹窗" :disabled="!dismissible" @click="open = false">
          <X class="zj-icon" aria-hidden="true" />
        </button>
      </header>
      <div class="zj-dialog-body"><slot /></div>
      <footer v-if="$slots.footer" class="zj-dialog-footer"><slot name="footer" /></footer>
    </div>
  </dialog>
</template>

<style scoped>
.zj-dialog {
  --_dialog-width: 30rem;
  inline-size: min(var(--_dialog-width), calc(100% - 32px));
  max-inline-size: none;
  max-block-size: calc(100% - 32px);
  padding: 0;
  overflow: hidden;
  border: 1px solid #f3fbf488;
  border-radius: 16px;
  color: var(--zj-ink, #101011);
  background: var(--zj-dialog-surface, #c0c8c2);
  box-shadow: 0 10px 36px #20252166;
}
.is-sm { --_dialog-width: 24rem; }
.is-lg { --_dialog-width: 47rem; }
.zj-dialog::backdrop { background: #20262274; }
.zj-dialog-frame {
  display: flex;
  flex-direction: column;
  max-block-size: calc(100dvh - 34px);
  min-block-size: 0;
}
.zj-dialog-header, .zj-dialog-footer { padding: 14px 16px; }
.zj-dialog-header {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 10px;
  border-block-end: 1px solid var(--zj-border, #24262522);
}
.zj-dialog-heading { display: flex; align-items: center; gap: 10px; min-inline-size: 0; }
.zj-dialog-title { margin: 0; font-size: 17px; font-weight: 400; overflow-wrap: anywhere; }
.zj-dialog-description { margin: 4px 0 0; font-size: 12px; overflow-wrap: anywhere; }
.zj-dialog-close {
  display: grid;
  place-items: center;
  flex: none;
  inline-size: 28px;
  block-size: 28px;
  border: 0;
  border-radius: 7px;
  background: transparent;
}
.zj-dialog-close:hover:not(:disabled) { background: #f0f5f26b; }
.zj-dialog-close:disabled { opacity: .45; cursor: not-allowed; }
.zj-dialog-body { min-block-size: 0; overflow: auto; overscroll-behavior: contain; padding: 14px 16px; }
.zj-dialog-footer { border-block-start: 1px solid var(--zj-border, #24262522); }
@media (forced-colors: active) {
  .zj-dialog, .zj-dialog-close { border: 1px solid ButtonText; }
}
</style>
