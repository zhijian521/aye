<script setup lang="ts">
import { CloseIcon } from './icons'
import { onBeforeUnmount, ref, useId, useTemplateRef, watchPostEffect } from 'vue'

withDefaults(
    defineProps<{
        title: string
        description?: string
        size?: 'sm' | 'md' | 'lg' | 'viewport'
        chrome?: 'standard' | 'floating-close'
        dismissible?: boolean
        closeLabel?: string
    }>(),
    { size: 'md', chrome: 'standard', dismissible: true, closeLabel: '关闭弹窗' },
)

const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ closed: [] }>()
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
    if (panel.value?.open) return
    if (open.value) open.value = false
    restoreFocus()
    emit('closed')
}

onBeforeUnmount(() => {
    if (panel.value?.open) panel.value.close()
    restoreFocus()
})
</script>

<template>
    <dialog
        ref="panel"
        class="zj-dialog"
        :class="[`is-${size}`, { 'is-floating-close': chrome === 'floating-close' }]"
        :aria-labelledby="`${id}-title`"
        :aria-describedby="description ? `${id}-description` : undefined"
        @cancel.prevent="dismissible && (open = false)"
        @close="nativeClose"
        @pointerdown="backdropPress = $event.target === panel"
        @click="dismissible && backdropPress && $event.target === panel && (open = false)"
    >
        <div class="zj-dialog-frame">
            <component :is="chrome === 'floating-close' ? 'div' : 'header'" class="zj-dialog-header">
                <div class="zj-dialog-heading" :class="{ 'is-visually-hidden': chrome === 'floating-close' }">
                    <slot v-if="chrome === 'standard'" name="icon" />
                    <div>
                        <h2 :id="`${id}-title`" class="zj-dialog-title">{{ title }}</h2>
                        <p v-if="description" :id="`${id}-description`" class="zj-dialog-description">
                            {{ description }}
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    class="zj-dialog-close"
                    :aria-label="closeLabel"
                    :disabled="!dismissible"
                    @click="open = false"
                >
                    <CloseIcon class="zj-icon" aria-hidden="true" />
                </button>
            </component>
            <div class="zj-dialog-body"><slot /></div>
            <footer v-if="chrome === 'standard' && $slots.footer" class="zj-dialog-footer">
                <slot name="footer" />
            </footer>
        </div>
    </dialog>
</template>

<style scoped>
.zj-dialog {
    --_dialog-width: 30rem;
    --_dialog-face: var(--zj-dialog-surface, var(--zj-select-menu, #b7b9b8));
    inline-size: min(var(--_dialog-width), calc(100% - 32px));
    max-inline-size: none;
    max-block-size: calc(100% - 32px);
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--zj-border, #24262522);
    border-radius: 16px;
    color: var(--zj-ink, #101011);
    background: var(--_dialog-face);
    box-shadow: var(--zj-dialog-shadow, inset 0 1px #ffffff3d, 0 10px 32px #20252150);
}
.is-sm {
    --_dialog-width: 24rem;
}
.is-lg {
    --_dialog-width: 47rem;
}
.is-viewport {
    --_dialog-width: 100%;
}
.is-viewport > .zj-dialog-frame {
    block-size: calc(100dvh - 34px);
}
.is-viewport > .zj-dialog-frame > .zj-dialog-body {
    flex: 1;
    display: flex;
}
.zj-dialog::backdrop {
    background: var(--zj-backdrop, #20262274);
}
.zj-dialog-frame {
    display: flex;
    flex-direction: column;
    max-block-size: calc(100dvh - 34px);
    min-block-size: 0;
}
.zj-dialog-header,
.zj-dialog-footer {
    padding: 14px 16px;
}
.zj-dialog-header {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 10px;
    border-block-end: 1px solid var(--zj-border, #24262522);
}
.zj-dialog-heading {
    display: flex;
    align-items: center;
    gap: 10px;
    min-inline-size: 0;
}
.zj-dialog-title {
    margin: 0;
    font-size: var(--zj-text-title, 17px);
    font-weight: 400;
    overflow-wrap: anywhere;
}
.zj-dialog-description {
    margin: 4px 0 0;
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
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
.zj-dialog-close:hover:not(:disabled) {
    background: var(--zj-control-track, #222b2610);
}
.zj-dialog-close:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}
.zj-dialog-body {
    min-block-size: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 14px 16px;
}
.zj-dialog-footer {
    border-block-start: 1px solid var(--zj-border, #24262522);
}
.is-floating-close {
    --_dialog-close-inset: 26px;
    --_dialog-close-size: 32px;
    inline-size: min(var(--_dialog-width), calc(100% - 40px));
    max-block-size: calc(100% - 48px);
}
.is-floating-close > .zj-dialog-frame {
    max-block-size: calc(100dvh - 50px);
}
.is-floating-close > .zj-dialog-frame > .zj-dialog-header {
    display: contents;
}
.is-floating-close > .zj-dialog-frame > .zj-dialog-body {
    padding: 10px;
}
.zj-dialog-heading.is-visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
.is-floating-close > .zj-dialog-frame > .zj-dialog-header > .zj-dialog-close {
    position: absolute;
    z-index: 1;
    inset-block-start: var(--_dialog-close-inset);
    inset-inline-end: var(--_dialog-close-inset);
    inline-size: var(--_dialog-close-size);
    block-size: var(--_dialog-close-size);
    border: 1px solid var(--zj-border, #24262522);
    border-radius: 50%;
    color: var(--zj-ink, #101011);
    background: var(--_dialog-face);
}
.is-floating-close > .zj-dialog-frame > .zj-dialog-header > .zj-dialog-close:focus-visible {
    outline-offset: -4px;
}
.is-floating-close > .zj-dialog-frame > .zj-dialog-header > .zj-dialog-close:hover:not(:disabled) {
    background: color-mix(in srgb, var(--_dialog-face) 92%, black);
}
@media (forced-colors: active) {
    .zj-dialog,
    .zj-dialog .zj-dialog-close {
        border: 1px solid ButtonText;
    }
}
</style>
