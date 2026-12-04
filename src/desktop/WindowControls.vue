<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'

const appWindow = getCurrentWindow()
const maximized = defineModel<boolean>('maximized', { required: true })
let unlisten: (() => void) | undefined
let disposed = false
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

async function syncMaximized() {
  try {
    const state = await appWindow.isMaximized()
    if (!disposed) maximized.value = state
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
  <div class="window-toolbar">
    <slot />
    <div class="window-drag-region" aria-hidden="true"
      @mousedown.left.prevent="prepareDrag" @mousemove="dragWindow" @mouseup="clearDrag" @mouseleave="clearDrag"
      @dblclick.left="perform('toggleMaximize')"></div>
    <div class="window-controls" role="group" aria-label="窗口控制">
      <button type="button" aria-label="最小化" title="最小化" @click="perform('minimize')">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" /></svg>
      </button>
      <button type="button" :aria-label="maximized ? '还原' : '最大化'"
        :title="maximized ? '还原' : '最大化'" @click="perform('toggleMaximize')">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <template v-if="maximized">
            <path d="M6.25 4.65V3.7c0-.5.4-.9.9-.9h5.15c.5 0 .9.4.9.9v5.15c0 .5-.4.9-.9.9h-.95" />
            <rect x="2.8" y="6.1" width="7.1" height="7.1" rx=".9" />
          </template>
          <rect v-else x="3.5" y="3.5" width="9" height="9" rx="1" />
        </svg>
      </button>
      <button class="window-close" type="button" aria-label="关闭窗口" title="关闭窗口" @click="perform('close')">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.window-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  margin-inline: var(--desktop-content-inset, 12px);
  padding-block-start: 2px;
}
.window-drag-region { align-self: stretch; flex: 1; min-width: 0; user-select: none; }
.window-controls { display: flex; flex: none; gap: 2px; }
.window-controls button {
  display: grid;
  place-items: center;
  width: 30px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  color: #343635;
  background: transparent;
  transition: background-color var(--zj-motion-fast, 140ms) ease-out, border-color var(--zj-motion-fast, 140ms) ease-out;
}
.window-controls button:hover { border-color: #ffffff38; background: #ffffff32; }
.window-controls button:active { background: #25282718; }
.window-controls .window-close:hover { border-color: #a63138; color: #fff; background: #a63138; }
.window-controls .window-close:active { background: #842329; }
.window-controls button:focus-visible { outline-offset: -2px; }
.window-controls svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.25;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}
</style>
