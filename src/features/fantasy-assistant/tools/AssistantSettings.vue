<script setup lang="ts">
import { ref, useId } from 'vue'
import { t, type MessageKey } from '../../../localization'
import { Button, InlineNotice, PageHeading, SectionHeader, SurfacePanel, Switch } from '../../../ui'
import { PlayIcon } from '../../../ui/icons'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import type { EarningsStore } from '../../../contracts/earnings'
import BusinessSettings from './BusinessSettings.vue'
import SnapshotHistory from './SnapshotHistory.vue'
import LedgerBackup from '../earnings/LedgerBackup.vue'
import { readGhostTestMode, saveGhostTestMode } from '../recognition/ghost-test-mode'
import AssistantBackup from './AssistantBackup.vue'
import { speakAssistantText, type Alarms } from './alarms'

const { alarms, desktopBackup } = defineProps<{ title: string; alarms: Alarms; desktopBackup?: DesktopAssistantBackup; ledger?: EarningsStore }>()
const { voiceEnabled } = alarms
const restored = ref(0)
const remindersId = useId()
const testsId = useId()
const ghostTestMode = ref(readGhostTestMode())
const testError = ref<'fantasy.ghost.testWriteError' | 'fantasy.settings.voiceUnavailable'>()
const message = ref<Extract<MessageKey, 'fantasy.settings.voiceWriteError' | 'fantasy.settings.voiceUnavailable'>>()

function changeVoice(enabled: boolean) {
  message.value = alarms.setVoice(enabled) ? undefined : 'fantasy.settings.voiceWriteError'
  if (enabled && !message.value && !alarms.voicePreview()) message.value = 'fantasy.settings.voiceUnavailable'
}

function previewVoice() {
  testError.value = speakAssistantText('游戏提醒语音播报试听。') ? undefined : 'fantasy.settings.voiceUnavailable'
}

function changeGhostTestMode(enabled: boolean) {
  if (!saveGhostTestMode(enabled)) {
    testError.value = 'fantasy.ghost.testWriteError'
    return
  }
  testError.value = undefined
  ghostTestMode.value = enabled
}

function syncControl(event: Event, enabled: boolean) {
  if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.checked = enabled
}
</script>

<template>
  <div class="assistant-settings">
    <PageHeading :title="title" />
    <div class="settings-grid">
      <SurfacePanel as="section" class="settings-panel fantasy-panel" variant="raised" :aria-labelledby="remindersId">
        <SectionHeader :heading-id="remindersId" :title="t('fantasy.settings.preferences')">
          <template #actions>
            <Switch :label="t('fantasy.settings.voice')" :model-value="voiceEnabled"
              @update:model-value="changeVoice" @change="syncControl($event, voiceEnabled)" />
          </template>
        </SectionHeader>
        <p class="voice-description">{{ t('fantasy.settings.voiceDescription') }}</p>
        <InlineNotice v-if="message" :tone="message === 'fantasy.settings.voiceWriteError' ? 'danger' : 'warning'" role="status">
          {{ t(message) }}
        </InlineNotice>
      </SurfacePanel>
      <SurfacePanel as="section" class="settings-panel fantasy-panel" variant="raised" :aria-labelledby="testsId">
        <SectionHeader :heading-id="testsId" :title="t('fantasy.settings.tests')" />
        <div class="test-actions">
          <Button size="sm" @click="previewVoice">
            <template #icon><PlayIcon class="zj-icon" aria-hidden="true" /></template>
            {{ t('fantasy.settings.preview') }}
          </Button>
          <Switch :label="t('fantasy.ghost.testMode')" :model-value="ghostTestMode"
            @update:model-value="changeGhostTestMode" @change="syncControl($event, ghostTestMode)" />
        </div>
        <InlineNotice v-if="testError" :tone="testError === 'fantasy.ghost.testWriteError' ? 'danger' : 'warning'" role="status">
          {{ t(testError) }}
        </InlineNotice>
      </SurfacePanel>
    </div>
    <AssistantBackup :alarms="alarms" :desktop-backup="desktopBackup" @imported="message = undefined" />
    <AssistantBackup v-if="desktopBackup" market :alarms="alarms" :desktop-backup="desktopBackup" />
    <LedgerBackup v-if="ledger" :store="ledger" @restored="restored++" />
    <BusinessSettings :key="restored" :store="ledger" />
    <SnapshotHistory :desktop="desktopBackup" :ledger="ledger" />
  </div>
</template>

<style scoped>
.assistant-settings {
  display: grid;
  gap: var(--zj-space-xl);
  min-inline-size: 0;
  max-inline-size: 68rem;
  margin-inline: auto;
}
.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 23rem), 1fr));
  gap: var(--zj-space-xl);
}
.settings-panel {
  display: grid;
  align-content: start;
  gap: var(--zj-space-md);
  --zj-section-heading-size: var(--zj-text-section);
}
.voice-description { margin: 0; color: var(--zj-ui-muted); font-size: var(--zj-text-caption); }
.test-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--zj-space-sm) var(--zj-space-lg); }
</style>
