<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { t } from '../../localization'
import QuickComposer from './QuickComposer.vue'
import type { QuickDraft, QuickSource } from './useQuickComposer'

const props = defineProps<QuickSource & { draft: QuickDraft }>()
const emit = defineEmits<{ dismiss: []; done: [] }>()
const panel = useTemplateRef('panel')
const composer = useTemplateRef('composer')
const backdropPress = ref(false)

// WebView 关闭模态框时会恢复焦点，但可能将文本选区折叠到开头。
function rememberSelection(origin: Element | null) {
    if (origin instanceof HTMLTextAreaElement || origin instanceof HTMLInputElement) {
        const { selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft } = origin
        if (selectionStart === null) return
        const length = origin.value.length
        return () => {
            if (document.activeElement !== origin || origin.value.length !== length || origin.selectionStart === null)
                return
            origin.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined)
            origin.scrollTo(scrollLeft, scrollTop)
        }
    }
    if (!(origin instanceof HTMLElement && origin.isContentEditable)) return
    const selection = document.getSelection()
    if (!selection) return
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection
    if (!anchorNode || !focusNode || !origin.contains(anchorNode) || !origin.contains(focusNode)) return
    const valid = (node: Node, offset: number) =>
        origin.contains(node) && offset <= (node.nodeValue?.length ?? node.childNodes.length)
    return () => {
        if (document.activeElement === origin && valid(anchorNode, anchorOffset) && valid(focusNode, focusOffset))
            selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
    }
}
const restoreSelection = rememberSelection(document.activeElement)
onMounted(() => {
    panel.value?.showModal()
    composer.value?.focus()
})
onBeforeUnmount(() => {
    panel.value?.close()
    restoreSelection?.()
})
</script>

<template>
    <dialog
        ref="panel"
        class="zj-dialog quick-input-dialog"
        :aria-label="t('home.quickInput')"
        @cancel.prevent="emit('dismiss')"
        @pointerdown="backdropPress = $event.target === panel"
        @click="backdropPress && $event.target === panel && emit('dismiss')"
    >
        <QuickComposer ref="composer" v-bind="props" floating @done="emit('done')" />
    </dialog>
</template>

<style scoped>
.quick-input-dialog {
    inline-size: min(680px, calc(100% - 40px));
    max-inline-size: none;
    max-block-size: 73dvh;
    margin: 23dvh auto 0;
    padding: 0;
    border: 1px solid var(--zj-border);
    border-radius: calc(var(--zj-radius) + 10px);
    color: var(--zj-ink);
    background: var(--zj-dialog-surface, var(--zj-select-menu));
    box-shadow: var(--zj-dialog-shadow, var(--zj-popup-shadow));
    overscroll-behavior: contain;
}
@media (prefers-reduced-motion: no-preference) {
    .quick-input-dialog[open] {
        animation: quick-enter 160ms ease-out;
    }
    @keyframes quick-enter {
        from {
            opacity: 0;
            transform: translateY(7px);
        }
    }
}
</style>
