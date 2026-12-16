<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { providerError, reasoningEfforts, type AgentAccount, type AgentProvider, type ProviderAction, type ProviderCatalog,
  type PortableProvider, type ProviderCloudApi, type ProviderDraft, type ProviderError, type SavedProvider, type Service } from '../../contracts/agent-provider'
import { activeLocale, formatDateTime, t } from '../../localization'
import { Button, ConfirmDialog, Dialog, Disclosure, SearchField, InlineNotice, SelectField, StatusBadge, TextareaField, SurfacePanel, TextField, ZhijianIcons } from '../../ui'
import { efforts, normalizeBase, validModels, validContextWindow } from './provider-settings'
import ProviderCloudDialog from './ProviderCloudDialog.vue'

const props = defineProps<{
  provider: AgentProvider
  cloud?: ProviderCloudApi
  visible: boolean
  account: AgentAccount | null
  session: number
  running: boolean
  hasChat: boolean
}>()
const emit = defineEmits<{
  target: [id: string, provider: SavedProvider | null, dirty: boolean, catalog?: ProviderCatalog]
}>()
const empty = (): ProviderDraft => ({ name: '', baseUrl: '', model: '', alias: '' })
const form = ref(empty())
const catalog = ref<ProviderCatalog>()
const services = computed(() => catalog.value?.services ?? [])
const active = computed(() => catalog.value?.provider ?? null)
const editId = computed(() => catalog.value?.editId ?? '')
const serviceId = ref('')
const editing = ref(true)
const advanced = ref(false)
const extraModels = ref('')
const context = ref('')
const configuredModels = computed(() => [...new Set(extraModels.value.split(/\r?\n/).map(value => value.trim()).filter(value => value && value !== form.value.model.trim()))])
const contextWindow = computed(() => context.value.trim() ? Number(context.value) : undefined)
const invalidModels = computed(() => !validModels(configuredModels.value))
const invalidContext = computed(() => !validContextWindow(contextWindow.value))
const keyId = ref('')
const service = computed(() => services.value.find(item => item.id === serviceId.value))
const key = computed(() => service.value?.keys.find(item => item.id === keyId.value))
const selection = computed(() => service.value
  ? { id: service.value.id, version: service.value.version, keyId: keyId.value } : null)
const isDefault = computed(() => !!active.value && active.value.id === serviceId.value && active.value.credentialId === keyId.value)
const pending = ref<{ baseUrl: string; id: string }>()
const busy = ref<'open' | 'enter' | 'test' | 'models' | 'save' | 'manage'>()
const error = ref<ProviderError>()
const models = ref<string[]>([])
const latency = ref<number>()
const modelDialog = ref(false)
const query = ref('')
const modelSearch = useTemplateRef<InstanceType<typeof SearchField>>('modelSearch')
let modelRequest = 0
const cloudOpen = ref(false)
const panel = useTemplateRef<HTMLElement>('panel')
const fields = useTemplateRef<HTMLElement[]>('fields')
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
    || extraModels.value !== (saved?.models ?? []).join('\n') || context.value !== String(saved?.contextWindow ?? '')
    || (baseUrl.value || draft.baseUrl) !== (saved?.baseUrl ?? '')
})
const locked = computed(() => !!busy.value || service.value?.enabled === false || key.value?.enabled === false)
const canEnter = computed(() => !locked.value && !!(baseUrl.value && form.value.name.trim() && form.value.alias.trim()))
const ready = computed(() => canEnter.value && !!credentialId.value && !!form.value.model.trim() && !invalidModels.value && !invalidContext.value)
const canManage = computed(() => !busy.value && !dirty.value)
const invalidUrl = computed(() => !!form.value.baseUrl.trim() && !baseUrl.value)
const keyStatus = computed(() => {
  if (credentialId.value) return credentialId.value === key.value?.id ? 'bound' : 'entered'
  return addressChanged.value || pending.value ? 'rebind' : 'keyHint'
})
const keyOptions = computed(() => (service.value?.keys ?? []).map(item => ({ value: item.id,
  label: [item.alias, tag(item.enabled, item.id === active.value?.credentialId)].filter(Boolean).join(' · '),
})))
const effortOptions = computed(() => efforts.map(value => ({ value, label: t(`agent.effort.${value}`) })))
const availableModels = computed(() => models.value.filter(value => value !== form.value.model.trim() && !configuredModels.value.includes(value)))
const matchingModels = computed(() => availableModels.value.filter(value => value.toLowerCase().includes(query.value.trim().toLowerCase())))
const modelLimit = computed(() => !!form.value.model.trim() && configuredModels.value.length >= 40)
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
watch([form, extraModels, context], () => {
  latency.value = undefined
  if (error.value !== 'stale') error.value = undefined
}, { deep: true, flush: 'sync' })
watch([baseUrl, credentialId], closeModelDialog)
watch(() => props.visible, visible => {
  if (visible) return
  closeModelDialog()
  cloudOpen.value = false
  confirming.value = undefined
})

