<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { Copy, Minus, Square, X } from '@lucide/vue'
import { getCurrentWindow } from '@tauri-apps/api/window'

const appWindow = getCurrentWindow()
const maximized = ref(false)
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
    maximized.value = await appWindow.isMaximized()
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
        <Minus aria-hidden="true" />
      </button>
      <button type="button" :aria-label="maximized ? '还原' : '最大化'"
        :title="maximized ? '还原' : '最大化'" @click="perform('toggleMaximize')">
        <Copy v-if="maximized" aria-hidden="true" />
        <Square v-else aria-hidden="true" />
      </button>
      <button class="window-close" type="button" aria-label="关闭窗口" title="关闭窗口" @click="perform('close')">
        <X aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.window-toolbar { display: flex; flex: none; height: 30px; padding: 4px 5px 0 11px; }
.window-drag-region { flex: 1; min-width: 0; app-region: drag; }
.window-controls { display: flex; gap: 2px; }
.window-controls button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  color: #282a29;
  background: transparent;
  transition: background-color var(--rg-motion-fast, 140ms) ease-out, border-color var(--rg-motion-fast, 140ms) ease-out;
}
.window-controls button:hover { border-color: #ffffff38; background: #ffffff32; }
.window-controls button:active { background: #25282718; }
.window-controls .window-close:hover { border-color: #a63138; color: #fff; background: #a63138; }
.window-controls .window-close:active { background: #842329; }
.window-controls button:focus-visible { outline-offset: -2px; }
.window-controls svg { width: 14px; height: 14px; stroke-width: 1.65; pointer-events: none; }
</style>
