<script setup lang="ts">
import { ref } from 'vue'
import { t, type MessageKey } from '../../../localization'
import { Button, PageHeading, SurfacePanel, Switch } from '../../../ui'
import type { Alarms } from './alarms'

const { alarms } = defineProps<{ title: string; alarms: Alarms }>()
const emit = defineEmits<{ ledger: [] }>()
const { voiceEnabled } = alarms
const message = ref<MessageKey>()
function changeVoice(enabled: boolean) {
  message.value = alarms.setVoice(enabled) ? undefined : 'fantasy.settings.voiceWriteError'
  if (enabled && !message.value && !alarms.voicePreview()) message.value = 'fantasy.settings.voiceUnavailable'
}
</script>

<template>
  <div class="mh-tool">
    <PageHeading :title="title" />
    <SurfacePanel as="section" class="mh-tool-panel" variant="quiet" aria-labelledby="assistant-voice">
      <h2 id="assistant-voice">{{ t('fantasy.settings.preferences') }}</h2>
      <div class="settings-row">
        <div><h3>{{ t('fantasy.settings.voiceTitle') }}</h3><p>{{ t('fantasy.settings.voiceDescription') }}</p></div>
        <Switch :label="t('fantasy.settings.voice')" :model-value="voiceEnabled" @update:model-value="changeVoice" />
      </div>
      <p v-if="message" role="alert">{{ t(message) }}</p>
    </SurfacePanel>
    <SurfacePanel as="section" class="mh-tool-panel" variant="quiet" aria-labelledby="assistant-data">
      <h2 id="assistant-data">{{ t('fantasy.settings.data') }}</h2>
      <div class="settings-row">
        <div><h3>{{ t('fantasy.settings.ledger') }}</h3><p>{{ t('fantasy.settings.ledgerDescription') }}</p></div>
        <Button @click="emit('ledger')">{{ t('fantasy.settings.openLedger') }}</Button>
      </div>
    </SurfacePanel>
  </div>
</template>
<style src="./tools.css" scoped></style>

<style scoped>
.settings-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; padding-block: 9px 0; border-block-start: 1px solid var(--zj-border); }
.settings-row h3 { margin: 0 0 5px; font-size: 14px; }
.settings-row p { color: var(--zj-muted); font-size: 13px; }
</style>
