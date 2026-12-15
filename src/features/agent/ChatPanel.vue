<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import type { AgentProvider } from '../../contracts/agent-provider'
import { formatDateTime, t } from '../../localization'
import { Button, InlineNotice, SelectField, SurfacePanel, TextareaField, ZhijianIcons } from '../../ui'
import MarkdownDocument from '../../shared/markdown/MarkdownDocument.vue'
import ChatAttachments from './ChatAttachments.vue'
import ChatLibrary from './ChatLibrary.vue'
import type { ChatSession } from './chat'
import ChatSettings from './ChatSettings.vue'
import ChatTransfer from './ChatTransfer.vue'

const props = defineProps<{
  chat: ChatSession
  api?: AgentProvider
  openExternal?: (url: string) => Promise<void>
  visible: boolean
  checking: boolean
  engineStatus: string
  editId: string
  ready: boolean
  dirty: boolean
}>()
const emit = defineEmits<{ setup: [focusProvider: boolean] }>()
const { state, service, key, canSubmit, current: selected, receiving } = props.chat
const switchingLocked = computed(() => state.managing || (!!state.active && !!(state.transfer || state.destination)))
const background = computed(() => [...state.running.keys()].filter(id => id !== state.current))
const copied = ref('')
const copyFailed = ref(false)
const linkFailed = ref(false)
watch(() => state.current, () => { linkFailed.value = false; copied.value = '' })

