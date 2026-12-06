<script setup lang="ts">
import { onMounted, onBeforeUnmount, useTemplateRef, watchEffect } from 'vue'
import Button from './Button.vue'
import FieldFrame from './FieldFrame.vue'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string; accept?: string; disabled?: boolean; description?: string; error?: string }>()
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
  queueMicrotask(() => { if (!event.defaultPrevented && input.value) model.value = input.value.files?.[0] ?? null })
}
onMounted(() => input.value?.form?.addEventListener('reset', reset))
onBeforeUnmount(() => input.value?.form?.removeEventListener('reset', reset))
</script>

<template>
  <FieldFrame :label="label" :attrs="$attrs" :description="description" :error="error" v-slot="{ control }">
    <div class="file-row">
      <div class="file-face">
        <span class="file-action" aria-hidden="true">选择文件</span><span class="file-name" aria-hidden="true">{{ model?.name ?? '未选择文件' }}</span>
        <input ref="input" v-bind="control" type="file" :multiple="false" :accept="accept" :disabled="disabled" class="file-native"
        @change="model = ($event.currentTarget as HTMLInputElement).files?.[0] ?? null" />
      </div>
      <Button v-if="model" size="sm" :disabled="disabled" :aria-label="`清除${label}`" @click="clear">清除</Button>
    </div>
  </FieldFrame>
</template>

<style scoped>
.file-row { display: flex; align-items: center; gap: 6px; min-inline-size: 0; }
.file-row > button { flex: none; white-space: nowrap; }
.file-face { position: relative; display: flex; flex: 1; align-items: center; gap: 8px; min-inline-size: 0; min-block-size: 35px; padding: 1px 10px 0; border-radius: var(--zj-radius, 10px); background: var(--zj-search-inset, #191a1a0d); box-shadow: inset 0 1px 2px #27272724, inset 0 -1px #ffffff24; font-size: 13px; line-height: 1.35; }
.file-action { flex: none; padding-inline-end: 8px; border-inline-end: 1px solid var(--zj-border); }
.file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-native { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; opacity: 0; cursor: pointer; }
.file-face:has(:focus-visible) { outline: 2px solid var(--zj-focus); outline-offset: 2px; }
.file-face:has(:disabled) { opacity: .58; }
.file-face:has([aria-invalid=true]) { background: #6e252b23; }
@media (forced-colors: active) { .file-face { border: 1px solid ButtonText; } }
</style>
