<script setup lang="ts">
import { CircleCheckIcon, CircleCloseIcon, CloseIcon, InfoIcon, WarningIcon } from './icons'
import { useTemplateRef } from 'vue'

import Button from './Button.vue'
import IconButton from './IconButton.vue'
import type { MessageQueue } from './message'

const props = defineProps<{ queue: MessageQueue; dismissLabel?: (text: string) => string }>()
const icons = { info: InfoIcon, success: CircleCheckIcon, warning: WarningIcon, error: CircleCloseIcon }
const host = useTemplateRef<HTMLElement>('host')
let actionReturnFocus: HTMLElement | undefined
let focusedActionId: number | undefined

function focusAction(id: number) {
  const action = host.value?.querySelector<HTMLButtonElement>(`[data-message-id="${id}"] .message-action`)
  if (!action) return
  const active = document.activeElement
  if (active instanceof HTMLElement && !host.value?.contains(active)) actionReturnFocus = active
  focusedActionId = id
  action.focus({ preventScroll: true })
}

function deactivateLeavingItem(element: Element) {
  if (!(element instanceof HTMLElement)) return
  if (element.dataset.messageId === String(focusedActionId)) {
    if (element.contains(document.activeElement) && actionReturnFocus?.isConnected) actionReturnFocus.focus({ preventScroll: true })
    focusedActionId = undefined
    actionReturnFocus = undefined
  }
  element.inert = true
}

defineExpose({ focusAction })

function resumeIfIdle(id: number, event: Event) {
  const item = event.currentTarget
  if (!(item instanceof HTMLElement)) return
  if (event.type === 'focusout' && (item.matches(':hover') || item.contains((event as FocusEvent).relatedTarget as Node))) return
  if (event.type === 'pointerleave' && item.contains(document.activeElement)) return
  props.queue.resume(id)
}
</script>

<template>
  <div ref="host" class="message-host">
    <div class="message-announcer" role="status" aria-live="polite" aria-atomic="false" aria-relevant="additions text">
      <span v-for="item in queue.items.value" :key="item.id">{{ item.action ? `${item.text} · ${item.action.label}` : item.text }}</span>
    </div>
    <TransitionGroup name="message" tag="div" class="message-stack" @before-leave="deactivateLeavingItem">
      <div v-for="item in queue.items.value" :key="item.id" class="message-item" :class="{ 'has-action': item.action }" :data-message-id="item.id" :data-tone="item.tone"
        @pointerenter="queue.pause(item.id)" @pointerleave="resumeIfIdle(item.id, $event)"
        @focusin="queue.pause(item.id)" @focusout="resumeIfIdle(item.id, $event)">
        <component :is="icons[item.tone]" class="zj-icon message-icon" aria-hidden="true" />
        <span class="message-text" aria-hidden="true">{{ item.text }}</span>
        <Button v-if="item.action" class="message-action" size="sm" variant="ghost" @click="item.action.onClick($event)">{{ item.action.label }}</Button>
        <IconButton class="message-close" :icon="CloseIcon" size="sm" :label="dismissLabel?.(item.text) ?? `关闭提示：${item.text}`" @click="queue.dismiss(item.id)" />
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.message-host {
  position: fixed;
  z-index: var(--zj-message-z-index, 100);
  inset: var(--zj-message-top, 28px) 12px auto;
  pointer-events: none;
}
.message-announcer { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
.message-stack { display: grid; justify-items: center; gap: 7px; }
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
  font-size: 13px;
  font-weight: 400;
  line-height: 1.4;
  pointer-events: auto;
}
.message-item[data-tone='success'] { --_message-accent: var(--zj-status-success-ink, #28513a); }
.message-item[data-tone='warning'] { --_message-accent: var(--zj-status-warning-ink, #654519); }
.message-item[data-tone='error'] { --_message-accent: var(--zj-status-danger-ink, #722e39); }
.message-icon { --zj-icon-accent: initial; inline-size: 16px; block-size: 16px; color: var(--_message-accent); }
.message-text { overflow-wrap: anywhere; }
.message-item.has-action { grid-template-columns: auto minmax(0, 1fr) auto auto; }
.message-action { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.message-close { --zj-icon-size: 12px; color: inherit; }
.message-enter-active, .message-leave-active, .message-move { transition: opacity 160ms ease, transform 160ms ease; }
.message-enter-from, .message-leave-to { opacity: 0; transform: translateY(-5px); }
.message-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
  .message-enter-active, .message-leave-active, .message-move { transition: none; }
}
</style>
