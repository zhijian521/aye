<script setup lang="ts">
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
import type { ProjectEngines } from './project-engines'
import { Button, StatusBadge, SurfacePanel, ZhijianIcons } from '../../ui'

import ProjectReview from './ProjectReview.vue'
import ProjectComposer from './ProjectComposer.vue'
import { projectDirectoryLabel, type ProjectDirectory } from './project-directory'
import type { ProjectWorkState } from './project-work'

const props = defineProps<{
    engines: ProjectEngines
    openExternal?: (url: string) => Promise<void>
    api: AgentProjects
    account: AgentAccount | null
    session: number
    project?: AgentProject
    work: ProjectWorkState
    service?: Service
    directory: ProjectDirectory
    visible: boolean
}>()
const emit = defineEmits<{ focusProjectPicker: [] }>()
const { thread, sessions, selectedId, sidebarSelection, submitting, error, update } = props.work
const composer = useTemplateRef('composer')
const transcript = useTemplateRef('transcript')
const current = computed(() => thread.value.at(-1))
const linkFailed = ref(false)
watch(selectedId, () => {
    linkFailed.value = false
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
const history = computed(() => sessions.value.filter((item) => item.projectId === props.project?.id))
const projectName = computed(() => props.project && projectDirectoryLabel(props.project.path).split(/[\\/]/).at(-1))

const snapshot = props.directory.snapshot
const templates = ['develop', 'overview', 'audit'] as const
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
    if (restore) void nextTick(() => anchor?.focus({ preventScroll: true }))
}
async function inspect(event: MouseEvent, id = selectedId.value, initial: typeof tab.value = 'changes') {
    if (!id) return
    anchor = event.currentTarget as HTMLElement
    const version = ++revision
    const item = await props.work.detail(id)
    if (!item || version !== revision) return
    tab.value = initial
    review.value = item
}
defineExpose({ inspect })
watch([selectedId, () => props.visible, () => props.session], () => closeReview(false))
watch(
    () => thread.value.find((item) => item.id === review.value?.id),
    (item) => {
        if (item && review.value && item.status !== review.value.status) closeReview()
    },
)

function heading() {
    return transcript.value?.querySelector<HTMLElement>('.work-receipt:last-of-type .work-title')
}

async function decide(decision: WorkDecision, event?: MouseEvent) {
    if (event && event.detail > 1) return
    const work = current.value
    if (!work || submitting.value) return
    const session = props.session
    await update(() => props.api.decideWork(props.account, work.id, work.approval, decision))
    await nextTick()
    if (props.visible && session === props.session && selectedId.value === work.id)
        heading()?.focus({ preventScroll: true })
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
        if (count && props.visible && current.value?.projectId === props.project?.id && !props.directory.busy.value)
            void props.directory.refresh()
    },
)
watch(
    [() => current.value?.id, () => current.value?.status],
    async ([id, status]) => {
        if (!props.visible) return
        await nextTick()
        if (!props.visible || id !== current.value?.id) return
        if (status === 'awaitingEdit' || status === 'awaitingCheck') {
            transcript.value
                ?.querySelector<HTMLElement>('.work-actions button:last-child')
                ?.scrollIntoView({ block: 'nearest' })
        } else if (status === 'completed' && current.value?.engine === 'opencode') {
            return
        } else heading()?.scrollIntoView({ block: 'start' })
    },
    { flush: 'post' },
)
watch(
    () => current.value?.steps[0],
    async () => {
        const log = transcript.value
        if (!props.visible || !log || current.value?.engine !== 'opencode' || current.value.status !== 'planning')
            return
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
        <div class="project-work" :class="{ hub: !selectedId }" :inert="compact && !!review">
            <div ref="transcript" class="work-transcript">
                <h2 v-if="project && !selectedId" class="project-name">
                    <ZhijianIcons.FolderOpenIcon class="zj-icon" aria-hidden="true" /><span>{{ projectName }}</span>
                </h2>
                <div v-if="project && !selectedId" class="project-intro">
                    <p v-if="snapshot?.state === 'changes'">
                        {{
                            [
                                snapshot.branch,
                                t('agent.review.local'),
                                t('agent.review.modified', { count: snapshot.changes.length }) +
                                    (snapshot.truncated ? '+' : ''),
                            ]
                                .filter(Boolean)
                                .join(' · ')
                        }}
                    </p>
                    <div class="quick">
                        <Button
                            v-for="action in templates"
                            :key="action"
                            size="sm"
                            variant="outline"
                            @click="composer?.fresh(t(`agent.review.${action}Draft`), action)"
                        >
                            <ZhijianIcons.PencilIcon v-if="action === 'develop'" class="zj-icon" aria-hidden="true" />
                            <ZhijianIcons.CodeIcon v-else-if="action === 'audit'" class="zj-icon" aria-hidden="true" />
                            <ZhijianIcons.SearchIcon
                                v-else-if="action === 'overview'"
                                class="zj-icon"
                                aria-hidden="true"
                            />
                            {{ t(`agent.review.${action}`) }}
                        </Button>
                    </div>
                </div>
                <slot />
                <div v-if="project && !selectedId && history.length" class="history">
                    <h3>{{ t('agent.work.history') }}</h3>
                    <Button
                        v-for="item in history"
                        :key="item.id"
                        variant="ghost"
                        @click="work.selectFromSidebar(item.id)"
                    >
                        <ZhijianIcons.AgentIcon class="zj-icon" aria-hidden="true" />
                        <span>{{ item.objective }}</span>
                        <small>{{ t(`agent.work.status.${item.status}`) }}</small>
                        <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                    </Button>
                </div>
                <section
                    v-for="selected in thread"
                    :key="selected.id"
                    class="work-receipt"
                    :aria-label="selected.objective"
                >
                    <div class="work-title" tabindex="-1">
                        <h2>{{ selected.objective }}</h2>
                    </div>
                    <p v-if="selected.status === 'interrupted' && selected.edits.length" role="status">
                        {{ t('agent.review.interrupted') }}
                    </p>
                    <p v-if="selected.failure" role="alert">{{ t(`agent.work.error.${selected.failure}`) }}</p>
                    <div v-if="selected.activity?.length" class="source">
                        <Button size="sm" variant="ghost" @click="inspect($event, selected.id, 'activity')">
                            {{ t('agent.scope.operations', { count: selected.activity.length }) }}
                        </Button>
                        <p>
                            {{
                                selected.activity
                                    .filter((item) => item.tool === 'read')
                                    .flatMap((item) => item.references)
                                    .join(' · ')
                            }}
                        </p>
                    </div>
                    <MarkdownDocument
                        v-if="selected.engine === 'opencode' && selected.steps.length"
                        class="project-answer"
                        :source="selected.steps.join('\n\n')"
                        dir="auto"
                        handle-links
                        @open-link="openLink"
                    />
                    <ol v-else-if="selected.steps.length" class="work-steps">
                        <li v-for="(step, index) in selected.steps" :key="index">{{ step }}</li>
                    </ol>
                    <SurfacePanel
                        v-if="selected.edits.length || selected.checkResult || selected.status !== 'completed'"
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
                        <p v-if="selected.status === 'awaitingEdit'" role="status">{{ t('agent.work.editNotice') }}</p>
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
                                        selected.status === 'awaitingEdit'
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
                                v-if="!activeWork(selected.status) && selected.edits.length"
                                size="sm"
                                :disabled="submitting"
                                @click="decide('reconcile')"
                                >{{ t('agent.work.reconcile') }}</Button
                            >
                        </div>
                    </SurfacePanel>
                    <div class="source">
                        <Button size="sm" variant="ghost" @click="inspect($event, selected.id, 'activity')">{{
                            t('agent.review.activity')
                        }}</Button>
                        <p>{{ projectDirectoryLabel(selected.directory) }}</p>
                    </div>
                </section>
            </div>
            <p v-if="error" role="alert">{{ t(`agent.work.error.${error}`) }}</p>
            <p v-if="linkFailed" role="alert">{{ t('agent.library.linkFailed') }}</p>
            <ProjectComposer
                :engines="engines"
                :default-engine="directory.catalog.value.engine ?? 'opencode'"
                :saving-engine="directory.savingEngine.value || directory.busy.value === 'list'"
                v-if="project && (!current || current.projectId === project.id)"
                ref="composer"
                :key="session"
                :api="api"
                :account="account"
                :session="session"
                :visible="visible"
                :project="project"
                :work="work"
                :service="service"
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
    gap: var(--zj-space-lg);
    position: relative;
}
.compact .project-work[inert] {
    visibility: hidden;
}
.compact .review {
    position: absolute;
    inset: 0;
    border: 0;
    padding: 0;
}
.quick,
.source {
    display: flex;
    flex-wrap: wrap;
    gap: var(--zj-space-sm);
    align-items: center;
}
.quick {
    padding-block: var(--zj-space-lg);
}
.source,
.source .zj-button {
    color: var(--zj-muted);
}
.project-work {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--zj-space-md);
    min-block-size: 0;
    min-inline-size: 0;
    inline-size: min(100%, 48rem);
    margin-inline: auto;
}
.work-transcript {
    flex: 1;
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-inline-end: 6px;
    scrollbar-gutter: stable;
}
.hub {
    padding: clamp(4px, 3dvh, 36px) 4px 4px;
    gap: var(--zj-space-xl);
}
.hub .work-transcript {
    padding-inline-start: 4px;
}
.project-name,
.work-meta,
.work-meta span,
.history .zj-button {
    display: flex;
    align-items: center;
    gap: 10px;
}
.project-name {
    margin: 0 0 10px;
    font-size: clamp(22px, 3vw, 30px);
    font-weight: 400;
}
.zj-icon {
    flex: none;
}
.project-name .zj-icon {
    inline-size: 1em;
    block-size: 1em;
}
.project-name span,
.history span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.history {
    margin-block-start: 12px;
}
.history h3 {
    font-size: var(--zj-text-control);
    font-weight: 400;
    color: var(--zj-muted);
}
.history .zj-button {
    inline-size: 100%;
    min-block-size: 50px;
    border-block-start: 1px solid var(--zj-border);
    border-radius: 0;
}
.history small {
    flex: none;
    margin-inline-start: auto;
    color: var(--zj-muted);
}
.work-transcript :deep(.project-details > summary) {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.work-receipt,
.changes {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-md);
    min-inline-size: 0;
}
.work-receipt {
    padding-block: 6px 20px;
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
}
.work-steps {
    margin: 0;
    padding-inline-start: 1.4em;
    overflow-wrap: anywhere;
    line-height: 1.7;
}
.work-steps:has(> :only-child) {
    list-style: none;
    padding: 0;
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
.work-title h2 {
    max-inline-size: 85%;
    margin: 4px 0 6px;
    padding: 12px 18px;
    border-radius: calc(var(--zj-radius) + 10px);
    background: var(--zj-control-track);
    font-size: var(--zj-text-body);
    font-weight: 400;
    white-space: pre-wrap;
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