async function openLink(url: string) {
  const id = state.current
  linkFailed.value = false
  try {
    if (props.openExternal) await props.openExternal(url)
    else linkFailed.value = true
  } catch {
    if (state.current === id) linkFailed.value = true
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
async function copy(id: string, text: string) {
  const chatId = state.current
  try {
    await navigator.clipboard.writeText(text)
    copyFailed.value = false
  } catch { copyFailed.value = true }
  if (chatId !== state.current) return
  copied.value = id
  clearTimeout(timer)
  timer = setTimeout(() => { copied.value = '' }, 2200)
}
const log = useTemplateRef<HTMLElement>('log')
const composer = useTemplateRef<HTMLElement>('composer')
const options = computed(() => state.chats.filter(chat => !chat.archived || chat.id === state.current).map(chat => ({
  value: chat.id,
  label: [state.running.has(chat.id) ? t('agent.chat.receiving') : '', state.unread.has(chat.id) ? t('agent.library.unread') : '', chat.group, chat.title || t('agent.chat.untitled'), formatDateTime(new Date(chat.updated).toISOString())].filter(Boolean).join(' · '),
})))
const previousConfig = computed(() => !!state.current && !service.value)
const hasServices = computed(() => state.services.some(item => item.enabled && item.keys.some(key => key.enabled)))
const canSend = computed(() => props.ready && canSubmit.value && !state.destination && !props.dirty && !!props.editId
  && !!state.draft.trim() && !state.active && !state.loading && !state.loadError)
const last = computed(() => state.turns.at(-1))

function follow() {
  const el = log.value
  if (el && props.visible && state.follow) el.scrollTop = el.scrollHeight
}

function rememberScroll() {
  const el = log.value
  if (!el || !props.visible || state.loading || !state.turns.length || !el.clientHeight) return
  state.scrollTop = el.scrollTop
  state.follow = el.scrollHeight - el.clientHeight - el.scrollTop < 24
}

async function restore() {
  // Wait for v-show and the Markdown children to finish laying out the log.
  await nextTick()
  if (!props.visible || !log.value || state.loading) return
  log.value.scrollTop = state.follow ? log.value.scrollHeight : state.scrollTop
  state.unread.delete(state.current)
}

onMounted(restore)
onBeforeUnmount(() => { state.visible = false; clearTimeout(timer) })
watch(() => props.visible, visible => { state.visible = visible }, { immediate: true })
watch([last, () => last.value?.answer, () => state.active], follow, { flush: 'post' })
watch([() => props.visible, () => state.current, () => state.loading], restore, { flush: 'post' })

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
      <Button v-if="hasServices" size="sm" :disabled="switchingLocked" @click="newChat">
        <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>
        {{ t('agent.chat.fresh') }}
      </Button>
    </header>
    <p v-if="state.choice" class="address">{{ state.choice.baseUrl }} · {{ t('agent.chat.toolsOff') }}</p>
    <div v-if="!hasServices || !ready || dirty" class="setup">
      <p>{{ t('agent.title') }} · {{ engineStatus }}</p>
      <p v-if="!hasServices">{{ t(editId ? 'agent.chat.configure' : 'agent.chat.checkService') }}</p>
      <p v-else-if="dirty">{{ t('agent.chat.saveFirst') }}</p>
      <Button v-if="!hasServices || !checking || dirty" variant="primary" @click="emit('setup', !hasServices || dirty)">
        {{ t(!hasServices || dirty ? 'agent.chat.configureButton' : 'agent.chat.engineButton') }}
      </Button>
    </div>
    <div v-if="hasServices || state.chats.length" class="history">
      <SelectField :label="t('agent.chat.history')" :options="options" :disabled="switchingLocked || !options.length" truncate
        :placeholder="t(options.length || state.loading ? 'agent.chat.fresh' : 'agent.chat.empty')" :model-value="selected?.id ?? ''" @update:model-value="chat.select" />
      <ChatLibrary v-if="visible" :chat="chat" :edit-id="editId" :locked="switchingLocked || state.loading" />
    </div>
    <InlineNotice v-if="selected?.archived">{{ t('agent.library.archivedHint') }}</InlineNotice>
    <InlineNotice v-if="background.length" role="status">
      {{ t('agent.library.background', { count: background.length }) }}
      <template #actions><Button size="sm" :disabled="switchingLocked" @click="chat.select(background[0])">{{ t('agent.library.return') }}</Button></template>
    </InlineNotice>
    <p v-if="state.loading" role="status">{{ t('agent.chat.loading') }}</p>
    <InlineNotice v-else-if="state.loadError || state.refreshFailed" role="alert" tone="warning">
      {{ t(`agent.chat.${state.loadError ?? 'historyFailed'}`) }}
      <template #actions><Button size="sm" @click="chat.load(!state.loadError)">{{ t('agent.reload') }}</Button></template>
    </InlineNotice>
    <InlineNotice v-else-if="previousConfig" tone="neutral">{{ t('agent.chat.previousConfig') }}</InlineNotice>
    <div v-show="state.turns.length" ref="log" class="messages" role="log" :aria-label="t('agent.chat.messages')"
      aria-live="off" tabindex="0" @scroll="rememberScroll">
      <article v-for="turn in state.turns" class="turn" :key="turn.id">
        <p class="question" dir="auto">{{ turn.question }}</p>
        <p v-if="turn.id === state.active && turn.answer" class="answer streaming" dir="auto">{{ turn.answer }}</p>
        <template v-else-if="turn.answer">
          <MarkdownDocument class="answer" dir="auto" :source="turn.answer" handle-links @open-link="openLink" />
          <Button size="sm" variant="ghost" class="copy" @click="copy(turn.id, turn.answer)">
            {{ t(copied === turn.id ? (copyFailed ? 'markdown.copyFailed' : 'markdown.copied') : 'agent.library.copy') }}
          </Button>
        </template>
        <p v-if="turn.id !== state.active" class="receipt" dir="auto">
          <template v-if="turn.route">{{ turn.route.baseUrl }} · {{ turn.route.model }} · </template>
          <span v-if="turn.route?.usage" :title="t('agent.chat.details', { cached: turn.route.usage.cachedInputTokens, reasoning: turn.route.usage.reasoningOutputTokens })">
            {{ t('agent.chat.usage', { input: turn.route.usage.inputTokens, output: turn.route.usage.outputTokens, total: turn.route.usage.totalTokens }) }}
          </span>
          <template v-else>{{ t('agent.chat.unknownUsage') }}</template>
        </p>
        <InlineNotice v-if="turn.error" role="status" :tone="turn.error === 'stopped' ? 'neutral' : 'warning'">
          {{ t(`agent.chat.${turn.error}`) }}
        </InlineNotice>
      </article>
    </div>
    <InlineNotice v-if="linkFailed" role="alert" tone="warning">{{ t('agent.library.linkFailed') }}</InlineNotice>
    <Button v-if="!state.follow && state.turns.length" size="sm" @click="state.follow = true; follow()">
      <template #icon><ZhijianIcons.ArrowDownIcon class="zj-icon" /></template>{{ t('agent.library.latest') }}
    </Button>
    <div ref="composer" class="composer">
      <ChatSettings v-if="hasServices" :chat="chat" :api="api" :edit-id="editId" :dirty="dirty" />
      <ChatTransfer v-if="visible && (state.destination || state.transfer)" :chat="chat" />
      <ChatAttachments v-if="hasServices" :chat="chat" :api="api" :edit-id="editId" :dirty="dirty" />
      <TextareaField v-model="state.draft" :label="t('agent.chat.input')" :readonly="receiving || selected?.archived" :disabled="!service || state.loading || previousConfig || !!state.loadError" maxlength="16000"
        :rows="2" :placeholder="t('agent.chat.placeholder')" @keydown="keydown" />
      <div class="actions">
        <p role="status">
          <template v-if="receiving">{{ t(state.stopping ? 'agent.chat.stopping' : 'agent.chat.receiving') }}</template>
          <template v-else-if="service && !state.loadError && !previousConfig">{{ t(last?.error ? 'agent.chat.nextFresh' : 'agent.chat.hint') }}</template>
        </p>
        <Button v-if="receiving" :loading="state.stopping" @click="stop">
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
.address { margin-top: 4px; }
.address, .receipt { user-select: text; }
.messages {
  max-block-size: clamp(144px, 38vh, 520px);
  margin-block-start: 14px;
  padding: 12px 6px 4px 0;
  border-block-start: 1px solid var(--zj-border);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  overflow-anchor: none;
}
.history { display: flex; gap: 8px; align-items: end; }
.history :deep(.zj-field) { flex: 1; min-inline-size: 0; }
.turn { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.copy { justify-self: start; }
.answer.markdown-document { --md-padding: 0; --md-measure: 100%; --md-text: 14px; white-space: normal; }
.turn + .turn { margin-block-start: 18px; }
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
