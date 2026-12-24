<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import type { ChatTurn } from '../../contracts/agent-chat'
import type { AgentProvider } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, InlineNotice, StatusBadge, ZhijianIcons } from '../../ui'
import ChatComposer from '../../shared/chat/ChatComposer.vue'
import MarkdownDocument from '../../shared/markdown/MarkdownDocument.vue'
import ChatAttachments from './ChatAttachments.vue'
import type { ChatSession } from './chat'
import ComposerChoices from './ComposerChoices.vue'
import { ContextMenu as SessionContextMenu } from '../../ui'

const props = defineProps<{
    brand?: string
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
const { state, service, canSubmit, current: selected, receiving, switchingLocked, focusRequest } = props.chat
const background = computed(() => [...state.running.keys()].filter((id) => id !== state.current))
const replyMenu = useTemplateRef('replyMenu')
const copied = ref('')
const copyFailed = ref(false)
const linkFailed = ref(false)
watch([() => state.current, () => props.visible], () => {
    linkFailed.value = false
    copied.value = ''
    replyMenu.value?.close()
})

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
    } catch {
        copyFailed.value = true
    }
    if (chatId !== state.current) return
    copied.value = id
    clearTimeout(timer)
    timer = setTimeout(() => {
        copied.value = ''
    }, 2200)
}
const log = useTemplateRef<HTMLElement>('log')
const composer = useTemplateRef<InstanceType<typeof ChatComposer>>('composer')
const attachments = useTemplateRef<InstanceType<typeof ChatAttachments>>('attachments')
const welcome = computed(() => !state.turns.length && !state.current && !state.loading && !state.loadError)
const ideas = [
    { id: 'write', icon: ZhijianIcons.PencilIcon },
    { id: 'organize', icon: ZhijianIcons.ListIcon },
    { id: 'explain', icon: ZhijianIcons.CodeIcon },
] as const
function suggest(id: (typeof ideas)[number]['id']) {
    if (state.draft) return
    state.draft = t(`agent.controls.${id}Prompt`)
    composer.value?.focus()
}
const hasServices = computed(() => !!service.value && !!props.chat.key.value)
const canSend = computed(
    () =>
        props.ready &&
        canSubmit.value &&
        !props.dirty &&
        !!props.editId &&
        !!state.draft.trim() &&
        !state.active &&
        !state.loading &&
        !state.loadError,
)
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

const logResize = new ResizeObserver(follow)
onMounted(() => {
    if (log.value) logResize.observe(log.value)
    void restore()
})
onBeforeUnmount(() => {
    logResize.disconnect()
    state.visible = false
    clearTimeout(timer)
})
watch(
    () => props.visible,
    (visible) => {
        state.visible = visible
    },
    { immediate: true },
)
watch([last, () => last.value?.answer, () => state.active], follow, { flush: 'post' })
watch([() => props.visible, () => state.current, () => state.loading], restore, { flush: 'post' })

watch(
    focusRequest,
    async () => {
        await nextTick()
        if (props.visible) composer.value?.focus()
    },
    { flush: 'post' },
)

function send() {
    if (!canSend.value) return
    void props.chat.send(props.editId)
}

function elapsed(ms?: number) {
    if (ms === undefined) return '—'
    return t('agent.chat.seconds', { value: ms < 100 ? '< 0.1' : (ms / 1000).toFixed(1) })
}

function actions(event: MouseEvent | KeyboardEvent, turn: ChatTurn) {
    if (
        turn.id === state.active ||
        !turn.answer ||
        (event instanceof KeyboardEvent && event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))
    )
        return
    if (
        event instanceof MouseEvent &&
        (window.getSelection()?.toString() || (event.target instanceof Element && event.target.closest('a, button')))
    )
        return
    const canEdit = service.value && !receiving.value && !selected.value?.archived
    void replyMenu.value?.show(event, turn.id, [
        { id: 'copy', label: t('agent.library.copy') },
        ...(canEdit
            ? [
                  {
                      id: 'quote',
                      label: t('agent.controls.quote'),
                      disabled: state.draft.length + turn.answer.length + 6 > 16000,
                  },
                  {
                      id: 'reuse',
                      label: t('agent.controls.reuse'),
                      disabled: state.draft.length + turn.question.length + 2 > 16000,
                  },
              ]
            : []),
    ])
}

