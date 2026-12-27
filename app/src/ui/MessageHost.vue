<script setup lang="ts">
import { CircleCheckIcon, CircleCloseIcon, CloseIcon, InfoIcon, WarningIcon } from './icons'
import { useTemplateRef } from 'vue'
import type { Component } from 'vue'

import Button from './Button.vue'
import IconButton from './IconButton.vue'
import type { MessageQueue } from './message'

const props = defineProps<{
    queue: MessageQueue
    placement?: 'top-center' | 'top-end'
    icon?: Component
    dismissLabel?: (text: string) => string
}>()
const emit = defineEmits<{ dismiss: [id: number] }>()
const icons = { info: InfoIcon, success: CircleCheckIcon, warning: WarningIcon, error: CircleCloseIcon }
const host = useTemplateRef<HTMLElement>('host')
const returnFocus = new Map<number, HTMLElement>()

function focusAction(id: number) {
    const action = host.value?.querySelector<HTMLButtonElement>(`[data-message-id="${id}"] .message-action`)
    if (!action) return
    const active = document.activeElement
    if (active instanceof HTMLElement && !host.value?.contains(active) && active !== document.body)
        returnFocus.set(id, active)
    action.focus({ preventScroll: true })
}

function rememberReturnFocus(id: number, event: FocusEvent) {
    const previous = event.relatedTarget
    if (previous instanceof HTMLElement && !host.value?.contains(previous) && previous !== document.body)
        returnFocus.set(id, previous)
}

function deactivateLeavingItem(element: Element) {
    if (!(element instanceof HTMLElement)) return
    const id = Number(element.dataset.messageId)
    const activeElement = document.activeElement
    if (element.contains(activeElement)) {
        const previous = returnFocus.get(id)
        if (previous?.isConnected) previous.focus({ preventScroll: true })
        if (document.activeElement === activeElement) {
            const remainingIds = new Set(props.queue.items.value.map((item) => String(item.id)))
            const next = [...(host.value?.querySelectorAll<HTMLElement>('.message-item') ?? [])]
                .find((item) => item !== element && !item.inert && remainingIds.has(item.dataset.messageId ?? ''))
                ?.querySelector<HTMLButtonElement>('.message-close')
            if (next) next.focus({ preventScroll: true })
        }
    }
    returnFocus.delete(id)
    element.inert = true
}

defineExpose({ focusAction })

function resumeIfIdle(id: number, event: Event) {
    const item = event.currentTarget
    if (!(item instanceof HTMLElement)) return
    if (
        event.type === 'focusout' &&
        (item.matches(':hover') || item.contains((event as FocusEvent).relatedTarget as Node))
    )
        return
    if (event.type === 'pointerleave' && item.contains(document.activeElement)) return
    props.queue.resume(id)
}

function dismiss(id: number) {
    props.queue.dismiss(id)
    emit('dismiss', id)
}

function pauseAndRememberFocus(id: number, event: FocusEvent) {
    props.queue.pause(id)
    rememberReturnFocus(id, event)
}
</script>

<template>
    <div ref="host" class="message-host" :class="{ 'is-top-end': placement === 'top-end' }">
        <div
            class="message-announcer"
            role="status"
            aria-live="polite"
            aria-atomic="false"
            aria-relevant="additions text"
        >
            <span v-for="item in queue.items.value" :key="item.id">{{
                item.action
                    ? `${item.text} · ${item.action.label}${item.secondaryAction ? ' · ' + item.secondaryAction.label : ''}`
                    : item.text
            }}</span>
        </div>
        <TransitionGroup name="message" tag="div" class="message-stack" @before-leave="deactivateLeavingItem">
            <div
                v-for="item in queue.items.value"
                :key="item.id"
                class="message-item"
                :class="{ 'has-action': item.action, 'has-secondary': item.action && item.secondaryAction }"
                :data-message-id="item.id"
                :data-tone="item.tone"
                @pointerenter="queue.pause(item.id)"
                @pointerleave="resumeIfIdle(item.id, $event)"
                @focusin="pauseAndRememberFocus(item.id, $event)"
                @focusout="resumeIfIdle(item.id, $event)"
            >
                <component :is="icon ?? icons[item.tone]" class="zj-icon message-icon" aria-hidden="true" />
                <span class="message-text" aria-hidden="true">{{ item.text }}</span>
                <Button
                    v-if="item.action"
                    class="message-action"
                    size="sm"
                    variant="ghost"
                    @click="item.action.onClick($event)"
                    >{{ item.action.label }}</Button
                >
                <Button
                    v-if="item.action && item.secondaryAction"
                    class="message-action"
                    size="sm"
                    variant="ghost"
                    @click="item.secondaryAction.onClick($event)"
                    >{{ item.secondaryAction.label }}</Button
                >
                <IconButton
                    class="message-close"
                    :icon="CloseIcon"
                    size="sm"
                    :label="dismissLabel?.(item.text) ?? `关闭提示：${item.text}`"
                    @click="dismiss(item.id)"
                />
            </div>
        </TransitionGroup>
    </div>
