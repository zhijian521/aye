<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { providerError, reasoningEfforts, type AgentAccount, type AgentProvider, type ProviderAction, type ProviderCatalog,
  type ProviderDraft, type ProviderError, type SavedProvider, type Service } from '../../contracts/agent-provider'
import { activeLocale, formatDateTime, t } from '../../localization'
import { Button, ConfirmDialog, Disclosure, FileField, InlineNotice, SelectField, StatusBadge, SurfacePanel, TextField, ZhijianIcons } from '../../ui'
import { efforts, exportSettings, importSettings, normalizeBase } from './provider-settings'

const props = defineProps<{
  provider: AgentProvider
  account: AgentAccount | null
  session: number
  running: boolean
  hasChat: boolean
}>()
const emit = defineEmits<{
  target: [id: string, provider: SavedProvider | null, dirty: boolean, catalog?: ProviderCatalog]
  chat: []
}>()
const empty = (): ProviderDraft => ({ name: '', baseUrl: '', model: '', alias: '' })
const form = ref(empty())
const catalog = ref<ProviderCatalog>()
const services = computed(() => catalog.value?.services ?? [])
const active = computed(() => catalog.value?.provider ?? null)
const editId = computed(() => catalog.value?.editId ?? '')
const serviceId = ref('')
const keyId = ref('')
const service = computed(() => services.value.find(item => item.id === serviceId.value))
const key = computed(() => service.value?.keys.find(item => item.id === keyId.value))
const selection = computed(() => service.value
  ? { id: service.value.id, version: service.value.version, keyId: keyId.value } : null)
const isDefault = computed(() => !!active.value && active.value.id === serviceId.value && active.value.credentialId === keyId.value)
const pending = ref<{ baseUrl: string; id: string }>()
const busy = ref<'open' | 'enter' | 'test' | 'models' | 'save' | 'manage' | 'import'>()
const error = ref<ProviderError>()
const models = ref<string[]>([])
const latency = ref<number>()
const file = ref<File | null>(null)
const fields = useTemplateRef<HTMLElement>('fields')
const confirming = ref<'delete' | 'deleteKey' | 'address'>()
let generation = 0

const baseUrl = computed(() => normalizeBase(form.value.baseUrl))
const credentialId = computed(() => {
  if (pending.value?.baseUrl === baseUrl.value) return pending.value.id
  if (service.value?.baseUrl === baseUrl.value && key.value?.enabled) return key.value.id
  return ''
})
const addressChanged = computed(() => !!service.value && baseUrl.value !== service.value.baseUrl)
const dirty = computed(() => {
  const saved = service.value
  const draft = form.value
  return !!pending.value || draft.name !== (saved?.name ?? '') || draft.model !== (saved?.model ?? '')
    || draft.effort !== saved?.effort || draft.alias !== (key.value?.alias ?? '')
    || (baseUrl.value || draft.baseUrl) !== (saved?.baseUrl ?? '')
})
const locked = computed(() => !!busy.value || service.value?.enabled === false || key.value?.enabled === false)
const canEnter = computed(() => !locked.value && !!(baseUrl.value && form.value.name.trim() && form.value.alias.trim()))
const ready = computed(() => canEnter.value && !!credentialId.value && !!form.value.model.trim())
const canManage = computed(() => !busy.value && !props.running && !dirty.value)
const canSetDefault = computed(() => !locked.value && !dirty.value && !!key.value)
const waitSave = computed(() => props.running && !!service.value && (!!key.value || addressChanged.value))
const invalidUrl = computed(() => !!form.value.baseUrl.trim() && !baseUrl.value)
const keyStatus = computed(() => {
  if (credentialId.value) return credentialId.value === key.value?.id ? 'bound' : 'entered'
  return addressChanged.value || pending.value ? 'rebind' : 'keyHint'
})
const serviceOptions = computed(() => services.value.map(item => ({ value: item.id,
  label: [item.name, item.baseUrl, tag(item.enabled, item.id === active.value?.id)].filter(Boolean).join(' · '),
})))
const keyOptions = computed(() => (service.value?.keys ?? []).map(item => ({ value: item.id,
  label: [item.alias, tag(item.enabled, item.id === active.value?.credentialId)].filter(Boolean).join(' · '),
})))
const effortOptions = computed(() => efforts.map(value => ({ value, label: t(`agent.effort.${value}`) })))
const modelOptions = computed(() => models.value.map(value => ({ value, label: value })))
const tested = computed(() => {
  const last = key.value
  if (!last?.testedAt || dirty.value) return ''
  const status = last.latency === null ? t('agent.testFailed') : t('agent.connected', { ms: last.latency })
  return [formatDateTime(new Date(last.testedAt).toISOString()), status].join(' · ')
})

