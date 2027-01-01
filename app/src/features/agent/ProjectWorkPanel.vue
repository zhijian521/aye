<script setup lang="ts">
import type { MemoryAccess } from './memory'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import {
    activeWork,
    type AgentProject,
    type AgentProjects,
    type ProjectWork,
    type WorkDecision,
} from '../../contracts/agent-projects'
import type { AgentAccount, Service } from '../../contracts/agent-provider'
import { t } from '../../localization'
import MarkdownDocument from '../../shared/markdown/MarkdownDocument.vue'
import type { Workspace } from '../../shared/workspace'
import type { ProjectEngineState } from './project-engines'
import { Button, StatusBadge, SurfacePanel, ZhijianIcons } from '../../ui'

import ProjectReading from './ProjectReading.vue'
import ProjectNative from './ProjectNative.vue'
import ProjectReview from './ProjectReview.vue'
import ProjectComposer from './ProjectComposer.vue'
import ProjectTeamProgress from './ProjectTeamProgress.vue'
import ReplyProgress from './ReplyProgress.vue'
import { projectDirectoryLabel, type ProjectDirectory } from './project-directory'
import type { ProjectWorkState } from './project-work'

const props = defineProps<{
    extension?: () => import('../../contracts/agent-extensions').ExtensionGrant | undefined
    memory?: MemoryAccess
    workspace?: Workspace
    engineState: ProjectEngineState
    openExternal?: (url: string) => Promise<void>
    api: AgentProjects
    account: AgentAccount | null
    session: number
    project?: AgentProject
    transferDraft?: (text: string) => boolean
    work: ProjectWorkState
    service?: Service
    directory: ProjectDirectory
    visible: boolean
}>()
const emit = defineEmits<{ focusProjectPicker: [] }>()
function responseText(item: ProjectWork) {
    return item.permission === 'native'
        ? item.nativeItems?.filter((e) => e.kind === 'agentMessage').at(-1)?.output
        : item.steps.join('\n')
}
const transferFailed = ref(false)
function handoff(item: ProjectWork, kind: 'log' | 'tasks') {
    const content = responseText(item)
    if (content) transferFailed.value = !props.transferDraft?.(t(`agent.tool.${kind}Prompt`) + '\n\n' + content)
}
const { thread, sessions, selectedId, sidebarSelection, submitting, error, update } = props.work
const composer = useTemplateRef('composer')
const transcript = useTemplateRef('transcript')
const current = computed(() => thread.value.at(-1))
const linkFailed = ref(false)
const reconciledTeam = ref('')
const recoveryDraftFull = ref(false)
watch([selectedId, () => props.session], () => {
    reconciledTeam.value = ''
    recoveryDraftFull.value = false
})
watch(selectedId, (id) => {
    transferFailed.value = false
    linkFailed.value = false
    if (!id && props.visible && !props.directory.busy.value) void props.directory.refresh()
})
async function openLink(url: string) {
    const id = selectedId.value
    linkFailed.value = false
    try {
        if (props.openExternal) await props.openExternal(url)
        else linkFailed.value = true
    } catch {
        if (id === selectedId.value) linkFailed.value = true
    }
}
const awaiting = computed(() => !!current.value?.approval)
const projectName = computed(() => props.project && projectDirectoryLabel(props.project.path).split(/[\\/]/).at(-1))

const summary = computed(() => {
    const snapshot = props.directory.snapshot.value
    if (snapshot?.state !== 'changes') return ''
    const count = snapshot.changes.length
    const modified = count ? t('agent.review.modified', { count }) + (snapshot.truncated ? '+' : '') : ''
    return [snapshot.branch, modified].filter(Boolean).join(' · ')
})
const area = useTemplateRef('area')
const compact = ref(false)
const observer = new ResizeObserver(([entry]) => {
    compact.value = entry.contentRect.width < 780
})
onMounted(() => {
    if (area.value) observer.observe(area.value)
})
onUnmounted(() => observer.disconnect())
const review = ref<ProjectWork>()
const tab = ref<'changes' | 'activity'>('changes')
let anchor: HTMLElement | null = null
let revision = 0

