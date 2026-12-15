<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'

import { providerError, reasoningEfforts, type AgentProvider, type ProviderError, type Service } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, ConfirmDialog, InlineNotice, SelectField, TextField, ZhijianIcons } from '../../ui'
import type { ChatSession } from './chat'
import { efforts } from './provider-settings'

const props = defineProps<{ chat: ChatSession; api?: AgentProvider; editId: string; dirty: boolean }>()
const { state, service, key } = props.chat
const pending = ref<Service>()
const models = ref<string[]>([])
const fetching = ref(false)
const error = ref<ProviderError>()
const modelList = useId()
let generation = 0

const locked = computed(() => !!state.active || state.loading || !props.editId)
const services = computed(() => state.services.filter(item => item.enabled).map(item => ({
  value: item.id, label: [item.name, item.baseUrl].join(' · '),
})))
const keys = computed(() => (service.value?.keys ?? []).filter(item => item.enabled).map(item => ({
  value: item.id, label: item.alias,
})))
const effortOptions = computed(() => efforts.map(value => ({ value, label: t(`agent.effort.${value}`) })))

watch([() => props.editId, () => state.current, service, key], () => {
  ++generation
  pending.value = undefined
  models.value = []
  fetching.value = false
  error.value = undefined
}, { flush: 'sync' })

function selectService(id: string) {
  if (locked.value || service.value?.id === id) return
  if (!state.current) return props.chat.chooseService(id)
  pending.value = state.services.find(item => item.id === id && item.enabled)
}

function confirmService() {
  const next = pending.value
  pending.value = undefined
  if (next) props.chat.chooseService(next.id)
}

async function listModels() {
  const item = service.value
  const selected = key.value
  if (!props.api || !item || !selected || locked.value || fetching.value || props.dirty) return
  const current = ++generation
  fetching.value = true
  error.value = undefined
  models.value = []
  try {
    const draft = { baseUrl: item.baseUrl, name: item.name, model: item.model, alias: selected.alias }
    const selection = { id: item.id, version: item.version, keyId: selected.id }
    const list = await props.api.models(props.editId, draft, selected.id, selection)
    if (current === generation) models.value = list
  } catch (reason) {
    if (current === generation) error.value = providerError(reason)
  } finally {
    if (current === generation) fetching.value = false
  }
}
</script>

<template>
  <div class="chat-settings">
    <SelectField :label="t('agent.service')" :disabled="locked" :model-value="pending?.id ?? service?.id ?? ''" :options="services"
      :placeholder="t('agent.chat.pickService')" truncate @update:model-value="selectService" />
    <SelectField :label="t('agent.keyAlias')" :disabled="locked || !keys.length" :model-value="key?.id ?? ''" :options="keys"
      :placeholder="t('agent.chat.pickKey')" truncate @update:model-value="credentialId => chat.configure({ credentialId })" />
    <div class="model">
      <TextField :label="t('agent.modelId')" :model-value="state.choice?.model ?? ''" :disabled="locked || !service"
        :list="modelList" maxlength="160" spellcheck="false" autocomplete="off" @update:model-value="model => chat.configure({ model })" />
      <datalist :id="modelList"><option v-for="model in models" :key="model" :value="model" /></datalist>
      <Button size="sm" :aria-label="t('agent.fetchModels')" :title="t('agent.fetchModels')" :loading="fetching"
        :disabled="locked || !key || dirty" @click="listModels">
        <template #icon><ZhijianIcons.RefreshIcon class="zj-icon" /></template>
      </Button>
    </div>
    <SelectField :label="t('agent.effort')" :disabled="locked || !service" :model-value="state.choice?.effort ?? 'auto'" :options="effortOptions"
      @update:model-value="value => chat.configure({ effort: reasoningEfforts.find(item => item === value) })" />
  </div>
  <InlineNotice v-if="error" role="alert" tone="warning">{{ t(`agent.provider.${error}`) }}</InlineNotice>
  <p v-else-if="service && !key" role="status">{{ t('agent.chat.keyUnavailable') }}</p>
  <p v-else-if="models.length" role="status">{{ t('agent.chat.modelsLoaded', { count: models.length }) }}</p>
  <ConfirmDialog v-if="pending" :open="true" :title="t('agent.chat.newAt', { name: pending.name })"
    :description="t('agent.chat.newAtHint', { address: pending.baseUrl })" :confirm-label="t('agent.chat.fresh')"
    :cancel-label="t('common.cancel')" :close-label="t('common.closeDialog')" @update:open="pending = undefined" @confirm="confirmService" />
</template>

<style scoped>
.chat-settings { display: grid; gap: 10px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.model { display: flex; gap: 4px; align-items: end; min-inline-size: 0; }
.model :deep(.zj-field) { flex: 1; min-inline-size: 0; }
.model .zj-button { min-block-size: 35px; }
p { margin: 0; color: var(--zj-heading-muted); font-size: 12px; line-height: 1.6; }
@container (min-width: 42rem) {
  .chat-settings { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1.5fr) minmax(0, 1fr); }
}
</style>
