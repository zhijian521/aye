<script setup lang="ts">
import { t } from '../localization'
import { onMounted, onUnmounted } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { vTooltip } from '../ui'
import { CloseIcon, MinusIcon, RestoreWindowIcon, SquareIcon } from '../ui/icons'

type ResizeDirection = Parameters<ReturnType<typeof getCurrentWindow>['startResizeDragging']>[0]

const appWindow = getCurrentWindow()
const maximized = defineModel<boolean>('maximized', { required: true })
const resizeDirections: readonly ResizeDirection[] = [
    'North',
    'East',
    'South',
    'West',
    'NorthWest',
    'NorthEast',
    'SouthWest',
    'SouthEast',
]
let unlisten: (() => void) | undefined
let disposed = false
let stateRequest = 0
let dragOrigin: { x: number; y: number } | undefined

function prepareDrag(event: MouseEvent) {
    dragOrigin = { x: event.clientX, y: event.clientY }
}

function clearDrag() {
    dragOrigin = undefined
}

function dragWindow(event: MouseEvent) {
    if (!dragOrigin || event.buttons !== 1) return
    const distance = Math.hypot(event.clientX - dragOrigin.x, event.clientY - dragOrigin.y)
    if (distance < 3) return
    clearDrag()
    void perform('startDragging')
}

async function resizeWindow(direction: ResizeDirection) {
    if (maximized.value) return
    try {
        await appWindow.startResizeDragging(direction)
    } catch (error) {
        console.error('Could not start window resize', direction, error)
    }
}

async function syncMaximized() {
    const request = ++stateRequest
    try {
        const state = await appWindow.isMaximized()
        if (!disposed && request === stateRequest) maximized.value = state
    } catch (error) {
        console.error('Could not read the window state', error)
    }
}

onMounted(async () => {
    try {
        const stop = await appWindow.onResized(syncMaximized)
        if (disposed) {
            stop()
            return
        }
        unlisten = stop
    } catch (error) {
        console.error('Could not observe window resizing', error)
    }
    if (!disposed) await syncMaximized()
})

onUnmounted(() => {
    disposed = true
    unlisten?.()
})

async function perform(action: 'minimize' | 'toggleMaximize' | 'close' | 'startDragging') {
    try {
        await appWindow[action]()
        if (action === 'toggleMaximize') await syncMaximized()
    } catch (error) {
        console.error('Could not perform window action', action, error)
    }
}
</script>

<template>
    <template v-if="!maximized">
        <div
            v-for="direction in resizeDirections"
            :key="direction"
            class="window-resize-edge"
            :data-direction="direction"
            aria-hidden="true"
            @mousedown.left.prevent="resizeWindow(direction)"
        ></div>
    </template>
    <div
        class="window-drag-region"
        aria-hidden="true"
        @mousedown.left.prevent="prepareDrag"
        @mousemove="dragWindow"
        @mouseup="clearDrag"
        @mouseleave="clearDrag"
        @dblclick.left="perform('toggleMaximize')"
    ></div>
    <div class="window-controls" role="group" :aria-label="t('window.controls')">
        <button
            type="button"
            :aria-label="t('window.minimize')"
            v-tooltip:bottom="t('window.minimize')"
            @click="perform('minimize')"
        >
            <MinusIcon />
        </button>
        <button
            type="button"
            :aria-label="t(maximized ? 'window.restore' : 'window.maximize')"
            v-tooltip:bottom="t(maximized ? 'window.restore' : 'window.maximize')"
            @click="perform('toggleMaximize')"
        >
            <RestoreWindowIcon v-if="maximized" />
            <SquareIcon v-else />
        </button>
        <button
            class="window-close"
            type="button"
            :aria-label="t('window.close')"
            v-tooltip:bottom="t('window.close')"
            @click="perform('close')"
        >
            <CloseIcon />
        </button>
    </div>
</template>

<style scoped>
.window-resize-edge {
    /* 透明外圈可能透传鼠标，命中区延伸到面板边缘，四角避开圆角空白。 */
    --edge: calc(var(--workspace-window-inset, 10px) + 4px);
    --corner: calc(var(--workspace-window-inset, 10px) + 12px);
    position: fixed;
    z-index: 10;
    user-select: none;
}
.window-resize-edge:is([data-direction='North'], [data-direction='South']) {
    inset-inline: var(--corner);
    block-size: var(--edge);
    cursor: ns-resize;
}
.window-resize-edge:is([data-direction='West'], [data-direction='East']) {
    inset-block: var(--corner);
    inline-size: var(--edge);
    cursor: ew-resize;
}
.window-resize-edge:is(
    [data-direction='NorthWest'],
    [data-direction='NorthEast'],
    [data-direction='SouthWest'],
    [data-direction='SouthEast']
) {
    inline-size: var(--corner);
    block-size: var(--corner);
}
.window-resize-edge:is([data-direction='North'], [data-direction='NorthWest'], [data-direction='NorthEast']) {
    top: 0;
}
.window-resize-edge:is([data-direction='South'], [data-direction='SouthWest'], [data-direction='SouthEast']) {
    bottom: 0;
}
.window-resize-edge:is([data-direction='West'], [data-direction='NorthWest'], [data-direction='SouthWest']) {
    left: 0;
}
.window-resize-edge:is([data-direction='East'], [data-direction='NorthEast'], [data-direction='SouthEast']) {
    right: 0;
}
.window-resize-edge:is([data-direction='NorthWest'], [data-direction='SouthEast']) {
    cursor: nwse-resize;
}
.window-resize-edge:is([data-direction='NorthEast'], [data-direction='SouthWest']) {
    cursor: nesw-resize;
}
.window-drag-region {
    align-self: stretch;
    flex: 1;
    min-width: 0;
    user-select: none;
}
.window-controls {
    display: flex;
    flex: none;
    gap: 2px;
}
.window-controls button {
    display: grid;
    place-items: center;
    width: 30px;
    height: 24px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 6px;
    color: var(--zj-display-muted, #343635);
    background: transparent;
    transition:
        background-color var(--zj-motion-fast, 140ms) ease-out,
        border-color var(--zj-motion-fast, 140ms) ease-out;
}
.window-controls button:hover {
    border-color: #ffffff38;
    background: var(--zj-menu-hover, #ffffff32);
}
.window-controls button:active {
    background: #25282718;
}
.window-controls .window-close:hover {
    border-color: #a63138;
    color: #fff;
    background: #a63138;
}
.window-controls .window-close:active {
    background: #842329;
}
.window-controls button:focus-visible {
    outline-offset: -2px;
}
.window-controls svg {
    width: 14px;
    height: 14px;
    --zj-icon-stroke-width: 1.875;
    pointer-events: none;
}
</style>