function closeReview(restore = true) {
    ++revision
    review.value = undefined
    const target = anchor
    anchor = null
    if (restore) void nextTick(() => target?.focus({ preventScroll: true }))
}
function matchesReview(item: ProjectWork) {
    const latest = thread.value.find((entry) => entry.id === item.id)
    return (
        latest &&
        latest.projectId === item.projectId &&
        latest.directory === item.directory &&
        latest.approval === item.approval &&
        (item.permission === 'native' || latest.status === item.status)
    )
}
async function inspect(event: MouseEvent, id = selectedId.value, initial: typeof tab.value = 'changes') {
    if (!id) return
    anchor = event.currentTarget as HTMLElement
    const version = ++revision
    const item = await props.work.detail(id)
    if (!item || version !== revision || !matchesReview(item)) return
    tab.value = initial
    review.value = item
}
defineExpose({
    inspect,
    objective: computed(() => composer.value?.objective),
    teamMode: computed(() => !!current.value?.team || !!composer.value?.teamMode),
})
const validating = ref(false)
const sandboxMessage = ref('')
watch(selectedId, () => {
    sandboxMessage.value = ''
})
async function sandbox(id: string) {
    if (!props.api.sandbox || validating.value) return
    const session = props.session
    validating.value = true
    sandboxMessage.value = ''
    try {
        await props.api.sandbox(props.account, id)
        if (session === props.session && selectedId.value === id) sandboxMessage.value = t('agent.sandbox.closed')
    } catch (reason) {
        if (session === props.session && selectedId.value === id)
            sandboxMessage.value = t(
                reason === 'noCandidates'
                    ? 'agent.sandbox.empty'
                    : reason === 'fileUnavailable'
                      ? 'agent.sandbox.node'
                      : reason === 'engine'
                        ? 'agent.sandbox.missing'
                        : 'agent.sandbox.failed',
            )
    } finally {
        validating.value = false
    }
}
watch([selectedId, () => props.visible, () => props.session], () => closeReview(false))
watch(
    () => thread.value.find((item) => item.id === review.value?.id),
    (item) => {
        if (!review.value) return
        if (!item || !matchesReview(review.value)) closeReview()
        else if (item.permission === 'native' || item.status === 'planning') review.value = item
    },
)

function heading() {
    return transcript.value?.querySelector<HTMLElement>('.work-receipt:last-of-type .work-title')
}

async function decide(decision: WorkDecision, event?: MouseEvent) {
    if (event && event.detail > 1) return
    const work = current.value
    if (!work || submitting.value) return
    if (decision === 'reconcile' && work.team && work.status === 'interrupted') {
        reconciledTeam.value = ''
        recoveryDraftFull.value = false
    }
    const session = props.session
    const updated = await update(() => props.api.decideWork(props.account, work.id, work.approval, decision))
    await nextTick()
    if (props.visible && session === props.session && selectedId.value === work.id) {
        if (decision === 'reconcile' && updated?.team && updated.status === 'interrupted') {
            reconciledTeam.value = work.id
            if (props.project?.id === work.projectId && !props.directory.choosingDisabled.value)
                void props.directory.refresh()
        }
        heading()?.focus({ preventScroll: true })
    }
}

function prepareTeamRecovery(item: ProjectWork) {
    if (reconciledTeam.value !== item.id || selectedId.value !== item.id || props.project?.id !== item.projectId) return
    const prompt = t('agent.teams.recoverDraft', { objective: item.objective })
    const text = prompt.length <= 2000 ? prompt : item.objective
    if (!props.work.canAppendDraft.value?.(item.projectId, text)) {
        recoveryDraftFull.value = true
        return
    }
    props.work.selectFromSidebar('', text)
}