function tag(enabled: boolean, selected: boolean) {
  if (!enabled) return t('agent.disabled')
  return selected ? t('agent.default') : ''
}

watch([catalog, dirty, busy], () => {
  emit('target', editId.value, active.value, dirty.value || !!busy.value, catalog.value)
}, { immediate: true })
watch(form, () => {
  latency.value = undefined
  if (error.value !== 'stale') error.value = undefined
}, { deep: true, flush: 'sync' })
watch([baseUrl, credentialId], () => { models.value = [] })

function choose(item?: Service, selectedKey?: string) {
  serviceId.value = item?.id ?? ''
  keyId.value = selectedKey ?? (item?.credentialId || item?.keys[0]?.id || '')
  pending.value = undefined
  latency.value = undefined
  models.value = []
  file.value = null
  error.value = undefined
  form.value = item ? { name: item.name, baseUrl: item.baseUrl, model: item.model,
    effort: item.effort, alias: key.value?.alias ?? '' } : empty()
}

function restore(id = active.value?.id, selectedKey?: string) {
  const item = services.value.find(item => item.id === id) ?? services.value.find(item => item.id === active.value?.id) ?? services.value[0]
  choose(item, item?.keys.some(k => k.id === selectedKey) ? selectedKey : undefined)
}

async function focusField(index: number) {
  await nextTick()
  fields.value?.querySelectorAll('input')[index]?.focus()
}

function close() {
  ++generation
  if (editId.value) void props.provider.close(editId.value).catch(() => {})
  catalog.value = undefined
  confirming.value = undefined
}

async function load() {
  close()
  const current = generation
  choose()
  busy.value = 'open'
  try {
    const opened = await props.provider.open(props.account)
    if (current !== generation) {
      await props.provider.close(opened.editId)
      return
    }
    catalog.value = opened
    restore()
  } catch (reason) {
    if (current === generation) error.value = providerError(reason)
  } finally {
    if (current === generation) busy.value = undefined
  }
}
watch([() => props.session, () => props.account?.origin, () => props.account?.userId], load, { immediate: true })
onBeforeUnmount(close)

async function manage(action: ProviderAction) {
  if (!selection.value || !(action === 'default' ? canSetDefault.value : canManage.value)) return
  const current = generation
  busy.value = 'manage'
  error.value = undefined
  try {
    const updated = await props.provider.manage(editId.value, selection.value, action)
    if (current !== generation) return
    catalog.value = updated
    restore(serviceId.value, keyId.value)
  } catch (reason) {
    if (current === generation) error.value = providerError(reason)
  } finally {
    if (current === generation) busy.value = undefined
  }
}

function confirm() {
  const action = confirming.value
  confirming.value = undefined
  if (action === 'address') void run('save')
  else if (action) void manage(action)
}

async function readFile(input: File | null) {
  file.value = input
  if (!input || busy.value) return
  const current = generation
  busy.value = 'import'
  try {
    const draft = await importSettings(input)
    if (current !== generation) return
    choose()
    form.value = draft
    void focusField(0)
  } catch {
    if (current === generation) error.value = 'badImport'
  } finally {
    if (current === generation) busy.value = undefined
  }
}

async function run(action: 'enter' | 'test' | 'models' | 'save') {
  if (!editId.value || !canEnter.value || (action !== 'enter' && !credentialId.value)) return
  const current = generation
  const draft = {
    name: form.value.name.trim(), baseUrl: baseUrl.value, model: form.value.model.trim(), alias: form.value.alias.trim(),
    ...(form.value.effort ? { effort: form.value.effort } : {}),
  }
  const id = editId.value
  busy.value = action
  error.value = undefined
  try {
    if (action === 'enter') {
      const keyId = await props.provider.enter(id, draft, activeLocale.value === 'en-US', selection.value)
      if (current !== generation || !keyId) return
      pending.value = { id: keyId, baseUrl: draft.baseUrl }
      latency.value = undefined
    } else if (action === 'models') {
      models.value = []
      const list = await props.provider.models(id, draft, credentialId.value, selection.value)
      if (current === generation) models.value = list
    } else if (action === 'test') {
      latency.value = undefined
      const elapsed = await props.provider.test(id, draft, credentialId.value, selection.value)
      if (current === generation) latency.value = elapsed
    } else {
      const result = await props.provider.save(id, draft, credentialId.value, selection.value)
      if (current !== generation) return
      catalog.value = result.catalog
      restore(result.id, result.credentialId)
    }
  } catch (reason) {
    if (current === generation) error.value = providerError(reason)
  } finally {
    if (current === generation) {
      if (action === 'test' && key.value && !dirty.value) {
        key.value.testedAt = Date.now()
        key.value.latency = latency.value ?? null
      }
      busy.value = undefined
    }
  }
}
</script>

