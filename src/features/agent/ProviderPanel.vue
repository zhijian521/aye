<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { providerError, type AgentAccount, type AgentProvider, type ProviderDraft, type ProviderError, type SavedProvider } from '../../contracts/agent-provider'
import { activeLocale, t } from '../../localization'
import { Button, InlineNotice, StatusBadge, SurfacePanel, TextField, ZhijianIcons } from '../../ui'

const props = defineProps<{
  provider: AgentProvider
  account: AgentAccount | null
  session: number
  running: boolean
  hasChat: boolean
}>()
const emit = defineEmits<{ target: [id: string, provider: SavedProvider | null, dirty: boolean]; chat: [] }>()
const empty = (): ProviderDraft => ({ name: '', baseUrl: '', model: '', alias: '' })
const form = ref(empty())
const saved = ref<SavedProvider | null>(null)
const pending = ref<{ baseUrl: string; id: string }>()
const editId = ref('')
const busy = ref<'open' | 'enter' | 'test' | 'save'>()
const error = ref<ProviderError>()
const latency = ref<number>()
let generation = 0

function normalizeBase(input: string) {
  const raw = input.trim()
  if (!/^https?:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/i.test(raw)) return ''
  const url = URL.parse(raw)
  if (!url || (url.protocol !== 'https:' && !['127.0.0.1', '[::1]'].includes(url.hostname))) return ''
  const base = url.href.replace(/\/+$/, '')
  return base.endsWith('/responses') || base.length > 2048 ? '' : base
}

const baseUrl = computed(() => normalizeBase(form.value.baseUrl))
const credentialId = computed(() => {
  if (pending.value?.baseUrl === baseUrl.value) return pending.value.id
  if (saved.value?.baseUrl === baseUrl.value) return saved.value.credentialId
  return ''
})
const configured = computed(() => {
  const last = saved.value
  return last && last.credentialId === credentialId.value && last.name === form.value.name
    && last.alias === form.value.alias && last.model === form.value.model
})
const invalidUrl = computed(() => !!form.value.baseUrl.trim() && !baseUrl.value)
const ready = computed(() => !!(baseUrl.value && form.value.name.trim() && form.value.model.trim() && form.value.alias.trim()))
const keyStatus = computed(() => {
  if (credentialId.value) return credentialId.value === saved.value?.credentialId ? 'bound' : 'entered'
  return saved.value || pending.value ? 'rebind' : 'keyHint'
})

watch([editId, saved, configured, busy], () => {
  emit('target', editId.value, saved.value, !configured.value || !!busy.value)
}, { immediate: true })

watch(form, () => {
  latency.value = undefined
  if (error.value !== 'stale') error.value = undefined
}, { deep: true, flush: 'sync' })

function close() {
  ++generation
  if (editId.value) void props.provider.close(editId.value).catch(() => {})
  editId.value = ''
}

function restore(provider: SavedProvider | null) {
  saved.value = provider
  pending.value = undefined
  form.value = provider ? { name: provider.name, baseUrl: provider.baseUrl, model: provider.model, alias: provider.alias } : empty()
}

async function load() {
  close()
  const current = generation
  restore(null)
  error.value = undefined
  busy.value = 'open'
  try {
    const opened = await props.provider.open(props.account)
    if (current !== generation) {
      await props.provider.close(opened.editId)
      return
    }
    editId.value = opened.editId
    restore(opened.provider)
  } catch (reason) {
    if (current === generation) error.value = providerError(reason)
  } finally {
    if (current === generation) busy.value = undefined
  }
}

watch([() => props.session, () => props.account?.origin, () => props.account?.userId], load, { immediate: true })
onBeforeUnmount(close)

async function run(action: 'enter' | 'test' | 'save') {
  if (busy.value || !editId.value || !ready.value || (action !== 'enter' && !credentialId.value)) return
  const current = generation
  const draft = {
    name: form.value.name.trim(), baseUrl: baseUrl.value, model: form.value.model.trim(), alias: form.value.alias.trim(),
  }
  const id = editId.value
  busy.value = action
  error.value = undefined
  try {
    if (action === 'enter') {
      const keyId = await props.provider.enter(id, draft, activeLocale.value === 'en-US')
      if (current !== generation || !keyId) return
      pending.value = { id: keyId, baseUrl: draft.baseUrl }
      latency.value = undefined
    } else if (action === 'test') {
      latency.value = undefined
      const elapsed = await props.provider.test(id, draft, credentialId.value)
      if (current === generation) latency.value = elapsed
    } else {
      const result = await props.provider.save(id, draft, credentialId.value)
      if (current !== generation) return
      const tested = latency.value
      restore(result)
      latency.value = tested
    }
  } catch (reason) {
    if (current === generation) error.value = providerError(reason)
  } finally {
    if (current === generation) busy.value = undefined
  }
}
</script>