watch(
    () => props.project?.id,
    (id, old) => {
        const task = current.value ?? sessions.value.find((item) => item.id === selectedId.value)
        if (
            old &&
            task &&
            props.directory.catalog.value.projects.some((project) => project.id === task.projectId) &&
            task.projectId !== id
        )
            props.work.select('')
    },
)
watch(
    () => current.value?.edits.filter((edit) => edit.state === 'applied').length,
    (count) => {
        if (
            count &&
            props.visible &&
            current.value?.projectId === props.project?.id &&
            !props.directory.choosingDisabled.value
        )
            void props.directory.refresh()
    },
)
watch(
    [() => current.value?.id, () => current.value?.status],
    async ([id, status], [previousId]) => {
        if (!props.visible) return
        await nextTick()
        if (!props.visible || id !== current.value?.id) return
        if (status === 'awaitingEdit' || status === 'awaitingCheck') {
            transcript.value
                ?.querySelector<HTMLElement>('.work-actions button:last-child')
                ?.scrollIntoView({ block: 'nearest' })
        } else if (
            status === 'completed' ||
            status === 'planReady' ||
            (status && !activeWork(status) && current.value?.permission === 'native')
        ) {
            if (id !== previousId) heading()?.scrollIntoView({ block: 'start' })
            if (
                current.value?.permission === 'native' &&
                current.value.projectId === props.project?.id &&
                !props.directory.choosingDisabled.value
            )
                void props.directory.refresh()
            return
        } else heading()?.scrollIntoView({ block: 'start' })
    },
    { flush: 'post' },
)
watch(
    () => current.value?.nativeItems?.at(-1) ?? current.value?.steps[0],
    async () => {
        const log = transcript.value
        if (!props.visible || !log || current.value?.status !== 'planning') return
        if (log.scrollHeight - log.scrollTop - log.clientHeight > 80) return
        const id = selectedId.value
        await nextTick()
        if (props.visible && selectedId.value === id) log.scrollTop = log.scrollHeight
    },
)
watch(
    sidebarSelection,
    async (selection) => {
        if (!selection) return
        await nextTick()
        if (!props.visible || selection !== sidebarSelection.value) return
        if (selection.id) heading()?.scrollIntoView({ block: 'nearest' })
        else if (composer.value) {
            if (selection.draft === undefined) composer.value.fresh()
            else composer.value.append(selection.draft)
            delete selection.draft
        } else emit('focusProjectPicker')
    },
    { immediate: true, flush: 'post' },
)
</script>