<template>
  <SurfacePanel as="section" variant="glass" class="agent-provider" aria-labelledby="provider-title">
    <header>
      <ZhijianIcons.ServersIcon class="zj-icon" aria-hidden="true" />
      <h2 id="provider-title">{{ t('agent.services') }}</h2>
      <StatusBadge v-if="editId" dot :tone="dirty ? 'pending' : service ? 'success' : 'neutral'">
        {{ t(dirty ? 'agent.unsaved' : service ? 'agent.saved' : 'agent.unconfigured') }}
      </StatusBadge>
      <Button v-if="services.length" size="sm" :disabled="!!busy || dirty || !service" @click="choose(); focusField(0)">
        <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>{{ t('agent.newService') }}
      </Button>
    </header>
    <p v-if="busy === 'open'" role="status">{{ t('agent.loading') }}</p>
    <template v-if="editId">
      <p>{{ t(account ? 'agent.accountScope' : 'agent.guestScope') }}</p>
      <div v-if="services.length" class="fields">
        <SelectField :label="t('agent.service')" :options="serviceOptions" :model-value="serviceId" :disabled="!!busy || dirty"
          :placeholder="t('agent.newService')" truncate @update:model-value="id => choose(services.find(item => item.id === id))" />
        <SelectField v-if="service" :label="t('agent.key')" :options="keyOptions" :model-value="keyId" :disabled="!!busy || dirty || !keyOptions.length"
          :placeholder="t('agent.newKey')" truncate @update:model-value="id => choose(service, id)" />
      </div>
      <div v-if="service" class="key-row">
        <Button size="sm" :disabled="!!busy || dirty || !service.enabled || !key" @click="choose(service, ''); focusField(2)">{{ t('agent.newKey') }}</Button>
        <Button v-if="!isDefault" size="sm" :disabled="!canSetDefault" @click="manage('default')">{{ t('agent.setDefault') }}</Button>
        <p v-if="!active">{{ t('agent.noDefault') }}</p>
      </div>
      <div ref="fields" class="fields">
        <TextField v-model="form.name" :disabled="locked" :label="t('agent.serviceName')" maxlength="80" autocomplete="off" />
        <TextField v-model="form.baseUrl" :disabled="locked" :label="t('agent.baseUrl')" maxlength="2048" type="url"
          :error="invalidUrl ? t('agent.provider.invalidUrl') : undefined" placeholder="https://api.openai.com/v1" autocomplete="off" spellcheck="false" />
        <TextField v-model="form.alias" :disabled="locked" :label="t('agent.keyAlias')" maxlength="80" autocomplete="off" />
      </div>
      <div class="key-row">
        <p>{{ t(`agent.${keyStatus}`) }}</p>
        <Button size="sm" :loading="busy === 'enter'" :disabled="!canEnter && busy !== 'enter'" @click="run('enter')">
          <template #icon><ZhijianIcons.ShieldCheckIcon class="zj-icon" /></template>
          {{ t(credentialId ? 'agent.changeKey' : 'agent.enterKey') }}
        </Button>
      </div>
      <div class="fields">
        <TextField v-model="form.model" :disabled="locked" :label="t('agent.modelId')" maxlength="160" autocomplete="off" spellcheck="false" />
        <SelectField :label="t('agent.effort')" :options="effortOptions" :disabled="locked" :model-value="form.effort ?? 'auto'"
          @update:model-value="value => form.effort = reasoningEfforts.find(effort => effort === value)" />
      </div>
      <div class="key-row">
        <Button size="sm" :loading="busy === 'models'" :disabled="(!canEnter || !credentialId) && busy !== 'models'" @click="run('models')">{{ t('agent.fetchModels') }}</Button>
        <p v-if="!models.length">{{ t('agent.modelsHint') }}</p>
        <SelectField v-else v-model="form.model" truncate :disabled="locked" :options="modelOptions" :label="t('agent.availableModels')" :placeholder="t('agent.selectModel')" />
      </div>
      <div class="test-info">
        <p>{{ t('agent.testHint') }}</p>
        <p v-if="baseUrl" class="target" dir="ltr">POST {{ baseUrl }}/responses</p>
        <p v-if="tested && !error && latency === undefined">{{ t('agent.lastTest') }} · {{ tested }}</p>
      </div>
      <div class="actions">
        <Button v-if="dirty || (services.length && (!service || !key))" variant="ghost" size="sm" :disabled="!!busy" @click="restore(serviceId, keyId)">{{ t('agent.revert') }}</Button>
        <Button :loading="busy === 'test'" :disabled="!ready && busy !== 'test'" @click="run('test')">
          {{ t(busy === 'test' ? 'agent.testing' : 'agent.test') }}
        </Button>
        <Button v-if="isDefault && !dirty && !hasChat" variant="primary" :disabled="!!busy" @click="emit('chat')">{{ t('agent.chat.start') }}</Button>
        <Button v-else-if="dirty || !service || !key" variant="primary" :loading="busy === 'save'" :disabled="waitSave || (!ready && busy !== 'save')"
          @click="addressChanged ? confirming = 'address' : run('save')">{{ t('agent.save') }}</Button>
      </div>
      <p v-if="waitSave && dirty">{{ t('agent.chat.waitSave') }}</p>
      <p v-else-if="hasChat && (addressChanged || (pending && key))">{{ t('agent.chat.resetOnSave') }}</p>
      <p v-else-if="hasChat && !dirty && service">{{ t('agent.switchHint') }}</p>
      <div v-if="service" class="key-row">
        <Button size="sm" variant="ghost" :disabled="!canManage" @click="manage('toggle')">{{ t(service.enabled ? 'agent.disableService' : 'agent.enableService') }}</Button>
        <Button v-if="key" size="sm" variant="ghost" :disabled="!canManage" @click="manage('toggleKey')">{{ t(key.enabled ? 'agent.disableKey' : 'agent.enableKey') }}</Button>
        <Button v-if="key" size="sm" variant="ghost" :disabled="!canManage" @click="confirming = 'deleteKey'">{{ t('agent.deleteKey') }}</Button>
        <Button size="sm" variant="ghost" :disabled="!canManage" @click="confirming = 'delete'">{{ t('agent.delete') }}</Button>
      </div>
      <Disclosure :summary="t('agent.transfer')">
        <div class="transfer">
          <p>{{ t('agent.transferHint') }}</p>
          <Button v-if="service" size="sm" :disabled="dirty || !!busy" @click="exportSettings(service)">{{ t('agent.export') }}</Button>
          <FileField :model-value="file" :label="t('agent.import')" :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')"
            :clear-label="t('common.clear')" :clear-aria-label="t('common.clear')" accept=".json,application/json" :disabled="dirty || !!busy" @update:model-value="readFile" />
        </div>
      </Disclosure>
    </template>
    <InlineNotice v-if="error" role="alert" tone="warning">
      {{ t(`agent.provider.${error}`) }}
      <template v-if="!editId || error === 'stale'" #actions>
        <Button size="sm" @click="load">{{ t('agent.reload') }}</Button>
      </template>
    </InlineNotice>
    <InlineNotice v-else-if="latency !== undefined" role="status" tone="success">{{ t('agent.connected', { ms: latency }) }}</InlineNotice>
    <ConfirmDialog v-if="confirming" :open="true" :title="t(`agent.${confirming}`)" :close-label="t('common.closeDialog')"
      :description="t(`agent.${confirming}Hint`, { name: confirming === 'deleteKey' ? key?.alias ?? '' : service?.name ?? '' })"
      :confirm-label="t(confirming === 'address' ? 'agent.save' : 'common.confirmDelete')" :cancel-label="t('common.cancel')"
      @update:open="confirming = undefined" @confirm="confirm" />
  </SurfacePanel>
</template>

<style scoped>
.agent-provider { grid-column: 1 / -1; max-inline-size: 54rem; display: grid; gap: 14px; overflow-wrap: anywhere; }
header, .key-row, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
header > .zj-icon { inline-size: 22px; block-size: 22px; }
h2 { flex: 1 1 auto; margin: 0 4px; font-size: 17px; font-weight: 400; }
p { margin: 0; color: var(--zj-heading-muted); font-size: 12px; line-height: 1.6; }
.fields { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); }
.key-row :deep(.zj-field) { flex: 1 1 14rem; min-inline-size: 0; }
.transfer { display: grid; gap: 10px; }
.transfer > .zj-button { justify-self: start; }
.key-row p { flex: 1 1 12rem; }
.test-info { border-block-start: 1px solid var(--zj-border); padding-block-start: 12px; }
.target { color: var(--zj-ink); user-select: text; margin-block-start: 4px; }
.actions { justify-content: flex-end; }
.actions .is-ghost { margin-inline-end: auto; }
</style>
