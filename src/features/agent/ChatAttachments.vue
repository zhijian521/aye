<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import type { ChatAttachment } from '../../contracts/agent-chat'
import { providerError, type AgentProvider, type ProviderError } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, InlineNotice, ZhijianIcons } from '../../ui'
import type { ChatSession } from './chat'

const props = defineProps<{ chat: ChatSession; api?: AgentProvider; editId: string; dirty: boolean }>()
const { state, service, key, imageTarget, needsImages, receiving, current } = props.chat
const input = useTemplateRef<HTMLInputElement>('input')
const invalid = ref(false)
const checking = ref(false)
const failure = ref<ProviderError>()
const locked = computed(() => receiving.value || state.loading || !!state.transfer || !!current.value?.archived || !service.value)
const verified = computed(() => imageTarget.value === state.vision)
let generation = 0
function reset() {
  ++generation
  state.readingFiles = false
  invalid.value = checking.value = false
  failure.value = undefined
}
watch([imageTarget, () => state.current, () => props.editId, () => state.transfer], reset, { flush: 'sync' })
onBeforeUnmount(reset)

async function read(file: File): Promise<ChatAttachment> {
  const name = file.name
  if (!file.size || name.length > 180 || /[\\/:]/.test(name)) throw new Error()
  if (/\.(?:png|jpe?g)$/i.test(name)) {
    if (file.size > 1024 * 1024 || !['image/png', 'image/jpeg'].includes(file.type)) throw new Error()
    const bitmap = await createImageBitmap(file)
    const area = bitmap.width * bitmap.height
    bitmap.close()
    if (area > 4194304) throw new Error()
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
    return { kind: 'image', name, data }
  }
  if (file.size > 65536 || !/\.(?:txt|md|json|csv|log|ts|js|css|html|xml|py|rs|vue|yaml|yml)$/i.test(name)) throw new Error()
  const data = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  if (!data || data.includes('\0')) throw new Error()
  return { kind: 'text', name, data }
}

async function attach() {
  const el = input.value
  if (locked.value || checking.value || state.readingFiles || !el?.files?.length) return
  const files = [...el.files]
  el.value = ''
  if (state.files.length + files.length > 4) { invalid.value = true; return }
  const target = state.files
  const token = ++generation
  state.readingFiles = true
  invalid.value = false
  try {
    const items = await Promise.all(files.map(read))
    if (generation === token && state.files === target && !locked.value) target.push(...items)
  } catch {
    if (generation === token) invalid.value = true
  } finally {
    if (generation === token) state.readingFiles = false
  }
}

async function testImage() {
  if (!service.value || !key.value || !state.choice || !props.api || checking.value || locked.value) return
  const item = service.value
  const selected = key.value
  const token = ++generation
  checking.value = true
  failure.value = undefined
  state.vision = ''
  try {
    await props.api.test(props.editId, { name: item.name, baseUrl: item.baseUrl, model: state.choice.model.trim(), alias: selected.alias },
      selected.id, { id: item.id, version: item.version, keyId: selected.id }, true)
    if (token === generation) state.vision = imageTarget.value
  } catch (error) {
    if (token === generation) failure.value = providerError(error)
  } finally {
    if (token === generation) checking.value = false
  }
}
</script>

<template>
  <div v-if="!state.transfer" class="attachments chat-scrollbar">
    <input ref="input" type="file" hidden multiple accept=".txt,.md,.json,.csv,.log,.ts,.js,.css,.html,.xml,.py,.rs,.vue,.yml,.yaml,.png,.jpg,.jpeg" @change="attach" />
    <Button size="sm" variant="ghost" :aria-label="t('agent.files.add')" :loading="state.readingFiles"
      :disabled="locked || checking || state.files.length >= 4" :title="t('agent.files.add')" @click="input?.click()">
      <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>
    </Button>
    <div v-for="(file, index) in state.files" :key="index" class="file">
      <span :title="file.name">{{ file.name }}</span>
      <span class="file-status" :title="state.choice?.baseUrl">
        {{ state.choice?.baseUrl }} · {{ t(!key ? 'agent.chat.keyUnavailable' : file.kind === 'image' && !verified ? 'agent.files.unchecked' : 'agent.files.ready') }}
      </span>
      <Button size="sm" variant="ghost" :aria-label="t('agent.files.remove', { name: file.name })" @click="state.files.splice(index, 1)">
        <template #icon><ZhijianIcons.CloseIcon class="zj-icon" /></template>
      </Button>
    </div>
    <InlineNotice v-if="invalid" role="alert" tone="warning">{{ t('agent.files.limits') }}</InlineNotice>
    <InlineNotice v-if="needsImages && !verified" tone="neutral">
      {{ t('agent.files.testHint', { address: state.choice?.baseUrl ?? '' }) }}
      <p v-if="failure" role="alert">{{ t(`agent.provider.${failure}`) }}</p>
      <template #actions>
        <Button size="sm" :loading="checking" :disabled="locked || state.readingFiles || !key || !api || dirty || !state.choice?.model.trim()" @click="testImage">{{ t('agent.files.test') }}</Button>
      </template>
    </InlineNotice>
  </div>
</template>

<style scoped src="../../shared/chat/scrollbar.css"></style>

<style scoped>
.attachments {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  max-block-size: min(6rem, 10dvh);
  padding: 2px;
  overflow: auto;
  overscroll-behavior: contain;
}
.file {
  display: flex;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
  max-inline-size: 100%;
  padding-inline-start: 8px;
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius);
  font-size: 12px;
}
.file span { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-status { flex: 0 2 auto; }
.file .zj-button { flex: none; }
</style>
