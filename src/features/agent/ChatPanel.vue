<script setup lang="ts">
import { computed, nextTick, onMounted, useTemplateRef, watch } from 'vue'

import type { AgentProvider } from '../../contracts/agent-provider'
import { formatDateTime, t } from '../../localization'
import { Button, InlineNotice, SelectField, SurfacePanel, TextareaField, ZhijianIcons } from '../../ui'
import type { ChatSession } from './chat'
import ChatSettings from './ChatSettings.vue'

const props = defineProps<{
  chat: ChatSession
  api?: AgentProvider
  visible: boolean
  checking: boolean
  engineStatus: string
  editId: string
  ready: boolean
  dirty: boolean
}>()
const emit = defineEmits<{ setup: [focusProvider: boolean] }>()
const { state, service, key, canSubmit } = props.chat
const log = useTemplateRef<HTMLElement>('log')
const composer = useTemplateRef<HTMLElement>('composer')
const options = computed(() => state.chats.map(chat => ({
  value: chat.id,
  label: [chat.title || t('agent.chat.untitled'), formatDateTime(new Date(chat.updated).toISOString())].join(' · '),
})))
const selected = computed(() => state.chats.find(entry => entry.id === state.current))
const previousConfig = computed(() => !!state.current && !service.value)
const hasServices = computed(() => state.services.some(item => item.enabled && item.keys.some(key => key.enabled)))
const canSend = computed(() => props.ready && canSubmit.value && !props.dirty && !!props.editId
  && !!state.draft.trim() && !state.active && !state.loading && !state.loadError)
const last = computed(() => state.turns.at(-1))

function follow() {
  const el = log.value
  if (el && state.follow) el.scrollTop = el.scrollHeight
}

function rememberScroll() {
  const el = log.value
  if (!el || !props.visible) return
  state.scrollTop = el.scrollTop
  state.follow = el.scrollHeight - el.clientHeight - el.scrollTop < 24
}

onMounted(() => {
  if (log.value) log.value.scrollTop = state.scrollTop
  follow()
})
watch([last, () => last.value?.answer, () => state.active], follow, { flush: 'post' })
watch(() => props.visible, visible => {
  if (visible && log.value) {
    log.value.scrollTop = state.scrollTop
    follow()
  }
}, { flush: 'post' })

async function newChat() {
  await props.chat.select('')
  await nextTick()
  focusInput()
}

function focusInput() {
  composer.value?.querySelector('textarea')?.focus({ preventScroll: true })
}

function send() {
  if (!canSend.value) return
  focusInput()
  void props.chat.send(props.editId)
}

function keydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.isComposing && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault()
    if (!event.repeat) send()
  }
}

function stop() {
  focusInput()
  void props.chat.stop()
}
</script>