<template>
  <SurfacePanel as="section" variant="glass" class="agent-provider" aria-labelledby="provider-title">
    <header>
      <ZhijianIcons.ServersIcon class="zj-icon" aria-hidden="true" />
      <h2 id="provider-title">{{ t('agent.model') }}</h2>
      <StatusBadge v-if="editId" dot :tone="configured ? 'success' : saved || pending ? 'pending' : 'neutral'">
        {{ t(configured ? 'agent.saved' : saved || pending ? 'agent.unsaved' : 'agent.unconfigured') }}
      </StatusBadge>
    </header>
    <p v-if="busy === 'open'" role="status">{{ t('agent.loading') }}</p>
    <template v-if="editId">
      <p>{{ t(account ? 'agent.accountScope' : 'agent.guestScope') }}</p>
      <div class="fields">
        <TextField v-model="form.name" :disabled="!!busy" :label="t('agent.serviceName')" maxlength="80" autocomplete="off" />
        <TextField v-model="form.baseUrl" :disabled="!!busy" :label="t('agent.baseUrl')" maxlength="2048" type="url"
          :error="invalidUrl ? t('agent.provider.invalidUrl') : undefined" placeholder="https://api.openai.com/v1" autocomplete="off" spellcheck="false" />
        <TextField v-model="form.model" :disabled="!!busy" :label="t('agent.modelId')" maxlength="160" autocomplete="off" spellcheck="false" />
        <TextField v-model="form.alias" :disabled="!!busy" :label="t('agent.keyAlias')" maxlength="80" autocomplete="off" />
      </div>
      <div class="key-row">
        <p>{{ t(`agent.${keyStatus}`) }}</p>
        <Button size="sm" :loading="busy === 'enter'" :disabled="!ready || (!!busy && busy !== 'enter')" @click="run('enter')">
          <template #icon><ZhijianIcons.ShieldCheckIcon class="zj-icon" /></template>
          {{ t(credentialId ? 'agent.changeKey' : 'agent.enterKey') }}
        </Button>
      </div>
      <div class="test-info">
        <p>{{ t('agent.testHint') }}</p>
        <p v-if="baseUrl" class="target" dir="ltr">POST {{ baseUrl }}/responses</p>
      </div>
      <div class="actions">
        <Button v-if="saved && !configured" variant="ghost" size="sm" :disabled="!!busy" @click="load">{{ t('agent.revert') }}</Button>
        <Button :loading="busy === 'test'" :disabled="!ready || !credentialId || (!!busy && busy !== 'test')" @click="run('test')">
          {{ t(busy === 'test' ? 'agent.testing' : 'agent.test') }}
        </Button>
        <Button v-if="configured" variant="primary" :disabled="!!busy" @click="emit('chat')">{{ t('agent.chat.start') }}</Button>
        <Button v-else variant="primary" :loading="busy === 'save'" :disabled="running || !ready || !credentialId || (!!busy && busy !== 'save')" @click="run('save')">
          {{ t('agent.save') }}
        </Button>
      </div>
      <p v-if="hasChat && !configured">{{ t(running ? 'agent.chat.waitSave' : 'agent.chat.resetOnSave') }}</p>
    </template>
    <InlineNotice v-if="error" role="alert" tone="warning">
      {{ t(`agent.provider.${error}`) }}
      <template v-if="!editId || error === 'stale'" #actions>
        <Button size="sm" @click="load">{{ t('agent.reload') }}</Button>
      </template>
    </InlineNotice>
    <InlineNotice v-else-if="latency !== undefined" role="status" tone="success">{{ t('agent.connected', { ms: latency }) }}</InlineNotice>
  </SurfacePanel>
</template>

<style scoped>
.agent-provider { display: grid; gap: 14px; overflow-wrap: anywhere; }
header, .key-row, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
header > .zj-icon { inline-size: 22px; block-size: 22px; }
h2 { flex: 1 1 auto; margin: 0 4px; font-size: 17px; font-weight: 400; }
p { margin: 0; color: var(--zj-heading-muted); font-size: 12px; line-height: 1.6; }
.fields { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); }
.key-row p { flex: 1 1 12rem; }
.test-info { border-block-start: 1px solid var(--zj-border); padding-block-start: 12px; }
.target { color: var(--zj-ink); user-select: text; margin-block-start: 4px; }
.actions { justify-content: flex-end; }
.actions .is-ghost { margin-inline-end: auto; }
</style>