<template>
    <div ref="area" class="project-area" :class="{ compact }">
        <div class="project-work agent-column" :class="{ hub: !selectedId }" :inert="compact && !!review">
            <div ref="transcript" class="work-transcript" :class="{ 'agent-transcript': selectedId }">
                <div v-if="project && !selectedId" class="project-intro">
                    <h2 class="project-name agent-greeting">
                        <ZhijianIcons.FolderOpenIcon class="zj-icon" aria-hidden="true" />
                        <span :title="projectName">{{ projectName }}</span>
                    </h2>
                    <p v-if="summary">{{ summary }}</p>
                </div>
                <slot />
                <section
                    v-for="selected in thread"
                    :key="selected.id"
                    class="work-receipt"
                    :aria-label="selected.objective"
                >
                    <div class="work-title" tabindex="-1">
                        <h2 class="agent-question" dir="auto">{{ selected.objective }}</h2>
                    </div>
                    <p v-if="selected.status === 'interrupted' && selected.edits.length" role="status">
                        {{ t('agent.review.interrupted') }}
                    </p>
                    <p v-if="selected.failure" role="alert">{{ t(`agent.work.error.${selected.failure}`) }}</p>
                    <ProjectTeamProgress
                        v-if="selected.team"
                        :team="selected.team"
                        :plan="selected.teamPlan"
                        :status="selected.status"
                        :can-cancel="selected.id === selectedId && ['queued', 'planning'].includes(selected.status)"
                        :cancelling="submitting"
                        @cancel="decide('cancel')"
                    />
                    <div v-if="selected.team && selected.id === selectedId && selected.status === 'interrupted'">
                        <div class="work-actions">
                            <Button size="sm" :disabled="submitting" @click="decide('reconcile')">
                                {{ t('agent.work.reconcile') }}
                            </Button>
                            <Button
                                v-if="reconciledTeam === selected.id"
                                size="sm"
                                :disabled="submitting"
                                @click="prepareTeamRecovery(selected)"
                            >
                                {{ t('agent.native.resume') }}
                            </Button>
                        </div>
                        <p v-if="recoveryDraftFull" role="status">{{ t('agent.teams.recoverDraftFull') }}</p>
                    </div>
                    <ProjectNative v-if="selected.permission === 'native'" :item="selected" @open-link="openLink" />
                    <ProjectReading
                        v-else
                        :item="selected"
                        :current="!selected.team && selected.id === current?.id && project?.id === selected.projectId"
                        @retry="composer?.retryReading()"
                        @pick="composer?.pick()"
                        @directory="emit('focusProjectPicker')"
                    />
                    <ReplyProgress
                        v-if="
                            selected.permission !== 'native' &&
                            selected.status === 'planning' &&
                            !selected.steps.some((step) => step.trim())
                        "
                    />
                    <MarkdownDocument
                        v-else-if="selected.permission !== 'native' && selected.steps.length"
                        class="project-answer"
                        :streaming="selected.status === 'planning' && !selected.teamPlan"
                        :source="selected.steps.join('\n\n')"
                        dir="auto"
                        handle-links
                        @open-link="openLink"
                    />
                    <div
                        v-if="transferDraft && selected.status === 'completed' && responseText(selected)"
                        class="work-meta"
                    >
                        <Button variant="ghost" size="sm" @click="handoff(selected, 'tasks')">{{
                            t('agent.tool.tasks')
                        }}</Button>
                        <Button variant="ghost" size="sm" @click="handoff(selected, 'log')">{{
                            t('agent.tool.log')
                        }}</Button>
                        <Button
                            v-if="
                                memory &&
                                !selected.team &&
                                selected.id === selectedId &&
                                project?.id === selected.projectId
                            "
                            variant="ghost"
                            size="sm"
                            @click="memory.show(responseText(selected))"
                            >{{ t('agent.memory.remember') }}</Button
                        >
                        <span v-if="transferFailed" role="alert">{{ t('agent.tool.transferFailed') }}</span>
                    </div>
                    <div
                        v-if="
                            api.sandbox &&
                            selected.id === selectedId &&
                            selected.access === 'develop' &&
                            selected.permission === 'full' &&
                            selected.status === 'completed'
                        "
                        class="work-meta"
                    >
                        <Button
                            size="sm"
                            variant="ghost"
                            :disabled="validating"
                            :title="t('agent.sandbox.description')"
                            @click="sandbox(selected.id)"
                            >{{ t(validating ? 'agent.sandbox.wait' : 'agent.sandbox.launch') }}</Button
                        >
                        <span v-if="sandboxMessage" role="status">{{ sandboxMessage }}</span>
                    </div>
                    <SurfacePanel
                        v-if="
                            selected.edits.length ||
                            selected.approval ||
                            selected.checkResult ||
                            (!selected.team && !['completed', 'planning'].includes(selected.status))
                        "
                        class="changes"
                        variant="raised"
                    >
                        <div class="work-meta">
                            <span v-if="selected.edits.length">
                                <ZhijianIcons.CodeIcon class="zj-icon" aria-hidden="true" />{{
                                    t('agent.controls.changes', { count: selected.edits.length })
                                }}
                                <Button variant="ghost" size="sm" @click="inspect($event, selected.id)">{{
                                    t('agent.review.diff')
                                }}</Button>
                            </span>
                            <StatusBadge
                                v-if="!selected.team"
                                :tone="
                                    activeWork(selected.status)
                                        ? 'pending'
                                        : selected.status === 'failed'
                                          ? 'warning'
                                          : 'neutral'
                                "
                            >
                                {{ t(`agent.work.status.${selected.status}`) }}
                            </StatusBadge>
                        </div>
                        <p v-if="selected.edits.some((edit) => edit.state === 'applied')">
                            {{
                                t('agent.review.written', {
                                    count: selected.edits.filter((edit) => edit.state === 'applied').length,
                                })
                            }}
                        </p>
                        <p v-if="selected.status === 'awaitingEdit'" class="paths">
                            {{ selected.edits.map((edit) => edit.path).join(' · ') }}
                        </p>
                        <p v-if="selected.status === 'awaitingEdit' && !selected.teamPlan?.integrating" role="status">
                            {{ t('agent.work.editNotice') }}
                        </p>
                        <template
                            v-if="
                                selected.check.type === 'written'
                                    ? selected.status === 'awaitingCheck'
                                    : selected.check.type !== 'none' && selected.status !== 'planning'
                            "
                        >
                            <p>
                                {{ t(`agent.work.check.${selected.check.type}`)
                                }}<template v-if="'path' in selected.check"> · {{ selected.check.path }}</template>
                            </p>
                            <p v-if="selected.check.type === 'wasm'">
                                {{ t('agent.work.checkModule') }} · {{ selected.check.module }}
                            </p>
                            <pre v-if="selected.check.type === 'contains'">{{ selected.check.expected }}</pre>
                        </template>
                        <p v-if="selected.check.type === 'written' && selected.checkResult" role="status">
                            {{
                                selected.checkResult.output === 'passed'
                                    ? t('agent.work.writtenOk')
                                    : t(`agent.work.output.${selected.checkResult.output}`)
                            }}
                        </p>
                        <p v-else-if="selected.checkResult" role="status">
                            {{ t(`agent.work.output.${selected.checkResult.output}`) }} ·
                            {{ t('agent.work.exitCode', { code: selected.checkResult.exitCode }) }}
                        </p>
                        <p
                            v-if="
                                !selected.team &&
                                !activeWork(selected.status) &&
                                ((selected.check.type !== 'wasm' && selected.edits.length) ||
                                    (selected.check.type === 'wasm' && !selected.checkResult))
                            "
                        >
                            {{ t('agent.work.untested') }}
                        </p>
                        <pre v-if="selected.checkResult?.detail">{{ selected.checkResult.detail }}</pre>
                        <div
                            v-if="selected.id === selectedId"
                            :key="selected.approval ?? selected.status"
                            class="work-actions"
                        >
                            <Button
                                v-if="awaiting"
                                size="sm"
                                variant="primary"
                                :disabled="submitting"
                                @click="(event) => decide('allow', event)"
                            >
                                {{
                                    t(
                                        selected.teamPlan?.integrating
                                            ? 'agent.teams.allowIntegration'
                                            : selected.status === 'awaitingEdit'
                                              ? 'agent.work.allowEdit'
                                              : 'agent.work.allowCheck',
                                    )
                                }}
                            </Button>
                            <Button v-if="awaiting" size="sm" :disabled="submitting" @click="decide('deny')">{{
                                t('agent.work.deny')
                            }}</Button>
                            <Button
                                v-if="awaiting"
                                size="sm"
                                variant="ghost"
                                :disabled="submitting"
                                @click="decide('cancel')"
                                >{{ t('agent.work.cancel') }}</Button
                            >
                            <Button
                                v-if="selected.check.type === 'wasm' && selected.checkResult?.output === 'testFailed'"
                                size="sm"
                                @click="composer?.retry()"
                                >{{ t('agent.scope.retry') }}</Button
                            >
                            <Button
                                v-if="
                                    !activeWork(selected.status) &&
                                    selected.edits.length &&
                                    !(selected.team && selected.status === 'interrupted')
                                "
                                size="sm"
                                :disabled="submitting"
                                @click="decide('reconcile')"
                                >{{ t('agent.work.reconcile') }}</Button
                            >
                        </div>
                    </SurfacePanel>
                    <div class="source">
                        <Button
                            v-if="selected.nativeItems?.some((event) => event.kind === 'fileChange')"
                            size="sm"
                            variant="ghost"
                            @click="inspect($event, selected.id)"
                        >
                            <ZhijianIcons.CodeIcon class="zj-icon" aria-hidden="true" />
                            {{ t('agent.review.diff') }}
                        </Button>
                        <Button size="sm" variant="ghost" @click="inspect($event, selected.id, 'activity')">
                            <ZhijianIcons.HistoryIcon class="zj-icon" aria-hidden="true" />
                            {{
                                selected.activity?.length
                                    ? t('agent.scope.operations', { count: selected.activity.length })
                                    : t('agent.review.activity')
                            }}
                        </Button>
                    </div>
                </section>
            </div>
            <p v-if="error" role="alert">{{ t(`agent.work.error.${error}`) }}</p>
            <p v-if="linkFailed" role="alert">{{ t('agent.library.linkFailed') }}</p>
            <ProjectComposer
                :engine-state="engineState"
                v-if="project && (!current || current.projectId === project.id)"
                ref="composer"
                :key="session"
                :api="api"
                :account="account"
                :session="session"
                :visible="visible"
                :project="project"
                :work="work"
                :workspace="workspace"
                :service="service"
                :memory="memory"
                :extension="extension"
                @directory="emit('focusProjectPicker')"
                @stop="decide('cancel')"
            />
        </div>
        <ProjectReview v-if="review" :key="review.id + tab" :item="review" :initial="tab" @close="closeReview()" />
    </div>