<template>
  <SurfacePanel as="section" variant="glass" class="agent-chat" aria-labelledby="chat-title">
    <header>
      <h2 id="chat-title">{{ t('agent.chat.title') }}</h2>
      <span v-if="service && state.choice">{{ [service.name, state.choice.model, key?.alias].filter(Boolean).join(' · ') }}</span>
      <Button v-if="hasServices" size="sm" :disabled="!!state.active" @click="newChat">
        <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>
        {{ t('agent.chat.fresh') }}
      </Button>
    </header>
    <p v-if="state.choice" class="address">{{ state.choice.baseUrl }}</p>
    <div v-if="!hasServices || !ready || dirty" class="setup">
      <p>{{ t('agent.title') }} · {{ engineStatus }}</p>
      <p v-if="!hasServices">{{ t(editId ? 'agent.chat.configure' : 'agent.chat.checkService') }}</p>
      <p v-else-if="dirty">{{ t('agent.chat.saveFirst') }}</p>
      <Button v-if="!hasServices || !checking || dirty" variant="primary" @click="emit('setup', !hasServices || dirty)">
        {{ t(!hasServices || dirty ? 'agent.chat.configureButton' : 'agent.chat.engineButton') }}
      </Button>
    </div>
    <div v-if="hasServices || options.length" class="history">
      <SelectField :label="t('agent.chat.history')" :options="options" :disabled="!!state.active || !options.length" truncate
        :placeholder="t(options.length || state.loading ? 'agent.chat.fresh' : 'agent.chat.empty')" :model-value="selected?.id ?? ''" @update:model-value="chat.select" />
    </div>
    <p v-if="state.loading" role="status">{{ t('agent.chat.loading') }}</p>
    <InlineNotice v-else-if="state.loadError || state.refreshFailed" role="alert" tone="warning">
      {{ t(`agent.chat.${state.loadError ?? 'historyFailed'}`) }}
      <template #actions><Button size="sm" @click="chat.load(!state.loadError)">{{ t('agent.reload') }}</Button></template>
    </InlineNotice>
    <InlineNotice v-else-if="previousConfig" tone="neutral">{{ t('agent.chat.previousConfig') }}</InlineNotice>
    <div v-show="state.turns.length" ref="log" class="messages" role="log" :aria-label="t('agent.chat.messages')"
      aria-live="off" tabindex="0" @scroll="rememberScroll">
      <article v-for="turn in state.turns" :key="turn.id">
        <p class="question" dir="auto">{{ turn.question }}</p>
        <p v-if="turn.answer" class="answer" dir="auto">{{ turn.answer }}</p>
        <InlineNotice v-if="turn.error" role="status" :tone="turn.error === 'stopped' ? 'neutral' : 'warning'">
          {{ t(`agent.chat.${turn.error}`) }}
        </InlineNotice>
      </article>
    </div>
    <div ref="composer" class="composer">
      <ChatSettings v-if="hasServices" :chat="chat" :api="api" :edit-id="editId" :dirty="dirty" />
      <TextareaField v-model="state.draft" :label="t('agent.chat.input')" :readonly="!!state.active" :disabled="!service || state.loading || previousConfig || !!state.loadError" maxlength="16000"
        :rows="2" :placeholder="t('agent.chat.placeholder')" @keydown="keydown" />
      <div class="actions">
        <p role="status">
          <template v-if="state.active">{{ t(state.stopping ? 'agent.chat.stopping' : 'agent.chat.receiving') }}</template>
          <template v-else-if="service && !state.loadError && !previousConfig">{{ t(last?.error ? 'agent.chat.nextFresh' : 'agent.chat.hint') }}</template>
        </p>
        <Button v-if="state.active" :loading="state.stopping" @click="stop">
          <template #icon><ZhijianIcons.SquareIcon class="zj-icon" /></template>
          {{ t('agent.chat.stop') }}
        </Button>
        <Button v-else variant="primary" :disabled="!canSend" @click="send">
          <template #icon><ZhijianIcons.ArrowUpIcon class="zj-icon" /></template>
          {{ t('agent.chat.send') }}
        </Button>
      </div>
      <InlineNotice v-if="state.stopFailed" tone="warning" role="alert">{{ t('agent.chat.stopFailed') }}</InlineNotice>
    </div>
  </SurfacePanel>
</template>

<style scoped>
.agent-chat { grid-column: 1 / -1; overflow-wrap: anywhere; }
header, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
h2 { margin: 0; font-size: 17px; font-weight: 400; }
header .zj-button { margin-inline-start: auto; }
.setup { display: grid; justify-items: start; gap: 8px; margin-block-start: 14px; }
.history, .inline-notice { margin-block-start: 14px; }
p, header span { margin: 0; font-size: 12px; color: var(--zj-heading-muted); line-height: 1.6; }
.address { margin-top: 4px; user-select: text; }
.messages {
  max-block-size: clamp(144px, 35vh, 440px);
  margin-block-start: 14px;
  padding: 12px 6px 4px 0;
  border-block-start: 1px solid var(--zj-border);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  overflow-anchor: none;
}
article { display: grid; gap: 10px; }
article + article { margin-block-start: 18px; }
.question, .answer { white-space: pre-wrap; user-select: text; font-size: 14px; color: var(--zj-ink); }
.question {
  justify-self: end;
  max-inline-size: 85%;
  border-radius: var(--zj-radius);
  padding: 8px 12px;
  background: var(--zj-rail-selected);
  color: var(--zj-rail-current-ink, var(--zj-inverse-ink));
}
.composer { container-type: inline-size; display: grid; gap: 10px; margin-top: 14px; }
.actions { justify-content: flex-end; }
.actions p { flex: 1 1 12rem; }
</style>
