<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue'

import { CheckIcon } from './icons'
import type { ContextMenuItem } from './types'

const emit = defineEmits<{ choose: [id: string, action: string] }>()
const menu = useTemplateRef<HTMLElement>('menu')
const actions = shallowRef<readonly ContextMenuItem[]>([])
const opened = ref(false)
let anchor: HTMLElement | undefined
const itemId = ref('')
const openedId = computed(() => (opened.value ? itemId.value : ''))

function close(restoreFocus = false) {
    menu.value?.hidePopover()
    opened.value = false
    if (restoreFocus && anchor?.isConnected) anchor.focus({ preventScroll: true })
    anchor = undefined
}

async function show(event: MouseEvent | KeyboardEvent, id: string, items: readonly ContextMenuItem[]) {
    const surface = menu.value
    if (!surface || !items.length || !(event.currentTarget instanceof HTMLElement)) return
    if (event instanceof KeyboardEvent && event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))
        return
    event.preventDefault()
    const target = event.currentTarget
    const bounds = target.getBoundingClientRect()
    const pointer =
        event instanceof MouseEvent && event.type === 'contextmenu' && (event.clientX !== 0 || event.clientY !== 0)
    const x = pointer ? event.clientX : bounds.left
    const y = pointer ? event.clientY : bounds.bottom
    close()
    anchor = event.target instanceof Element ? (event.target.closest<HTMLElement>('button') ?? target) : target
    itemId.value = id
    actions.value = items
    await nextTick()
    if (!anchor || !target.isConnected || !surface.isConnected) return
    surface.showPopover()
    opened.value = true
    const position = surface.getBoundingClientRect()
    surface.style.left = Math.max(4, Math.min(x, window.innerWidth - position.width - 4)) + 'px'
    const top =
        !pointer && y + position.height + 6 > innerHeight && bounds.top > position.height
            ? bounds.top - position.height - 5
            : y + 4
    surface.style.top = Math.max(4, Math.min(top, window.innerHeight - position.height - 4)) + 'px'
    const firstAction =
        surface.querySelector<HTMLElement>('button[aria-checked=true]:enabled') ??
        surface.querySelector<HTMLElement>('button:enabled') ??
        surface
    firstAction.scrollIntoView({ block: 'nearest' })
    firstAction.focus({ preventScroll: true })
}

function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') {
            event.stopPropagation()
            event.preventDefault()
        }
        close(true)
        return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const buttons = Array.from(menu.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    if (!buttons.length) return
    const current = buttons.findIndex((button) => button === event.target)
    const next =
        event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : current < 0
                ? event.key === 'ArrowUp'
                    ? buttons.length - 1
                    : 0
                : (current + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
    buttons[next]?.focus()
}

function choose(action: string) {
    close(true)
    emit('choose', itemId.value, action)
}

function syncOpen() {
    opened.value = menu.value?.matches(':popover-open') ?? false
}

defineExpose({ show, close, opened, openedId })
</script>

<template>
    <div
        ref="menu"
        popover="auto"
        role="menu"
        class="zj-context-menu"
        tabindex="-1"
        @keydown="keydown"
        @toggle="syncOpen"
    >
        <button
            v-for="action in actions"
            :key="action.id"
            type="button"
            :role="action.checked === undefined ? 'menuitem' : 'menuitemradio'"
            :aria-checked="action.checked"
            tabindex="-1"
            :disabled="action.disabled"
            :class="{ divider: action.divider, danger: action.danger }"
            @click="choose(action.id)"
        >
            <component :is="action.icon" v-if="action.icon" class="zj-icon" aria-hidden="true" />
            <span
                >{{ action.label }}<small v-if="action.hint">{{ action.hint }}</small></span
            >
            <kbd v-if="action.shortcut" aria-hidden="true">{{ action.shortcut }}</kbd>
            <CheckIcon v-if="action.checked" class="zj-icon" aria-hidden="true" />
        </button>
    </div>
</template>

<style scoped>
.zj-context-menu {
    position: fixed;
    inset: auto;
    margin: 0;
    min-inline-size: 8rem;
    max-inline-size: min(19rem, calc(100vw - 8px));
    max-block-size: min(21rem, 48dvh);
    overflow-y: auto;
    overscroll-behavior: contain;
    box-shadow: var(--zj-compact-shadow);
    padding: 4px;
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    background: var(--zj-select-menu, Canvas);
    color: var(--zj-ink);
}
button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--zj-space-sm);
    overflow-wrap: anywhere;
    inline-size: 100%;
    border: 0;
    border-radius: var(--zj-radius);
    padding: 6px 10px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--zj-text-caption, 12px);
    text-align: start;
}
button:not(:disabled):is(:hover, :focus-visible) {
    background: var(--zj-control-track);
}
button[aria-checked] {
    min-inline-size: 12rem;
    padding-block: 9px;
    font-size: var(--zj-text-control);
}
button[aria-checked='true'] {
    color: var(--zj-ink);
    background: var(--zj-panel-quiet-background);
}
small {
    display: block;
    margin-block-start: 3px;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.zj-icon {
    flex: none;
}
button span {
    flex: 1;
}
button.divider {
    margin-block-start: 6px;
    position: relative;
}
button.divider::before {
    content: '';
    position: absolute;
    inset: -3px 6px auto;
    border-block-start: 1px solid var(--zj-border);
}
button.danger {
    color: var(--zj-status-danger-ink);
}
kbd {
    font: inherit;
    color: var(--zj-muted);
}
button:disabled {
    opacity: 0.55;
}
</style>