function closeModelDialog() {
  ++modelRequest
  modelDialog.value = false
  models.value = []
}

function addModel(model: string) {
  if (modelLimit.value || !availableModels.value.includes(model)) return
  if (!form.value.model.trim()) form.value.model = model
  else extraModels.value = [...configuredModels.value, model].join('\n')
  closeModelDialog()
}

function choose(item?: Service, selectedKey?: string) {
  editing.value = true
  advanced.value = false
  serviceId.value = item?.id ?? ''
  extraModels.value = (item?.models ?? []).join('\n')
  context.value = String(item?.contextWindow ?? '')
  keyId.value = selectedKey ?? (item?.credentialId || item?.keys[0]?.id || '')
  pending.value = undefined
  latency.value = undefined
  closeModelDialog()
  error.value = undefined
  form.value = item ? { name: item.name, baseUrl: item.baseUrl, model: item.model,
    effort: item.effort, alias: key.value?.alias ?? '' } : empty()
}

function restore(id = active.value?.id, selectedKey?: string) {
  const item = services.value.find(item => item.id === id) ?? services.value.find(item => item.id === active.value?.id) ?? services.value[0]
  choose(item, item?.keys.some(k => k.id === selectedKey) ? selectedKey : undefined)
}

async function focusCardAction() {
  await nextTick()
  if (props.visible) panel.value?.querySelector<HTMLElement>('[data-selected="true"] [data-edit-provider]')?.focus()
}

function openEditor(item: Service) {
  choose(item)
  void focusField(0)
}

function restoreCloud(item: PortableProvider) {
  cloudOpen.value = false
  choose()
  form.value = { name: item.name, baseUrl: item.baseUrl, model: item.model, effort: item.effort, alias: '' }
  extraModels.value = (item.models ?? []).join('\n')
  context.value = String(item.contextWindow ?? '')
  void focusField(2)
}

async function focusField(index: number) {
  await nextTick()
  fields.value?.[0]?.querySelectorAll('input')[index]?.focus()
}

function close() {
  ++generation
  if (editId.value) void props.provider.close(editId.value).catch(() => {})
  catalog.value = undefined
  confirming.value = undefined
  cloudOpen.value = false
  closeModelDialog()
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
    if (services.value.length) editing.value = false
  } catch (reason) {
    if (current === generation) error.value = providerError(reason)
  } finally {
    if (current === generation) busy.value = undefined
  }
}
watch([() => props.session, () => props.account?.origin, () => props.account?.userId], load, { immediate: true })
onBeforeUnmount(close)

