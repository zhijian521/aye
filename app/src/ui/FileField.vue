<script setup lang="ts">
import { onMounted, onBeforeUnmount, useTemplateRef, watchEffect } from 'vue'
import Button from './Button.vue'
import FieldFrame from './FieldFrame.vue'

defineOptions({ inheritAttrs: false })
defineProps<{
    label: string
    accept?: string
    disabled?: boolean
    description?: string
    error?: string
    chooseLabel?: string
    emptyLabel?: string
    clearLabel?: string
    clearAriaLabel?: string
}>()
const model = defineModel<File | null>({ required: true })
const input = useTemplateRef<HTMLInputElement>('input')
watchEffect(() => {
    const el = input.value
    if (!el || (el.files?.[0] ?? null) === model.value) return
    if (!model.value) el.value = ''
    else {
        const list = new DataTransfer()
        list.items.add(model.value)
        el.files = list.files
    }
})
function clear() {
    model.value = null
    input.value?.focus()
}
function reset(event: Event) {
    queueMicrotask(() => {
        if (!event.defaultPrevented && input.value) model.value = input.value.files?.[0] ?? null
    })
}
onMounted(() => input.value?.form?.addEventListener('reset', reset))
onBeforeUnmount(() => input.value?.form?.removeEventListener('reset', reset))
</script>

<template>
    <FieldFrame :label="label" :attrs="$attrs" :description="description" :error="error" v-slot="{ control }">
        <div class="file-row">
            <div class="file-face">
                <span class="file-picker">
                    <input
                        ref="input"
                        v-bind="control"
                        type="file"
                        :multiple="false"
                        :accept="accept"
                        :disabled="disabled"
                        class="file-native"
                        @change="model = ($event.currentTarget as HTMLInputElement).files?.[0] ?? null"
                    />
                    <span class="file-action" aria-hidden="true">{{ chooseLabel ?? '选择文件' }}</span>
                </span>
                <span class="file-name" :class="{ 'is-empty': !model }" :title="model?.name" aria-hidden="true">{{
                    model?.name ?? emptyLabel ?? '未选择文件'
                }}</span>
            </div>
            <Button
                v-if="model"
                size="sm"
                :disabled="disabled"
                :aria-label="clearAriaLabel ?? `清除${label}`"
                @click="clear"
                >{{ clearLabel ?? '清除' }}</Button
            >
        </div>
    </FieldFrame>
</template>

<style scoped>
.file-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-inline-size: 0;
}
.file-row > button {
    flex: none;
    white-space: nowrap;
}
.file-face {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 10px;
    min-inline-size: 0;
    min-block-size: 35px;
    padding: 3px;
    padding-inline-end: 10px;
    border-radius: var(--zj-radius, 10px);
    background: var(--zj-search-inset, #191a1a0d);
    box-shadow: var(--zj-field-shadow, inset 0 1px 2px #27272724, inset 0 -1px #ffffff24);
    font-size: var(--zj-text-control, 13px);
    line-height: 1.35;
}
.file-picker {
    position: relative;
    flex: none;
}
.file-native {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
}
.file-native:disabled {
    cursor: not-allowed;
}
.file-action {
    display: flex;
    align-items: center;
    justify-content: center;
    min-block-size: var(--zj-control-height-sm, 28px);
    /* 字形略偏上，校正文字位置，不移动按钮或点击区域。 */
    padding: 3px 9px 1px;
    border-radius: var(--zj-control-radius-inner, 7px);
    background-color: var(--zj-button-secondary-surface, #d9ddda6b);
    box-shadow: var(--zj-button-secondary-shadow, inset 0 1px 1px #ffffff60, 0 1px 2px #272a292e);
    font-size: var(--zj-text-caption, 12px);
    white-space: nowrap;
}
.file-native:hover:not(:disabled) + .file-action {
    background-color: var(--zj-button-secondary-hover, #d9ddda91);
}
.file-native:active:not(:disabled) + .file-action {
    box-shadow: inset 0 1px 3px #24282630;
}
.file-native:focus-visible + .file-action {
    outline: 2px solid var(--zj-focus, #263e35);
    outline-offset: -2px;
}
.file-name {
    min-inline-size: 0;
    padding-block-start: 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.file-name.is-empty {
    color: var(--zj-ui-muted, #425047);
}
.file-face:has(:disabled) {
    opacity: 0.58;
}
.file-face:has([aria-invalid='true']) {
    background: #6e252b23;
}
@media (forced-colors: active) {
    .file-face,
    .file-action {
        border: 1px solid ButtonText;
    }
    .file-native:focus-visible + .file-action {
        outline-color: Highlight;
    }
}
</style>
