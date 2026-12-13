<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, useId } from 'vue'
import { t, type MessageKey } from '../../../localization'
import { Button, FileField, InlineNotice, PageHeading, SectionHeader, SurfacePanel, Switch, TextareaField } from '../../../ui'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import type { OcrEngine } from '../../../contracts/ocr'
import AssistantBackup from './AssistantBackup.vue'
import type { Alarms } from './alarms'

const { alarms, desktopBackup, ocr } = defineProps<{ title: string; alarms: Alarms; desktopBackup?: DesktopAssistantBackup; ocr?: OcrEngine }>()
const { voiceEnabled } = alarms
const remindersId = useId()
const ocrId = useId()
const message = ref<Extract<MessageKey, 'fantasy.settings.voiceWriteError' | 'fantasy.settings.voiceUnavailable'>>()
const screenshot = shallowRef<File | null>(null)
const testing = ref(false)
const ocrMessage = ref<MessageKey>()
const result = shallowRef<{ ms: number; lines: string[] }>()
let mounted = true

function chooseScreenshot(file: File | null) {
  screenshot.value = file
  result.value = undefined
  ocrMessage.value = undefined
}

async function testOcr() {
  if (!ocr || !screenshot.value || testing.value) return
  if (screenshot.value.size > 8 * 1024 * 1024) {
    ocrMessage.value = 'fantasy.ocr.fileTooLarge'
    return
  }
  result.value = undefined
  ocrMessage.value = undefined
  testing.value = true
  try {
    const bytes = new Uint8Array(await screenshot.value.arrayBuffer())
    if (!mounted) return
    const started = performance.now()
    const response = await ocr.recognize(bytes, 'zh-Hans-CN')
    if (mounted) result.value = { lines: response.lines.map(({ text }) => text), ms: Math.round(performance.now() - started) }
  } catch (reason) {
    if (mounted) ocrMessage.value = reason === 'vulkan-unavailable' ? 'fantasy.ocr.vulkanUnavailable' : 'fantasy.ocr.testError'
  } finally {
    if (mounted) testing.value = false
  }
}

onBeforeUnmount(() => { mounted = false })

function changeVoice(enabled: boolean) {
  message.value = alarms.setVoice(enabled) ? undefined : 'fantasy.settings.voiceWriteError'
  if (enabled && !message.value && !alarms.voicePreview()) message.value = 'fantasy.settings.voiceUnavailable'
}

function syncVoiceControl(event: Event) {
  if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.checked = voiceEnabled.value
}
</script>

<template>
  <div class="assistant-settings">
    <PageHeading :title="title" />
    <SurfacePanel as="section" class="settings-panel" variant="raised" :aria-labelledby="remindersId">
      <SectionHeader :heading-id="remindersId" :title="t('fantasy.settings.preferences')" :description="t('fantasy.settings.voiceDescription')">
        <template #actions>
          <Switch :label="t('fantasy.settings.voice')" :model-value="voiceEnabled"
            @update:model-value="changeVoice" @change="syncVoiceControl" />
        </template>
      </SectionHeader>
      <InlineNotice v-if="message" :tone="message === 'fantasy.settings.voiceWriteError' ? 'danger' : 'warning'" role="status">
        {{ t(message) }}
      </InlineNotice>
    </SurfacePanel>
    <SurfacePanel v-if="ocr" as="section" class="settings-panel" variant="raised" :aria-labelledby="ocrId">
      <SectionHeader :heading-id="ocrId" :title="t('fantasy.ocr.title')" />
      <FileField :model-value="screenshot" :label="t('fantasy.ocr.sample')" accept="image/png,image/jpeg" :disabled="testing"
        @update:model-value="chooseScreenshot" />
      <div><Button :loading="testing" :disabled="!screenshot" @click="testOcr">{{ t('fantasy.ocr.test') }}</Button></div>
      <InlineNotice v-if="ocrMessage" tone="warning" role="status">{{ t(ocrMessage) }}</InlineNotice>
      <div v-if="result" class="ocr-result">
        <p role="status">ncnn / Vulkan · {{ result.ms }} ms · {{ result.lines.length }}</p>
        <TextareaField v-if="result.lines.length" label="ncnn / Vulkan" :rows="4" readonly :model-value="result.lines.join('\n')" />
      </div>
    </SurfacePanel>
    <AssistantBackup :alarms="alarms" :desktop-backup="desktopBackup" @imported="message = undefined" />
  </div>
</template>

<style scoped>
.assistant-settings {
  display: grid;
  gap: var(--zj-space-xl);
  min-inline-size: 0;
  max-inline-size: 68rem;
}
.settings-panel {
  display: grid;
  gap: var(--zj-space-md);
  --zj-section-heading-size: var(--zj-text-section);
}
.ocr-result { display: grid; min-inline-size: 0; gap: var(--zj-space-xs); }
.ocr-result > p { margin: 0; }
</style>