async function manage(action: ProviderAction, item?: Service) {
  const selected = item ? { id: item.id, version: item.version, keyId: item.credentialId } : selection.value
  if (!selected || !canManage.value) return
  const current = generation
  busy.value = 'manage'
  error.value = undefined
  try {
    const updated = await props.provider.manage(editId.value, selected, action)
    if (current !== generation) return
    catalog.value = updated
    const wasAdvanced = advanced.value
    if (item || !updated.services.some(entry => entry.id === serviceId.value)) {
      restore(item?.id)
      editing.value = !updated.services.length
      void focusCardAction()
    } else {
      restore(serviceId.value, keyId.value)
      advanced.value = wasAdvanced
    }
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

async function run(action: 'enter' | 'test' | 'models' | 'save') {
  if (!editId.value || !canEnter.value || (action !== 'enter' && !credentialId.value)) return
  const current = generation
  const draft = {
    name: form.value.name.trim(), baseUrl: baseUrl.value, model: form.value.model.trim(), alias: form.value.alias.trim(),
    ...(configuredModels.value.length && !invalidModels.value ? { models: configuredModels.value } : {}),
    ...(contextWindow.value !== undefined && !invalidContext.value ? { contextWindow: contextWindow.value } : {}),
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
      const request = ++modelRequest
      const list = await props.provider.models(id, draft, credentialId.value, selection.value)
      if (current === generation && request === modelRequest && props.visible) {
        models.value = [...new Set(list)]
        query.value = ''
        modelDialog.value = true
        await nextTick()
        if (modelDialog.value) modelSearch.value?.$el.querySelector('input')?.focus()
      }
    } else if (action === 'test') {
      latency.value = undefined
      const elapsed = await props.provider.test(id, draft, credentialId.value, selection.value)
      if (current === generation) latency.value = elapsed
    } else {
      const result = await props.provider.save(id, draft, credentialId.value, selection.value)
      if (current !== generation) return
      catalog.value = result.catalog
      restore(result.id, result.credentialId)
      editing.value = false
      void focusCardAction()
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
  <section ref="panel" class="agent-provider" :aria-label="t('agent.services')">
    <div v-if="editId && (services.length || cloud)" class="toolbar">
      <Button v-if="cloud" size="sm" variant="ghost" :disabled="!!busy || dirty" @click="cloudOpen = true">{{ t('agent.cloud.title') }}</Button>
      <Button v-if="services.length" size="sm" :disabled="!!busy || dirty" @click="choose(); focusField(0)">
        <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>{{ t('agent.newService') }}
      </Button>
    </div>
    <p v-if="busy === 'open'" role="status">{{ t('agent.loading') }}</p>
    <template v-if="editId">
      <p v-if="!account && !services.length">{{ t('agent.guestScope') }}</p>
      <div v-if="services.length && !active" role="status"><p>{{ t('agent.noDefault') }}</p></div>
      <SurfacePanel v-for="item in serviceId || !editing ? services : [...services, null]" :key="item?.id ?? 'new'"
        as="article" class="provider-card" :class="{ 'is-active': item && item.id === active?.id }"
        :aria-label="item?.name ?? t('agent.newService')" :data-selected="!!item && item.id === serviceId">
        <header v-if="item" class="provider-card-heading">
          <div>
            <h3>{{ item.name }}</h3>
            <p>{{ item.baseUrl }}</p>
          </div>
          <StatusBadge v-if="!item.enabled || item.id === active?.id" dot :tone="item.enabled ? 'success' : 'neutral'">
            {{ t(item.enabled ? 'agent.inUse' : 'agent.disabled') }}
          </StatusBadge>
          <Button v-if="item.id !== active?.id && !(editing && serviceId === item.id)" size="sm"
            :disabled="!canManage || !item.enabled || !item.keys.some(key => key.id === item.credentialId && key.enabled)"
            @click="manage('default', item)">{{ t('agent.useProvider') }}</Button>
          <Button size="sm" variant="ghost" :disabled="!canManage" data-edit-provider
            :aria-expanded="editing && serviceId === item.id" @click="editing && serviceId === item.id ? editing = false : openEditor(item)">
            {{ t(editing && serviceId === item.id ? 'agent.closeEditor' : 'common.edit') }}
          </Button>
        </header>
        <p v-if="item && (!editing || serviceId !== item.id)" class="model-summary" :title="[item.model, ...(item.models ?? [])].join(' · ')">{{ [item.model, ...(item.models ?? [])].join(' · ') }}</p>
        <template v-if="editing && (item?.id ?? '') === serviceId">
          <SelectField v-if="service && (keyOptions.length > 1 || !key)" :label="t('agent.key')" :options="keyOptions" :model-value="keyId" :disabled="!!busy || dirty || !keyOptions.length"
            :placeholder="t('agent.newKey')" truncate @update:model-value="id => choose(service, id)" />
          <div v-if="service" class="key-row">
            <Button size="sm" :disabled="!!busy || dirty || !service.enabled || !key" @click="choose(service, ''); focusField(2)">{{ t('agent.newKey') }}</Button>
            <Button v-if="key && !isDefault" size="sm" :disabled="locked || !canManage" @click="manage('default')">{{ t(key.id === service.credentialId ? 'agent.useProvider' : 'agent.setDefault') }}</Button>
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
            <Button size="sm" class="fetch-models" :loading="busy === 'models'" :disabled="(!canEnter || !credentialId) && busy !== 'models'" @click="run('models')">{{ t('agent.fetchModels') }}</Button>
          </div>
          <TextareaField v-model="extraModels" :label="t('agent.extraModels')" :description="t('agent.extraModelsHint')"
            :disabled="locked" :rows="2" maxlength="6500" spellcheck="false" :error="invalidModels ? t('agent.invalidModels') : undefined" />
          <Disclosure v-model:open="advanced" :summary="t('agent.providerAdvanced')">
            <div class="advanced-settings">
              <div class="fields">
                <SelectField :label="t('agent.effort')" :options="effortOptions" :disabled="locked" :model-value="form.effort ?? 'auto'"
                  @update:model-value="value => form.effort = reasoningEfforts.find(effort => effort === value)" />
                <TextField v-model="context" :label="t('agent.contextWindow')" :description="t('agent.contextWindowHint')"
                  :disabled="locked" maxlength="7" inputmode="numeric" :error="invalidContext ? t('agent.invalidContext') : undefined" />
              </div>
              <p>{{ t('agent.testHint') }}</p>
              <p v-if="baseUrl" class="target" dir="ltr">POST {{ baseUrl }}/responses</p>
              <p v-if="tested && !error && latency === undefined">{{ t('agent.lastTest') }} · {{ tested }}</p>
              <p v-if="running && service">{{ t('agent.chat.revokeHint') }}</p>
              <div v-if="service" class="key-row">
                <Button size="sm" variant="ghost" :disabled="!canManage" @click="manage('toggle')">{{ t(service.enabled ? 'agent.disableService' : 'agent.enableService') }}</Button>
                <Button v-if="key" size="sm" variant="ghost" :disabled="!canManage" @click="manage('toggleKey')">{{ t(key.enabled ? 'agent.disableKey' : 'agent.enableKey') }}</Button>
                <Button v-if="key" size="sm" variant="ghost" :disabled="!canManage" @click="confirming = 'deleteKey'">{{ t('agent.deleteKey') }}</Button>
                <Button size="sm" variant="ghost" :disabled="!canManage" @click="confirming = 'delete'">{{ t('agent.delete') }}</Button>
              </div>
            </div>
          </Disclosure>
          <div class="actions">
            <Button v-if="dirty || (services.length && (!service || !key))" variant="ghost" size="sm" :disabled="!!busy" @click="restore(serviceId, keyId)">{{ t('agent.revert') }}</Button>
            <Button :loading="busy === 'test'" :disabled="!ready && busy !== 'test'" @click="run('test')">
              {{ t(busy === 'test' ? 'agent.testing' : 'agent.test') }}
            </Button>
            <Button v-if="dirty || !service || !key" variant="primary" :loading="busy === 'save'" :disabled="!ready && busy !== 'save'"
              @click="addressChanged ? confirming = 'address' : run('save')">{{ t('agent.save') }}</Button>
          </div>
          <p v-if="hasChat && (addressChanged || (pending && key))">{{ t('agent.chat.resetOnSave') }}</p>
        </template>
      </SurfacePanel>
    </template>
    <InlineNotice v-if="error" role="alert" tone="warning">
      {{ t(`agent.provider.${error}`) }}
      <template v-if="!editId || error === 'stale'" #actions>
        <Button size="sm" @click="load">{{ t('agent.reload') }}</Button>
      </template>
    </InlineNotice>
    <InlineNotice v-else-if="latency !== undefined" role="status" tone="success">{{ t('agent.connected', { ms: latency }) }}</InlineNotice>
    <Dialog v-model:open="modelDialog" :title="t('agent.selectModel')" :close-label="t('common.closeDialog')">
      <div class="model-picker">
        <p v-if="modelLimit">{{ t('agent.invalidModels') }}</p>
        <p v-else-if="!availableModels.length">{{ t('agent.noNewModels') }}</p>
        <template v-else>
          <SearchField ref="modelSearch" v-model="query" :label="t('agent.searchModels')" :placeholder="t('agent.searchModels')" />
          <p v-if="!matchingModels.length" role="status">{{ t('agent.noMatchingModels') }}</p>
          <ul v-else class="model-picker-list" :aria-label="t('agent.availableModels')">
            <li v-for="model in matchingModels" :key="model"><Button variant="ghost" @click="addModel(model)">{{ model }}</Button></li>
          </ul>
        </template>
      </div>
      <template #footer><Button variant="ghost" @click="modelDialog = false">{{ t('common.cancel') }}</Button></template>
    </Dialog>
    <ProviderCloudDialog v-if="cloud && cloudOpen" :api="cloud" :services="services" @close="cloudOpen = false" @restore="restoreCloud" />
    <ConfirmDialog v-if="confirming" :open="true" :title="t(`agent.${confirming}`)" :close-label="t('common.closeDialog')"
      :description="t(`agent.${confirming}Hint`, { name: confirming === 'deleteKey' ? key?.alias ?? '' : service?.name ?? '' })"
      :confirm-label="t(confirming === 'address' ? 'agent.save' : 'common.confirmDelete')" :cancel-label="t('common.cancel')"
      @update:open="confirming = undefined" @confirm="confirm" />
  </section>
</template>

<style scoped>
.agent-provider { grid-column: 1 / -1; max-inline-size: 54rem; min-inline-size: 0; display: grid; gap: 14px; overflow-wrap: anywhere; }
.provider-card { display: grid; gap: 12px; }
.provider-card.is-active { border-color: var(--zj-border-strong, var(--zj-border)); }
.provider-card-heading > div { flex: 1 1 12rem; min-inline-size: 0; }
h3 { margin: 0; font-size: 15px; font-weight: 400; }
header, .key-row, .actions, .toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.toolbar { justify-content: flex-end; }
.model-summary { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fetch-models { justify-self: start; align-self: end; }
.advanced-settings, .model-picker { display: grid; gap: 10px; }
.model-picker-list { list-style: none; padding: 0; margin: 0; }
.model-picker-list .zj-button { inline-size: 100%; justify-content: flex-start; text-align: start; }
p { margin: 0; color: var(--zj-heading-muted); font-size: 12px; line-height: 1.6; }
.fields { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); }
.key-row :deep(.zj-field) { flex: 1 1 14rem; min-inline-size: 0; }
.key-row p { flex: 1 1 12rem; }
.target { color: var(--zj-ink); user-select: text; margin-block-start: 4px; }
.actions { justify-content: flex-end; }
.actions .is-ghost { margin-inline-end: auto; }
</style>