</template>

<style scoped>
.project-area {
    display: flex;
    flex: 1;
    min-block-size: 0;
    position: relative;
}
.project-area .review {
    margin-inline-end: var(--workspace-page-padding);
}
.compact .project-work[inert] {
    visibility: hidden;
}
.compact .review {
    position: absolute;
    inset: 0;
    margin-inline-start: var(--workspace-page-padding);
    border: 0;
    padding: 0;
}
.source {
    display: flex;
    flex-wrap: wrap;
    gap: var(--zj-space-sm);
    align-items: center;
}
.source,
.source .zj-button {
    color: var(--zj-muted);
}
.project-work {
    gap: var(--zj-space-md);
}
.hub {
    overflow-y: auto;
    padding-block: var(--zj-space-md);
    gap: var(--zj-space-lg);
}
.hub .work-transcript {
    flex: none;
    margin-block-start: auto;
    text-align: center;
}
.hub .project-dock,
.hub .work-transcript:last-child {
    margin-block-end: auto;
}
.project-intro {
    display: grid;
    gap: var(--zj-space-sm);
}
.project-name,
.work-meta,
.work-meta span {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    min-inline-size: 0;
}
.project-name {
    justify-content: center;
}
.zj-icon {
    flex: none;
}
.project-name .zj-icon {
    inline-size: 1em;
    block-size: 1em;
}
.project-name span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.work-receipt,
.changes {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-md);
    min-inline-size: 0;
}
.work-receipt {
    padding-block: var(--zj-space-md) var(--zj-space-lg);
    user-select: text;
}
.changes {
    gap: var(--zj-space-sm);
    --zj-panel-padding: 12px;
    inline-size: min(100%, 42rem);
    font-size: var(--zj-text-control);
}
.work-meta .zj-button {
    color: var(--zj-ink);
    background: var(--zj-control-track);
}
.work-meta {
    justify-content: space-between;
    flex-wrap: wrap;
}
.project-work p {
    margin: 0;
    overflow-wrap: anywhere;
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.project-work p[role='alert'] {
    color: var(--zj-status-danger-ink);
}
.project-answer {
    position: relative;
    overflow-wrap: anywhere;
    min-inline-size: 0;
    --md-padding: 0;
    --md-measure: 100%;
}
.work-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--zj-space-sm);
    justify-content: end;
}
.work-actions:empty {
    display: none;
}
.work-title {
    display: flex;
    justify-content: end;
    overflow-wrap: anywhere;
}
pre {
    margin: var(--zj-space-xs) 0;
    max-block-size: 13rem;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: var(--zj-text-caption, 12px);
}
</style>