function applyAction(id: string, action: string) {
    const turn = state.turns.find((item) => item.id === id)
    if (!turn) return
    if (action === 'copy') void copy(id, turn.answer)
    else if (service.value && !receiving.value && !selected.value?.archived) {
        append(action === 'quote' ? '> ' + turn.answer + '\n\n' : turn.question)
    }
}

function append(text: string) {
    const next = [state.draft, text].filter(Boolean).join('\n\n')
    if (next.length > 16000) return
    state.draft = next
    composer.value?.focus()
}

function resumeFollow() {
    state.follow = true
    follow()
}
</script>

<template>
    <section
        class="agent-chat"
        :class="{ welcome }"
        :aria-label="t(chat.assistant ? 'agent.nav.assistantSessions' : 'agent.chat.messages')"
    >
        <div v-if="!hasServices || !ready || dirty" class="setup">
            <p v-if="!hasServices">{{ t(editId ? 'agent.chat.configure' : 'agent.chat.checkService') }}</p>
            <p v-else-if="dirty">{{ t('agent.chat.saveFirst') }}</p>
            <p v-else-if="!checking">{{ engineStatus }}</p>
        </div>
        <InlineNotice v-if="selected?.archived">{{ t('agent.library.archivedHint') }}</InlineNotice>
        <InlineNotice v-if="background.length" role="status">
            {{ t('agent.library.background', { count: background.length }) }}
            <template #actions
                ><Button size="sm" :disabled="switchingLocked" @click="chat.select(background[0])">{{
                    t('agent.library.return')
                }}</Button></template
            >
        </InlineNotice>
        <p v-if="state.loading" role="status">{{ t('agent.chat.loading') }}</p>
        <InlineNotice v-else-if="state.loadError || state.refreshFailed" role="alert" tone="warning">
            {{ t(`agent.chat.${state.loadError ?? 'historyFailed'}`) }}
            <template #actions
                ><Button size="sm" @click="chat.load(!state.loadError)">{{ t('agent.reload') }}</Button></template
            >
        </InlineNotice>
        <InlineNotice v-else-if="chat.differentSite.value && !receiving && !selected?.archived">
            {{ t('agent.chat.siteBoundary') }}
        </InlineNotice>
        <div
            v-show="state.turns.length"
            ref="log"
            class="messages"
            role="log"
            :aria-label="t('agent.chat.messages')"
            aria-live="off"
            tabindex="0"
            @scroll="rememberScroll"
        >
            <article v-for="turn in state.turns" class="turn" :key="turn.id">
                <p class="question" dir="auto">{{ turn.question }}</p>
                <p v-if="turn.id === state.active && turn.answer" class="answer streaming" dir="auto">
                    {{ turn.answer }}
                </p>
                <template v-else-if="turn.answer">
                    <div
                        class="reply"
                        tabindex="0"
                        aria-haspopup="menu"
                        aria-keyshortcuts="Shift+F10"
                        :aria-label="t('agent.chat.actions')"
                        @contextmenu="actions($event, turn)"
                        @keydown="actions($event, turn)"
                    >
                        <MarkdownDocument
                            class="answer"
                            dir="auto"
                            :source="turn.answer"
                            handle-links
                            @open-link="openLink"
                        />
                    </div>
                </template>
                <div
                    v-if="turn.id !== state.active"
                    class="receipt"
                    :title="turn.route ? turn.route.baseUrl + ' · ' + turn.route.model : undefined"
                >
                    <StatusBadge
                        ><ZhijianIcons.HistoryIcon class="zj-icon" />{{
                            t('agent.chat.elapsed', { value: elapsed(turn.elapsedMs) })
                        }}</StatusBadge
                    >
                    <StatusBadge
                        v-for="key in ['inputTokens', 'outputTokens'] as const"
                        :key="key"
                        :title="
                            turn.route?.usage
                                ? t('agent.chat.details', {
                                      cached: turn.route.usage.cachedInputTokens,
                                      reasoning: turn.route.usage.reasoningOutputTokens,
                                  })
                                : t('agent.chat.unknownUsage')
                        "
                    >
                        <component
                            :is="key === 'inputTokens' ? ZhijianIcons.ArrowDownLeftIcon : ZhijianIcons.ArrowUpRightIcon"
                            class="zj-icon"
                        />
                        {{ t(`agent.chat.${key}`, { value: turn.route?.usage?.[key]?.toLocaleString() ?? '—' })
                        }}<template v-if="turn.route?.usage"> Token</template>
                    </StatusBadge>
                </div>
                <InlineNotice v-if="turn.error" role="status" :tone="turn.error === 'stopped' ? 'neutral' : 'warning'">
                    {{ t(`agent.chat.${turn.error}`) }}
                </InlineNotice>
            </article>
        </div>
        <SessionContextMenu ref="replyMenu" @choose="applyAction" />
        <span v-if="copied" class="copy-result" role="status">{{
            t(copyFailed ? 'markdown.copyFailed' : 'markdown.copied')
        }}</span>
        <InlineNotice v-if="linkFailed" role="alert" tone="warning">{{ t('agent.library.linkFailed') }}</InlineNotice>
        <div class="composer-dock">
            <div v-if="welcome && hasServices && ready && !dirty" class="greeting">
                <img v-if="brand" :src="brand" alt="" draggable="false" width="42" height="42" />
                <h2>{{ t(chat.assistant ? 'agent.assistant.greeting' : 'agent.controls.greeting') }}</h2>
            </div>
            <Button v-if="!state.follow && state.turns.length" size="sm" class="latest" @click="resumeFollow">
                <template #icon><ZhijianIcons.ArrowDownIcon class="zj-icon" /></template>{{ t('agent.library.latest') }}
            </Button>
            <ChatComposer
                ref="composer"
                v-model="state.draft"
                :label="t('agent.chat.input')"
                :placeholder="t('agent.chat.placeholder')"
                :readonly="receiving || selected?.archived"
                :disabled="!service || state.loading || !!state.loadError"
                :max-length="16000"
                :can-send="canSend"
                :receiving="receiving"
                :stopping="state.stopping"
                :send-label="t('agent.chat.send')"
                :stop-label="t('agent.chat.stop')"
                @submit="send"
                @stop="chat.stop()"
            >
                <template #context>
                    <ChatAttachments
                        v-if="hasServices || state.files.length"
                        ref="attachments"
                        :chat="chat"
                        :api="api"
                        :edit-id="editId"
                        :dirty="dirty"
                    />
                </template>
                <template v-if="hasServices" #attachments>
                    <Button
                        class="attach"
                        size="sm"
                        variant="outline"
                        :aria-label="t('agent.files.add')"
                        :loading="state.readingFiles"
                        :disabled="attachments?.locked"
                        :title="t('agent.files.add')"
                        @click="attachments?.choose()"
                    >
                        <ZhijianIcons.PlusIcon class="zj-icon" aria-hidden="true" />
                    </Button>
                </template>
                <template v-if="hasServices" #options>
                    <ComposerChoices
                        :service="service"
                        :model="state.choice?.model"
                        :effort="state.choice?.effort"
                        :disabled="!visible || receiving || selected?.archived || state.loading || !editId"
                        @model="(model) => chat.configure({ model })"
                        @effort="(effort) => chat.configure({ effort })"
                    />
                </template>
            </ChatComposer>
            <div v-if="welcome && ready && service && !dirty" class="ideas">
                <template v-if="!state.draft && !state.files.length">
                    <Button v-for="idea in ideas" :key="idea.id" variant="outline" size="sm" @click="suggest(idea.id)">
                        <component :is="idea.icon" class="zj-icon" aria-hidden="true" />{{
                            t(`agent.controls.${idea.id}`)
                        }}
                    </Button>
                </template>
            </div>
            <p v-if="receiving || (service && !state.loadError && last?.error)" class="composer-status" role="status">
                {{
                    t(
                        receiving
                            ? state.stopping
                                ? 'agent.chat.stopping'
                                : 'agent.chat.receiving'
                            : 'agent.chat.nextFresh',
                    )
                }}
            </p>
            <InlineNotice v-if="state.stopFailed" tone="warning" role="alert">{{
                t('agent.chat.stopFailed')
            }}</InlineNotice>
        </div>
    </section>