</template>

<style scoped>
.message-host {
    position: fixed;
    z-index: var(--zj-message-z-index, 100);
    inset: var(--zj-message-top, var(--_message-top, 28px)) 12px auto;
    pointer-events: none;
}
.message-announcer {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
}
.message-stack {
    display: grid;
    justify-items: center;
    gap: 7px;
}
.message-host.is-top-end {
    --_message-top: 64px;
    inset-inline-end: 36px;
}
.is-top-end .message-stack {
    justify-items: end;
}
.message-item {
    --_message-accent: var(--zj-status-neutral-ink, #464e4a);
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    max-inline-size: min(100%, 28rem);
    box-sizing: border-box;
    padding: 4px 6px 4px 11px;
    border: 1px solid var(--zj-border, #24262522);
    border-radius: var(--zj-control-radius, 10px);
    background: var(--zj-surface, #a8a8a8);
    box-shadow:
        inset 0 1px #ffffff38,
        inset 0 -1px #181c1b25,
        0 1px 0 #181c1b38,
        0 4px 12px #181c1b24;
    color: var(--zj-ink, #101011);
    font: inherit;
    font-size: var(--zj-text-control, 13px);
    font-weight: 400;
    line-height: 1.4;
    pointer-events: auto;
}
.is-top-end .message-item {
    padding-block: 10px;
}
.message-item[data-tone='success'] {
    --_message-accent: var(--zj-status-success-ink, #28513a);
}
.message-item[data-tone='warning'] {
    --_message-accent: var(--zj-status-warning-ink, #654519);
}
.message-item[data-tone='error'] {
    --_message-accent: var(--zj-status-danger-ink, #722e39);
}
.message-icon {
    --zj-icon-accent: initial;
    inline-size: 16px;
    block-size: 16px;
    color: var(--_message-accent);
}
.message-text {
    overflow-wrap: anywhere;
}
.message-item.has-action {
    grid-template-columns: auto minmax(0, 1fr) auto auto;
}
.message-item.has-secondary {
    grid-template-columns: auto minmax(0, 1fr) auto auto auto;
}
.message-action {
    color: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
}
.message-close {
    --zj-icon-size: 12px;
    color: inherit;
}
.message-leave-active {
    pointer-events: none;
}
.is-top-end .message-leave-active {
    position: absolute;
    inset-inline-end: 0;
}
@media (prefers-reduced-motion: no-preference) {
    .message-enter-active,
    .message-leave-active,
    .message-move {
        transition:
            opacity 160ms ease,
            transform 160ms ease;
    }
    .message-enter-from,
    .message-leave-to {
        opacity: 0;
        transform: translateY(-5px);
    }
    .is-top-end .message-enter-active {
        transition:
            opacity 220ms ease-out,
            transform 220ms ease-out;
    }
    .is-top-end .message-leave-active {
        transition:
            opacity 240ms ease-in,
            transform 240ms ease-in;
    }
    .is-top-end .message-enter-from,
    .is-top-end .message-leave-to {
        transform: translateX(16px);
    }
    .is-top-end:dir(rtl) .message-enter-from,
    .is-top-end:dir(rtl) .message-leave-to {
        transform: translateX(-16px);
    }
}
</style>
