<script setup lang="ts">
import type { MemoryAccess } from './memory'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import type { ChatTurn } from '../../contracts/agent-chat'
import type { AgentProvider } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, InlineNotice, ZhijianIcons } from '../../ui'
import ChatComposer from '../../shared/chat/ChatComposer.vue'
import MarkdownDocument from '../../shared/markdown/MarkdownDocument.vue'
import WorkbenchReview from './WorkbenchReview.vue'
import ChatAttachments from './ChatAttachments.vue'
import ReplyProgress from './ReplyProgress.vue'
import type { ChatSession } from './chat'
import ComposerChoices from './ComposerChoices.vue'
import { ContextMenu as SessionContextMenu } from '../../ui'

const props = defineProps<{
    extension?: () => import('../../contracts/agent-extensions').ExtensionGrant | undefined
    memory?: MemoryAccess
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
const wb = props.chat.workbench
const toolMode = computed({
    get: () => wb?.modes.get(state.current) ?? 'ask',
    set: (next: 'read' | 'ask' | 'auto') => wb?.modes.set(state.current, next),
})
const toolModeMenu = useTemplateRef('toolModeMenu')
const toolModeOptions = computed(() => [
    { id: 'read', label: t('agent.tool.read'), checked: toolMode.value === 'read' },
    { id: 'ask', label: t('agent.permission.ask'), checked: toolMode.value === 'ask' },
    { id: 'auto', label: t('agent.tool.auto'), checked: toolMode.value === 'auto' },
])
const toolModeLabel = computed(() => toolModeOptions.value.find((option) => option.id === toolMode.value)?.label ?? '')
function openToolModeMenu(event: MouseEvent) {
    void toolModeMenu.value?.show(event, 'workbench-mode', toolModeOptions.value)
}
function chooseToolMode(_id: string, action: string) {
    if (action === 'read' || action === 'ask' || action === 'auto') toolMode.value = action
}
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
const welcome = computed(() => !state.turns.length && !state.current && !state.loadError)
const ideas = computed(() =>
    wb?.available()
        ? ([
              { id: 'today', icon: ZhijianIcons.CalendarCheckIcon },
              { id: 'task', icon: ZhijianIcons.ChecklistIcon },
              { id: 'note', icon: ZhijianIcons.NotebookIcon },
              { id: 'habit', icon: ZhijianIcons.TargetIcon },
          ] as const)
        : ([
              { id: 'write', icon: ZhijianIcons.PencilIcon },
              { id: 'organize', icon: ZhijianIcons.ListIcon },
              { id: 'explain', icon: ZhijianIcons.CodeIcon },
          ] as const),
)
function suggest(id: (typeof ideas.value)[number]['id']) {
    if (state.draft) return
    state.draft = t(`agent.controls.${id}Prompt`)
    composer.value?.focus()
}
const hasServices = computed(() => !!service.value && !!props.chat.key.value)
const showSetup = computed(() => {
    if (!props.editId && props.dirty) return false
    return !hasServices.value || props.dirty || (!props.ready && !props.checking)
})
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
const composerStatus = computed(() => {
    if (receiving.value) return state.stopping ? t('agent.chat.stopping') : ''
    return service.value && !state.loadError && last.value?.error ? t('agent.chat.nextFresh') : ''
})

let restoring = false
function follow() {
    const el = log.value
    if (!el || restoring || !props.visible || state.loading || !state.follow) return
    // 滚轮已改变位置时，上一批 Markdown 可能先于浏览器的 scroll 事件完成。
    if (el.scrollTop < state.scrollTop) rememberScroll()
    if (!state.follow) return
    el.scrollTop = el.scrollHeight
    state.scrollTop = el.scrollTop
}

function rememberScroll() {
    const el = log.value
    if (!el || !props.visible || state.loading || !state.turns.length || !el.clientHeight) return
    state.scrollTop = el.scrollTop
    state.follow = el.scrollHeight - el.clientHeight - el.scrollTop < 24
}

async function restore() {
    // Wait for v-show and the Markdown children to finish laying out the log.
    restoring = true
    await nextTick()
    restoring = false
    if (!props.visible || !log.value || state.loading) return
    log.value.scrollTop = state.follow ? log.value.scrollHeight : state.scrollTop
    state.scrollTop = log.value.scrollTop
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
// 首段和后续增量由 Markdown 排版后通知。非流式回执与工具卡等子组件挂载后再跟随。
watch([last, () => state.active, () => wb?.cards.get(state.active)?.length], () => nextTick(follow), { flush: 'post' })
watch([() => props.visible, () => state.current, () => state.loading], restore)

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
    void props.chat.send(props.editId, props.memory?.take(), props.extension?.())
}

function elapsed(ms: number) {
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
        ...(props.memory && turn.answer ? [{ id: 'remember', label: t('agent.memory.remember') }] : []),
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
    if (action === 'remember') props.memory?.show(turn.answer)
    else if (action === 'copy') void copy(id, turn.answer)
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
        class="agent-chat agent-column"
        :class="{ welcome }"
        :aria-label="t(chat.assistant ? 'agent.nav.assistantSessions' : 'agent.chat.messages')"
    >
        <div v-if="showSetup" class="setup">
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
        <p v-if="state.loading" class="history-loading" role="status">{{ t('agent.chat.loading') }}</p>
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
            class="messages agent-transcript"
            role="log"
            :aria-label="t('agent.chat.messages')"
            aria-live="off"
            tabindex="0"
            @scroll="rememberScroll"
        >
            <article v-for="turn in state.turns" class="turn" :key="turn.id">
                <p class="question agent-question" dir="auto">{{ turn.question }}</p>
                <WorkbenchReview v-for="card in wb?.cards.get(turn.id)" :key="card.items[0].operation" :card="card" />
                <ReplyProgress
                    v-if="
                        turn.id === state.active &&
                        !state.stopping &&
                        !turn.answer.trim() &&
                        !wb?.cards.get(turn.id)?.some((c) => c.decide || c.retry)
                    "
                />
                <template v-else-if="turn.answer">
                    <div
                        class="reply"
                        :tabindex="turn.id === state.active ? undefined : 0"
                        :aria-haspopup="turn.id === state.active ? undefined : 'menu'"
                        :aria-keyshortcuts="turn.id === state.active ? undefined : 'Shift+F10'"
                        :aria-label="turn.id === state.active ? undefined : t('agent.chat.actions')"
                        @contextmenu="actions($event, turn)"
                        @keydown="actions($event, turn)"
                    >
                        <MarkdownDocument
                            class="answer chat-answer"
                            dir="auto"
                            :source="turn.answer"
                            :streaming="turn.id === state.active && !state.stopping"
                            handle-links
                            @rendered="turn === last && follow()"
                            @open-link="openLink"
                        />
                    </div>
                </template>
                <div
                    v-if="turn.id !== state.active && (turn.elapsedMs !== undefined || turn.route?.usage)"
                    class="receipt"
                    :title="turn.route ? turn.route.baseUrl + ' · ' + turn.route.model : undefined"
                >
                    <span v-if="turn.elapsedMs !== undefined">{{
                        t('agent.chat.elapsed', { value: elapsed(turn.elapsedMs) })
                    }}</span>
                    <span
                        v-if="turn.route?.usage"
                        :title="
                            t('agent.chat.details', {
                                cached: turn.route.usage.cachedInputTokens,
                                reasoning: turn.route.usage.reasoningOutputTokens,
                            })
                        "
                    >
                        {{ t('agent.chat.inputTokens', { value: turn.route.usage.inputTokens.toLocaleString() }) }}
                        ·
                        {{ t('agent.chat.outputTokens', { value: turn.route.usage.outputTokens.toLocaleString() }) }}
                        Token
                    </span>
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
            <div v-if="welcome" class="greeting">
                <img v-if="brand" :src="brand" alt="" draggable="false" width="42" height="42" />
                <h2 class="agent-greeting">
                    {{ t(chat.assistant ? 'agent.assistant.greeting' : 'agent.controls.greeting') }}
                </h2>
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
                        class="attach agent-attach"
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
                    <div v-if="wb?.available()" class="tool-mode-field">
                        <Button
                            size="sm"
                            variant="ghost"
                            class="tool-mode"
                            :class="{ automatic: toolMode === 'auto' }"
                            :aria-label="t('agent.tool.permission') + ' · ' + toolModeLabel"
                            :title="t('agent.tool.hint')"
                            aria-haspopup="menu"
                            :aria-expanded="toolModeMenu?.opened ?? false"
                            :disabled="receiving || selected?.archived"
                            @click="openToolModeMenu"
                        >
                            <ZhijianIcons.ShieldCheckIcon class="zj-icon" aria-hidden="true" />
                            {{ toolModeLabel }}
                            <ZhijianIcons.ChevronDownIcon class="zj-icon" aria-hidden="true" />
                        </Button>
                        <SessionContextMenu ref="toolModeMenu" @choose="chooseToolMode" />
                    </div>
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
            <div v-if="welcome" class="ideas agent-ideas">
                <template v-if="ready && service && !dirty && !state.loading && !state.draft && !state.files.length">
                    <Button v-for="idea in ideas" :key="idea.id" variant="outline" size="sm" @click="suggest(idea.id)">
                        <component :is="idea.icon" class="zj-icon" aria-hidden="true" />{{
                            t(`agent.controls.${idea.id}`)
                        }}
                    </Button>
                </template>
            </div>
            <p v-if="composerStatus" class="composer-status" role="status">{{ composerStatus }}</p>
            <InlineNotice v-if="state.stopFailed" tone="warning" role="alert">{{
                t('agent.chat.stopFailed')
            }}</InlineNotice>
        </div>
    </section>
</template>

<style scoped>
.tool-mode-field {
    flex: none;
    min-inline-size: 0;
}
.tool-mode {
    flex: none;
    gap: 5px;
    border-radius: 99px;
    padding-inline: 7px;
    font-size: var(--zj-text-caption);
}
.tool-mode.automatic {
    color: var(--zj-status-warning-ink);
}
.tool-mode .zj-icon {
    inline-size: 14px;
    block-size: 14px;
}
.agent-chat {
    overflow-wrap: anywhere;
}
.welcome {
    overflow-y: auto;
}
.agent-chat:not(.welcome) .history-loading {
    flex: 1;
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
@media (max-height: 680px) {
    .greeting {
        gap: 6px;
        margin-block-end: 12px;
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
    gap: var(--zj-space-xs) var(--zj-space-sm);
    color: var(--zj-heading-muted);
    font-size: var(--zj-text-caption);
    user-select: text;
    font-variant-numeric: tabular-nums;
}
.receipt span + span::before {
    content: '·';
    margin-inline-end: var(--zj-space-sm);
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
    margin-block-start: 14px;
    padding-block: 12px 4px;
    overflow-anchor: none;
}
.turn {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
}
.turn + .turn {
    margin-block-start: 32px;
}
.answer {
    --md-padding: 0;
    --md-measure: 100%;
    user-select: text;
}
.question {
    justify-self: end;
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