</template>

<style scoped>
.agent-chat {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-inline-size: 0;
    min-block-size: 0;
    overflow-wrap: anywhere;
    inline-size: min(100%, 48rem);
    margin-inline: auto;
}
.welcome {
    overflow-y: auto;
}
.welcome .composer-dock {
    margin-block: auto;
    padding-block: var(--zj-space-md);
}
.greeting {
    display: grid;
    justify-items: center;
    gap: 14px;
    margin-block-end: 24px;
}
.greeting h2 {
    margin: 0;
    font-size: clamp(22px, 3vw, 30px);
    font-weight: 400;
}
.ideas {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 8px;
    min-block-size: 34px;
    margin-block-start: 16px;
}
.ideas .zj-button {
    min-block-size: 34px;
    border-color: var(--zj-border);
    border-radius: 99px;
    padding-inline: 13px;
}
.ideas .zj-icon {
    inline-size: 15px;
    block-size: 15px;
}
.attach {
    flex: none;
    inline-size: 32px;
    block-size: 32px;
    padding: 0;
    border-radius: 50%;
}
.attach {
    border-color: var(--zj-border);
}
@media (max-height: 680px) {
    .greeting {
        gap: 6px;
        margin-block-end: 12px;
    }
    .ideas {
        margin-block-start: 8px;
        gap: 4px;
    }
    .ideas .zj-button {
        padding-inline: 8px;
    }
}
.setup {
    display: grid;
    justify-items: start;
    gap: 8px;
    margin-block-start: 14px;
}
.inline-notice {
    margin-block-start: 14px;
}
p {
    margin: 0;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-heading-muted);
    line-height: 1.6;
}
.receipt {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    user-select: text;
    font-variant-numeric: tabular-nums;
}
.receipt .status-badge {
    background: var(--zj-control-track);
    color: var(--zj-heading-muted);
}
.receipt .zj-icon {
    inline-size: 13px;
    block-size: 13px;
}
.copy-result {
    position: absolute;
    align-self: center;
    padding: 5px 10px;
    background: var(--zj-surface);
    border-radius: var(--zj-radius);
    box-shadow: var(--zj-compact-shadow);
    font-size: var(--zj-text-caption);
}
.messages {
    /* Keep Markdown's absolutely positioned screen-reader status inside the transcript. */
    position: relative;
    flex: 1 1 auto;
    min-block-size: 0;
    margin-block-start: 14px;
    padding: 12px 6px 4px 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    overflow-anchor: none;
}
.turn {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
}
.answer.markdown-document {
    --md-padding: 0;
    --md-measure: 100%;
    --md-text: var(--zj-text-body, 14px);
    white-space: normal;
}
.answer.streaming {
    font-family: var(--zj-reading-font, var(--zj-font));
    line-height: var(--zj-reading-leading, 1.75);
}
.turn + .turn {
    margin-block-start: 32px;
}
.question,
.answer {
    white-space: pre-wrap;
    user-select: text;
    font-size: var(--zj-text-body, 14px);
    color: var(--zj-ink);
}
.question {
    justify-self: end;
    max-inline-size: 85%;
    border-radius: calc(var(--zj-radius) + 10px);
    padding: 12px 18px;
    margin-block-end: 14px;
    background: var(--zj-control-track);
}
.composer-dock {
    display: grid;
    flex: none;
    gap: var(--zj-space-xs);
    margin-block-start: auto;
    padding-block-start: var(--zj-space-sm);
}
.composer-status,
.latest {
    justify-self: center;
}
</style>
