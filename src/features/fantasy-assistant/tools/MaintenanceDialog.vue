<script setup lang="ts">
import { ref, useTemplateRef, watchPostEffect } from 'vue'
import { t, type MessageKey } from '../../../localization'

import type { MaintenanceViewer } from '../../../contracts/maintenance'
import { Button, Dialog } from '../../../ui'

const MAINTENANCE_URL = 'https://xyq.163.com/news/update/'

const props = defineProps<{ title: string; viewer?: MaintenanceViewer }>()
const open = defineModel<boolean>('open', { required: true })
const host = useTemplateRef<HTMLElement>('host')
const ready = ref(false)
const error = ref<MessageKey>()
let layoutQueue = Promise.resolve()

async function perform(action: () => Promise<void>, message: MessageKey) {
  error.value = undefined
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
  error.value = undefined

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
          error.value = 'fantasy.maintenance.openFailed'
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
  <Dialog v-model:open="open" :close-label="t('common.closeDialog')" :title="title" :description="t('fantasy.maintenance.source')" size="viewport" chrome="floating-close">
    <div v-if="open && viewer" ref="host" class="notice-browser" :tabindex="ready ? 0 : -1"
      role="group" :aria-label="t('fantasy.maintenance.body')" @focus="ready && perform(viewer.focus, 'fantasy.maintenance.focusFailed')">
      <div v-if="error" class="notice-message">
        <p role="alert">{{ t(error) }}</p>
        <Button v-if="!ready" size="sm" @click="perform(viewer.openExternal, 'fantasy.maintenance.browserFailed')">
          {{ t('fantasy.maintenance.openBrowser') }}
        </Button>
      </div>
      <p v-else-if="!ready" role="status">{{ t('fantasy.maintenance.loading') }}</p>
    </div>
    <div v-else-if="open" class="notice-browser">
      <div class="notice-message">
        <p>{{ t('fantasy.maintenance.noDesktop') }}</p>
        <a :href="MAINTENANCE_URL" target="_blank" rel="noopener noreferrer">{{ t('fantasy.maintenance.openTab') }}</a>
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
