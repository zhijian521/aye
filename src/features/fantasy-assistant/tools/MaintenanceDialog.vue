<script setup lang="ts">
import { ref, useTemplateRef, watchPostEffect } from 'vue'

import type { MaintenanceViewer } from '../../../contracts/maintenance'
import { Button, Dialog } from '../../../ui'

const MAINTENANCE_URL = 'https://xyq.163.com/news/update/'

const props = defineProps<{ title: string; viewer?: MaintenanceViewer }>()
const open = defineModel<boolean>('open', { required: true })
const host = useTemplateRef<HTMLElement>('host')
const ready = ref(false)
const error = ref('')
let layoutQueue = Promise.resolve()

async function perform(action: () => Promise<void>, message: string) {
  error.value = ''
  try { await action() }
  catch { if (open.value) error.value = message }
}

watchPostEffect((onCleanup) => {
  const { viewer } = props
  const element = host.value
  const close = element?.closest('dialog')?.querySelector('button')
  if (!open.value || !viewer || !element || !close) return

  let disposed = false
  let layoutPending = false
  let stopKeyboard: (() => void) | undefined
  ready.value = false
  error.value = ''

  const requestLayout = () => {
    if (layoutPending || disposed) return
    layoutPending = true
    layoutQueue = layoutQueue.then(async () => {
      layoutPending = false
      if (disposed) return
      const bounds = element.getBoundingClientRect()
      if (bounds.width <= 0 || bounds.height <= 0) return
      try {
        await viewer.show(bounds, close.getBoundingClientRect())
        if (!disposed) ready.value = true
      } catch {
        if (!disposed) {
          ready.value = false
          error.value = '无法打开公告网页，可以在系统浏览器查看。'
        }
      }
    })
  }

  const observer = new ResizeObserver(requestLayout)
  observer.observe(element)
  observer.observe(close)
  window.addEventListener('resize', requestLayout)
  void viewer.onKeyboard((action) => {
    if (disposed) return
    if (action === 'dismiss') open.value = false
    else close.focus()
  }).then((stop) => {
    if (disposed) stop()
    else stopKeyboard = stop
  }).catch(console.error)

  onCleanup(() => {
    disposed = true
    observer.disconnect()
    window.removeEventListener('resize', requestLayout)
    stopKeyboard?.()
    // 先结束旧弹窗的定位，再关闭其子视图；重新打开也会按此顺序执行。
    layoutQueue = layoutQueue.then(viewer.hide).catch(console.error)
  })
})
</script>

<template>
  <Dialog v-model:open="open" :title="title" description="网易梦幻西游官网" size="viewport" chrome="floating-close">
    <div v-if="open && viewer" ref="host" class="notice-browser" :tabindex="ready ? 0 : -1"
      role="group" aria-label="公告网页正文" @focus="ready && perform(viewer.focus, '无法聚焦公告网页。')">
      <div v-if="error" class="notice-message">
        <p role="alert">{{ error }}</p>
        <Button v-if="!ready" size="sm" @click="perform(viewer.openExternal, '无法打开系统浏览器，请稍后重试。')">
          在系统浏览器查看
        </Button>
      </div>
      <p v-else-if="!ready" role="status">正在打开公告网页…</p>
    </div>
    <div v-else-if="open" class="notice-browser">
      <div class="notice-message">
        <p>网页预览不包含桌面浏览器组件。</p>
        <a :href="MAINTENANCE_URL" target="_blank" rel="noopener noreferrer">在新标签页查看官网公告</a>
      </div>
    </div>
  </Dialog>
</template>

<style scoped>
.notice-browser {
  display: flex;
  flex: 1;
  min-inline-size: 0;
  min-block-size: 0;
  align-items: center;
  justify-content: center;
  padding: 12px;
  border-radius: var(--zj-radius, 10px);
  background: var(--zj-panel-quiet-background, #ffffff19);
  color: var(--zj-muted, #424746);
  text-align: center;
  overflow-wrap: anywhere;
}
.notice-browser p { margin: 0; }
.notice-message { display: grid; justify-items: center; gap: 10px; }
</style>
