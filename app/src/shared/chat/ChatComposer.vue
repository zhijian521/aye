<script setup lang="ts">
import { useTemplateRef } from 'vue'

import { Button, ZhijianIcons } from '../../ui'

const props = defineProps<{
    label: string
    placeholder?: string
    maxLength?: number
    disabled?: boolean
    readonly?: boolean
    canSend: boolean
    receiving?: boolean
    stopping?: boolean
    sendLabel: string
    stopLabel: string
}>()
const draft = defineModel<string>({ required: true })
const emit = defineEmits<{ submit: []; stop: [] }>()
const input = useTemplateRef<HTMLTextAreaElement>('input')

function focus() {
    input.value?.focus({ preventScroll: true })
}

function submit() {
    if (!props.canSend || props.disabled || props.readonly || props.receiving) return
    focus()
    emit('submit')
}

function keydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)
        return
    event.preventDefault()
    if (!event.repeat) submit()
}

function stop() {
    focus()
    emit('stop')
}

defineExpose({ focus })
</script>

<template>
    <div class="chat-composer">
        <slot name="context" />
        <textarea
            ref="input"
            data-pet-keys
            v-model="draft"
            :aria-label="label"
            :placeholder="placeholder"
            :maxlength="maxLength"
            :disabled="disabled"
            :readonly="readonly"
            rows="2"
            @keydown="keydown"
        />
        <div class="composer-toolbar">
            <div class="composer-attachments"><slot name="attachments" /></div>
            <div v-if="$slots.tools" class="composer-tools"><slot name="tools" /></div>
            <div class="composer-options"><slot name="options" /></div>
            <Button
                v-if="receiving"
                variant="primary"
                class="composer-send"
                :aria-label="stopLabel"
                :title="stopLabel"
                :loading="stopping"
                @click="stop"
            >
                <template #icon><ZhijianIcons.SquareIcon class="zj-icon" /></template>
            </Button>
            <Button
                v-else
                variant="primary"
                class="composer-send"
                :aria-label="sendLabel"
                :title="sendLabel"
                :disabled="!canSend || disabled || readonly"
                @click="submit"
            >
                <template #icon><ZhijianIcons.ArrowUpIcon class="zj-icon" /></template>
            </Button>
        </div>
        <slot />
    </div>
</template>

<style scoped>
.chat-composer {
    container-type: inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-sm);
    min-inline-size: 0;
    padding: var(--zj-space-md);
    border: 1px solid var(--zj-border);
    border-radius: calc(var(--zj-radius) + 14px);
    background: var(--zj-surface);
    box-shadow: var(--zj-compact-shadow);
}
textarea {
    box-sizing: border-box;
    inline-size: 100%;
    min-block-size: 3.25rem;
    max-block-size: var(--chat-composer-input-max, min(11rem, 26dvh));
    padding: 5px 8px;
    border: 0;
    border-radius: var(--zj-radius);
    color: var(--zj-ink);
    background: transparent;
    font: inherit;
    font-size: var(--zj-text-body, 14px);
    line-height: 1.55;
    field-sizing: content;
    resize: none;
    overflow: auto;
    user-select: text;
}
textarea::placeholder {
    color: var(--zj-muted);
}
textarea:focus-visible {
    outline: none;
}
.chat-composer:has(textarea:focus) {
    border-color: var(--zj-focus);
}
.chat-composer:has(textarea:focus-visible) {
    outline: 1px solid var(--zj-focus);
    outline-offset: -1px;
}
.composer-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
}
.composer-attachments {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    min-inline-size: 0;
}
.composer-tools {
    flex: 1;
    min-inline-size: 0;
}
.composer-options {
    display: flex;
    align-items: center;
    min-inline-size: 0;
    margin-inline-start: auto;
}
.composer-tools + .composer-options {
    max-inline-size: 43%;
}
@container (max-width: 31rem) {
    .composer-toolbar:has(.composer-tools) {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .composer-tools {
        grid-column: 1 / -1;
        grid-row: 1;
    }
    .composer-tools + .composer-options {
        max-inline-size: 100%;
    }
}
.composer-send {
    flex: none;
    inline-size: 36px;
    block-size: 36px;
    padding-inline: 0;
    border-radius: 50%;
}
.composer-send .zj-icon {
    inline-size: 17px;
    block-size: 17px;
}
@container (max-width: 26rem) {
    .composer-toolbar,
    .composer-options {
        gap: 2px;
    }
}
</style>
