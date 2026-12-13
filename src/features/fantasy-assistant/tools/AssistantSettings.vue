<script setup lang="ts">
import { ref, useId } from 'vue'
import { t, type MessageKey } from '../../../localization'
import { InlineNotice, PageHeading, SectionHeader, SurfacePanel, Switch } from '../../../ui'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import AssistantBackup from './AssistantBackup.vue'
import type { Alarms } from './alarms'

const { alarms, desktopBackup } = defineProps<{ title: string; alarms: Alarms; desktopBackup?: DesktopAssistantBackup }>()
const { voiceEnabled } = alarms
const remindersId = useId()
const message = ref<Extract<MessageKey, 'fantasy.settings.voiceWriteError' | 'fantasy.settings.voiceUnavailable'>>()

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
</style>
