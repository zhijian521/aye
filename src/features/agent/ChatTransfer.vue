<script setup lang="ts">
import { ref } from 'vue'

import { t } from '../../localization'
import { Button, Dialog, InlineNotice, TextareaField } from '../../ui'
import type { ChatSession } from './chat'

const props = defineProps<{ chat: ChatSession }>()
const { state, canFork } = props.chat
const summary = ref('')
</script>

<template>
  <InlineNotice v-if="state.destination && state.active" role="status">
    {{ t('agent.chat.nextSite', { name: state.destination.name }) }}
    <template #actions><Button size="sm" @click="chat.cancelTransfer">{{ t('common.cancel') }}</Button></template>
  </InlineNotice>
  <Dialog v-else-if="state.destination" :open="true" :title="t('agent.chat.newAt', { name: state.destination.name })"
    :description="t('agent.chat.newAtHint', { address: state.destination.baseUrl })" :close-label="t('common.closeDialog')"
    @update:open="chat.cancelTransfer">
    <div class="transfer-options">
      <div v-if="state.choice && !state.loadError">
        <p>{{ canFork ? t('agent.chat.historyHint', { count: state.turns.length }) : t(state.hasAttachments ? 'agent.files.noFork' : 'agent.chat.noFork') }}</p>
        <Button :disabled="!canFork" @click="chat.confirmTransfer('history')">{{ t('agent.chat.withHistory') }}</Button>
      </div>
      <div v-if="state.choice && !state.loadError">
        <TextareaField v-model="summary" :label="t('agent.chat.summary')" :placeholder="t('agent.chat.summaryHint')"
          :rows="3" maxlength="16000" />
        <Button :disabled="!summary.trim()" @click="chat.confirmTransfer('summary', summary)">{{ t('agent.chat.withSummary') }}</Button>
      </div>
    </div>
    <template #footer>
      <div class="transfer-actions">
        <Button autofocus @click="chat.cancelTransfer">{{ t('common.cancel') }}</Button>
        <Button @click="chat.confirmTransfer('fresh')">{{ t('agent.chat.fresh') }}</Button>
      </div>
    </template>
  </Dialog>
  <InlineNotice v-else-if="state.transfer" :role="state.transfer.error ? 'alert' : 'status'" :tone="state.transfer.error ? 'warning' : 'neutral'">
    <p v-if="state.transfer.error">{{ t(`agent.chat.${state.transfer.error}`) }} {{ t('agent.chat.transferFailed') }}</p>
    {{ t(state.transfer.mode === 'history' ? 'agent.chat.sendingHistory' : 'agent.chat.sendingSummary', { address: state.choice?.baseUrl ?? '' }) }}
    <template v-if="!state.active" #actions>
      <Button size="sm" @click="chat.cancelTransfer">{{ t('agent.chat.restoreSite') }}</Button>
    </template>
  </InlineNotice>
</template>

<style scoped>
.transfer-options, .transfer-options > div { display: grid; gap: 10px; }
.transfer-options > div + div { border-block-start: 1px solid var(--zj-border); padding-block-start: 12px; }
.transfer-options p { font-size: var(--zj-text-control, 13px); line-height: 1.6; }
p { margin: 0; }
.transfer-options .zj-button { justify-self: start; }
.transfer-actions { display: flex; justify-content: end; flex-wrap: wrap; gap: 8px; }
</style>
