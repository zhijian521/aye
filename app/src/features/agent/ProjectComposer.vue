<script setup lang="ts">
import type { MemoryAccess } from './memory'
import { computed, nextTick, onScopeDispose, reactive, ref, useTemplateRef, watch } from 'vue'

import {
    activeWork,
    type AgentProject,
    type AgentProjects,
    type ProjectAccess,
    type ProjectChoice,
    type ProjectCheck,
    type ProjectPermission,
    type WorkInput,
} from '../../contracts/agent-projects'
import type { AgentAccount, Service } from '../../contracts/agent-provider'
import type { ProjectTeamSelection } from '../../contracts/agent-teams'
import { t } from '../../localization'
import ChatComposer from '../../shared/chat/ChatComposer.vue'
import type { Workspace } from '../../shared/workspace'
import { Button, Dialog, IconButton, SearchField, ZhijianIcons } from '../../ui'
import ComposerChoices from './ComposerChoices.vue'
import ProjectTeamChoice from './ProjectTeamChoice.vue'
import { ContextMenu as SessionContextMenu } from '../../ui'
import { projectDirectoryLabel } from './project-directory'
import { namedFiles, useProjectFiles } from './project-files'
import type { ProjectWorkState } from './project-work'
import type { ProjectEngineState } from './project-engines'
import { modelChoice } from './provider-settings'

const props = defineProps<{
    extension?: () => import('../../contracts/agent-extensions').ExtensionGrant | undefined
    memory?: MemoryAccess
    workspace?: Workspace
    engineState: ProjectEngineState
    api: AgentProjects
    account: AgentAccount | null
    session: number
    project: AgentProject
    service?: Service
    work: ProjectWorkState
    visible: boolean
}>()
const emit = defineEmits<{ directory: []; stop: [] }>()
const { selectedId, thread, submitting, sessions } = props.work
const composer = useTemplateRef('composer')
const menu = useTemplateRef('menu')
const teamChoice = useTemplateRef('teamChoice')
const search = useTemplateRef('search')
const { files, results, query, open, pending, error, reload } = useProjectFiles(props)
const permissions = computed<ProjectPermission[]>(() =>
    access.value === 'develop' && !draft.value.module ? ['ask', 'agent', 'full', 'native'] : ['ask', 'agent', 'full'],
)
const previous = computed(() => thread.value.at(-1))
const busy = computed(() =>
    sessions.value.some((item) => item.projectId === props.project.id && activeWork(item.status)),
)
const inProgress = computed(() => !!previous.value && activeWork(previous.value.status))
const available = computed(() =>
    props.service?.keys.some((key) => key.enabled && key.id === props.service?.credentialId),
)
const key = computed(() => [props.project.id, selectedId.value, props.service?.id, props.service?.version].join(':'))
function initial(text = '') {
    return reactive({
        objective: text,
        paths: [] as string[],
        excluded: [] as string[],
        permission: undefined as ProjectPermission | undefined,
        access: 'develop' as ProjectAccess,
        module: '',
        testPath: '',
        choice: undefined as ProjectChoice | undefined,
        team: undefined as (ProjectTeamSelection & { name: string }) | undefined,
    })
}
const drafts = new Map<string, ReturnType<typeof initial>>()
const draft = ref(initial())
const sending = ref<ReturnType<typeof initial>>()
const teamMode = computed(() => !!draft.value.team)
const permission = computed<ProjectPermission>(() => {
    const prior = previous.value
    if (inProgress.value) return prior?.permission ?? 'ask'
    if (access.value === 'read') return 'ask'
    const chosen = draft.value.permission
    if (chosen && permissions.value.includes(chosen)) return chosen
    if (selectedId.value) {
        if (
            !prior ||
            prior.id !== selectedId.value ||
            !prior.choice ||
            prior.choice.providerId !== props.service?.id ||
            prior.choice.version !== props.service.version
        )
            return 'ask'
        return prior.permission && permissions.value.includes(prior.permission) ? prior.permission : 'ask'
    }
    return permissions.value.includes('native') ? 'native' : 'ask'
})
const choice = computed<ProjectChoice | undefined>(() => {
    const service = props.service
    if (!service) return
    const saved = teamMode.value ? undefined : (draft.value.choice ?? previous.value?.choice)
    if (saved?.providerId === service.id && saved.version === service.version) return saved
    return { providerId: service.id, version: service.version, model: service.model, effort: service.effort }
})
function isTest(path: string) {
    return /\.wasm$/i.test(path)
}
const paths = computed(() => draft.value.paths)
const suggestions = computed(() =>
    namedFiles(files.value, draft.value.objective)
        .filter((path) => !isTest(path) && !paths.value.includes(path) && !draft.value.excluded.includes(path))
        .slice(0, 4),
)
const access = computed(() =>
    inProgress.value ? (previous.value?.access ?? 'selected') : teamMode.value ? 'read' : draft.value.access,
)
const native = computed(() => permission.value === 'native')
const automatic = computed(() => native.value || (permission.value === 'full' && access.value !== 'selected'))
const check = computed<ProjectCheck>(() => {
    const { module, testPath } = draft.value
    if (access.value !== 'read' && module.trim()) return { type: 'wasm', path: testPath, module: module.trim() }
    return { type: 'written' }
})
const tooMany = computed(
    () =>
        paths.value.length > 8 ||
        files.value.reduce((size, file) => size + (paths.value.includes(file.path) ? file.size : 0), 0) > 65536,
)
const canStart = computed(
    () =>
        props.engineState.ready &&
        (!selectedId.value || !!previous.value) &&
        !previous.value?.team &&
        (!teamMode.value || !!teamChoice.value?.selection) &&
        !inProgress.value &&
        !submitting.value &&
        !!draft.value.objective.trim() &&
        !tooMany.value &&
        (check.value.type !== 'wasm' ||
            (paths.value.includes(check.value.path) && /\.wasm$/i.test(check.value.module))) &&
        !!available.value &&
        (automatic.value || !pending.value) &&
        !!choice.value,
)
const directory = computed(() => projectDirectoryLabel(props.project.path))

watch(
    [() => props.project.id, () => props.service?.id, () => props.service?.version],
    () => {
        for (const saved of drafts.values()) {
            saved.paths = []
            saved.module = saved.testPath = ''
            if (saved.permission === 'native') saved.permission = undefined
        }
    },
    { flush: 'sync' },
)
watch(
    key,
    (id, old) => {
        // Home can supply the draft before the provider editor finishes loading.
        const unbound = [props.project.id, selectedId.value, '', ''].join(':')
        const carryTeam = draft.value.team && old?.startsWith([props.project.id, selectedId.value, ''].join(':'))
        const carry = !drafts.has(id) && ((old === unbound && props.service) || carryTeam)
        draft.value = drafts.get(id) ?? (carry ? draft.value : initial())
        if (carry && old) drafts.delete(old)
        drafts.set(id, draft.value)
    },
    { immediate: true },
)
watch([key, () => props.visible, () => props.session], () => {
    open.value = false
    menu.value?.close()
})
// 快速输入只追加到目标项目的新任务草稿，已有选择和权限保持不变。
function appendText(previous: string, text: string) {
    return [previous, text].filter(Boolean).join('\n')
}
function canAppendDraft(projectId: string, text: string) {
    const target = [projectId, '', props.service?.id, props.service?.version].join(':')
    return appendText(drafts.get(target)?.objective ?? '', text).length <= 2000
}
props.work.canAppendDraft.value = canAppendDraft
onScopeDispose(() => {
    if (props.work.canAppendDraft.value === canAppendDraft) props.work.canAppendDraft.value = undefined
})
function append(text: string) {
    draft.value.objective = appendText(draft.value.objective, text)
    composer.value?.focus()
}
function fresh(text = '') {
    draft.value = initial(text)
    drafts.set(key.value, draft.value)
    composer.value?.focus()
}
const shortcuts = [
    { id: 'overview', icon: ZhijianIcons.SearchIcon },
    { id: 'audit', icon: ZhijianIcons.CodeIcon },
] as const
function leaveAnalysis() {
    draft.value.access = 'develop'
    composer.value?.focus()
}
function retry() {
    const previousCheck = previous.value?.check
    if (previousCheck?.type !== 'wasm') return
    if (draft.value.objective.trim()) {
        composer.value?.focus()
        return
    }
    fresh(t('agent.scope.retryDraft', { code: previous.value?.checkResult?.exitCode ?? '' }))
    draft.value.permission = 'ask'
    draft.value.paths = [previousCheck.path]
    draft.value.testPath = previousCheck.path
    draft.value.module = previousCheck.module
}
const continuation = computed(() => {
    const task = previous.value
    if (
        !task ||
        task.id !== selectedId.value ||
        task.projectId !== props.project.id ||
        task.permission !== 'native' ||
        !native.value ||
        !task.choice ||
        !props.service ||
        task.choice.providerId !== props.service.id ||
        task.choice.version !== props.service.version ||
        !['interrupted', 'cancelled', 'failed', 'timedOut'].includes(task.status) ||
        draft.value.objective ||
        submitting.value ||
        sending.value
    )
        return ''
    const text = t('agent.native.resumeDraft', { objective: task.objective })
    // Leave the entire original objective available for editing.
    return text.length <= 2000 ? text : task.objective
})
function retryReading() {
    draft.value.access = 'read'
    draft.value.permission = 'ask'
    draft.value.module = draft.value.testPath = ''
    if (!draft.value.objective.trim() && previous.value) {
        draft.value.objective = previous.value.objective
    }
    composer.value?.focus()
}
defineExpose({ objective: computed(() => draft.value.objective), teamMode, fresh, retry, append, retryReading, pick })

function permissionMenu(event: MouseEvent) {
    void menu.value?.show(
        event,
        'permission',
        permissions.value.map((id) => ({
            id,
            label: t(`agent.permission.${id}`),
            hint: t(`agent.permission.${id}Hint`),
            checked: id === permission.value,
        })),
    )
}

function configure(model: string) {
    if (!props.service || !choice.value || model === choice.value.model) return
    const next = modelChoice(props.service, model)
    if (next) draft.value.choice = { ...choice.value, ...next }
}

async function submit() {
    if (!canStart.value || !choice.value) return
    const current = draft.value
    const source = key.value
    const selection = teamChoice.value?.selection
    if (current.team && !selection) return
    const input: WorkInput = {
        projectId: props.project.id,
        enqueue: busy.value,
        objective: current.objective.trim(),
        ...(selection
            ? { team: selection }
            : {
                  memory: props.memory?.take(),
                  extension: props.extension?.(),
                  parentId: selectedId.value || undefined,
              }),
        paths: [...paths.value],
        access: access.value,
        permission: permission.value,
        choice: { ...choice.value },
        check: check.value,
    }
    sending.value = current
    const work = await props.work.update(() => props.api.startWork(props.account, input), true)
    sending.value = undefined
    if (!work) {
        if (
            selection &&
            draft.value === current &&
            ['stale', 'teamRevoked', 'teamUnavailable'].includes(props.work.error.value ?? '')
        )
            void teamChoice.value?.refresh()
        return
    }
    if (drafts.get(source) !== current) return
    drafts.delete(source)
    if (
        work.id !== selectedId.value ||
        work.projectId !== props.project.id ||
        work.choice?.providerId !== props.service?.id ||
        work.choice?.version !== props.service?.version
    )
        return
    const next = initial()
    next.permission = current.access === 'read' ? (current.permission ?? 'native') : input.permission
    drafts.set(key.value, next)
    draft.value = next
}

async function pick() {
    query.value = ''
    open.value = true
    await nextTick()
    search.value?.$el.querySelector('input')?.focus()
}

function mention(event: Event) {
    if (
        !(event instanceof InputEvent) ||
        event.data !== '@' ||
        event.isComposing ||
        !(event.target instanceof HTMLTextAreaElement)
    )
        return
    const index = event.target.selectionStart - 1
    if (index < 0 || (index && /[\w.-]/.test(event.target.value[index - 1]))) return
    draft.value.objective = event.target.value.slice(0, index) + event.target.value.slice(index + 1)
    void pick()
}

function toggle(path: string) {
    if (isTest(path)) {
        if (access.value !== 'read') draft.value.module = draft.value.module === path ? '' : path
        return
    }
    if (paths.value.includes(path)) {
        draft.value.paths = draft.value.paths.filter((item) => item !== path)
        if (draft.value.testPath === path) draft.value.testPath = draft.value.paths[0] ?? ''
        if (!draft.value.excluded.includes(path)) draft.value.excluded.push(path)
    } else if (paths.value.length < 8) {
        draft.value.excluded = draft.value.excluded.filter((item) => item !== path)
        draft.value.paths.push(path)
        draft.value.testPath ||= path
    }
}

function closeAndFocusComposer() {
    open.value = false
    nextTick(() => composer.value?.focus())
}
</script>

<template>
    <div v-if="!previous?.team" class="project-dock">
        <div v-if="continuation">
            <Button variant="ghost" size="sm" @click="append(continuation)">
                <ZhijianIcons.HistoryIcon class="zj-icon" aria-hidden="true" />
                {{ t('agent.native.resume') }}
            </Button>
        </div>
        <div v-if="suggestions.length && paths.length < 8" class="suggestions">
            <span>{{ t('agent.work.suggest') }}</span>
            <Button
                v-for="path in suggestions"
                :key="path"
                variant="ghost"
                size="sm"
                :title="path"
                @click="toggle(path)"
            >
                <ZhijianIcons.PlusIcon class="zj-icon" aria-hidden="true" /><span>{{ path }}</span>
            </Button>
        </div>
        <ChatComposer
            ref="composer"
            v-model="draft.objective"
            :label="t('agent.work.objective')"
            :placeholder="t('agent.work.objectivePlaceholder')"
            :max-length="2000"
            :readonly="sending === draft"
            :can-send="canStart"
            :receiving="previous?.status === 'planning' || previous?.status === 'queued'"
            :stopping="submitting"
            :send-label="
                t(
                    busy && !inProgress
                        ? 'agent.scope.enqueue'
                        : teamMode
                          ? 'agent.teams.start'
                          : access === 'read'
                            ? 'agent.scope.analyze'
                            : native
                              ? 'agent.native.start'
                              : 'agent.work.plan',
                )
            "
            :stop-label="t('agent.work.cancel')"
            @submit="submit"
            @stop="emit('stop')"
            @input="mention"
        >
            <template #context>
                <div v-if="paths.length" class="file-tags">
                    <Button
                        v-for="path in paths"
                        :key="path"
                        size="sm"
                        variant="outline"
                        :title="path"
                        :aria-label="t('agent.files.remove', { name: path })"
                        @click="toggle(path)"
                    >
                        <ZhijianIcons.FileTextIcon class="zj-icon" aria-hidden="true" /><span>{{ path }}</span>
                        <ZhijianIcons.CloseIcon class="zj-icon" aria-hidden="true" />
                    </Button>
                </div>
            </template>
            <template #attachments>
                <IconButton
                    variant="outline"
                    class="pick agent-attach"
                    :label="t('agent.controls.files')"
                    :title="t('agent.controls.files')"
                    :icon="ZhijianIcons.PlusIcon"
                    @click="pick"
                />
            </template>
            <template #tools>
                <div class="project-tools">
                    <Button
                        size="sm"
                        variant="ghost"
                        class="work-directory"
                        :title="directory"
                        @click="emit('directory')"
                    >
                        <ZhijianIcons.FolderIcon class="zj-icon" aria-hidden="true" /><span>{{ directory }}</span>
                        <ZhijianIcons.ChevronDownIcon class="zj-icon" aria-hidden="true" />
                    </Button>
                    <ProjectTeamChoice
                        v-if="!selectedId"
                        ref="teamChoice"
                        v-model="draft.team"
                        :workspace="workspace"
                        :service="service"
                        :visible="visible"
                        :disabled="submitting"
                    />
                    <Button
                        v-if="!teamMode && access !== 'read'"
                        size="sm"
                        variant="ghost"
                        class="permission"
                        :class="{ automatic: permission === 'full' || native }"
                        :title="t(`agent.permission.${permission}Hint`)"
                        aria-haspopup="menu"
                        :aria-expanded="menu?.opened ?? false"
                        :disabled="submitting || inProgress"
                        @click="permissionMenu"
                    >
                        <ZhijianIcons.ShieldCheckIcon class="zj-icon" aria-hidden="true" />{{
                            t(`agent.permission.${permission}`)
                        }}
                        <ZhijianIcons.ChevronDownIcon class="zj-icon" aria-hidden="true" />
                    </Button>
                    <Button
                        v-else-if="!teamMode"
                        size="sm"
                        variant="ghost"
                        class="permission"
                        :disabled="submitting || inProgress"
                        :title="t('agent.scope.leaveRead')"
                        :aria-label="t('agent.scope.leaveRead')"
                        @click="leaveAnalysis"
                    >
                        <ZhijianIcons.SearchIcon class="zj-icon" aria-hidden="true" />
                        {{ t('agent.scope.read') }}
                        <ZhijianIcons.CloseIcon class="zj-icon" aria-hidden="true" />
                    </Button>
                    <SessionContextMenu
                        ref="menu"
                        @choose="(_, id) => (draft.permission = permissions.find((value) => value === id) ?? 'ask')"
                    />
                </div>
            </template>
            <template #options>
                <ComposerChoices
                    v-if="visible && choice && !teamMode"
                    :service="service"
                    :model="choice.model"
                    :effort="choice.effort"
                    :disabled="submitting"
                    @model="configure"
                    @effort="
                        (effort) => {
                            if (choice) draft.choice = { ...choice, effort }
                        }
                    "
                />
            </template>
        </ChatComposer>
        <p v-if="sending === draft" role="status">{{ t('agent.work.submitting') }}</p>
        <p v-else-if="!available && !inProgress" role="status">{{ t('agent.chat.configure') }}</p>
        <p v-else-if="!engineState.ready && !inProgress" role="status">{{ engineState.status }}</p>
        <p v-else-if="teamChoice?.problem" role="status">{{ t(teamChoice.problem) }}</p>
        <p v-else-if="tooMany" role="alert">{{ t('agent.controls.limits') }}</p>
        <p v-else-if="busy && !inProgress">{{ t('agent.scope.wait') }}</p>
        <Button
            v-else-if="!inProgress && check.type === 'wasm'"
            size="sm"
            variant="ghost"
            @click="toggle(check.module)"
        >
            {{ check.module }} → {{ check.path || t('agent.scope.pick') }}
            <ZhijianIcons.CloseIcon class="zj-icon" aria-hidden="true" />
        </Button>
        <div v-if="!selectedId && access === 'develop'" class="agent-ideas">
            <template v-if="!draft.objective && !paths.length && !draft.module">
                <Button
                    v-for="shortcut in shortcuts"
                    :key="shortcut.id"
                    size="sm"
                    variant="outline"
                    :disabled="submitting"
                    @click="append(t(`agent.review.${shortcut.id}Draft`))"
                >
                    <component :is="shortcut.icon" class="zj-icon" aria-hidden="true" />
                    {{ t(`agent.review.${shortcut.id}`) }}
                </Button>
            </template>
        </div>
        <Dialog
            v-if="open"
            v-model:open="open"
            :title="t('agent.controls.files')"
            :close-label="t('common.closeDialog')"
        >
            <div class="picker">
                <SearchField
                    ref="search"
                    v-model="query"
                    :label="t('common.search')"
                    :placeholder="t('agent.controls.find')"
                />
                <p>{{ t('agent.controls.limits') }}</p>
                <p v-if="check.type === 'wasm'">{{ t('agent.scope.isolation') }}</p>
                <p v-if="error" role="alert">{{ t(`agent.work.error.${error}`) }}</p>
                <p v-else-if="pending" role="status">{{ t('agent.projects.loading') }}</p>
                <p v-else-if="!results.length">{{ t('agent.controls.empty') }}</p>
                <div v-else class="candidates">
                    <Button
                        v-for="file in results"
                        :key="file.path"
                        variant="ghost"
                        :aria-pressed="
                            paths.includes(file.path) || (check.type === 'wasm' && check.module === file.path)
                        "
                        :disabled="
                            isTest(file.path)
                                ? native || access === 'read'
                                : !paths.includes(file.path) && paths.length >= 8
                        "
                        @click="toggle(file.path)"
                    >
                        <ZhijianIcons.FileTextIcon class="zj-icon" aria-hidden="true" />{{ file.path }}
                        <ZhijianIcons.CheckIcon
                            v-if="paths.includes(file.path) || (check.type === 'wasm' && check.module === file.path)"
                            class="zj-icon"
                            aria-hidden="true"
                        />
                    </Button>
                </div>
                <div class="project-tools">
                    <Button variant="ghost" :loading="pending" @click="reload">{{ t('agent.reload') }}</Button>
                    <Button variant="primary" @click="closeAndFocusComposer">{{
                        t('agent.controls.done', { count: paths.length })
                    }}</Button>
                </div>
            </div>
        </Dialog>
    </div>
</template>

<style scoped>
.project-dock,
.picker {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-xs);
}
.suggestions {
    display: flex;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    white-space: nowrap;
}
.suggestions .zj-button {
    flex: none;
    max-inline-size: 16rem;
}
.suggestions .zj-button span {
    overflow: hidden;
    text-overflow: ellipsis;
}
.picker {
    gap: var(--zj-space-md);
}
.project-tools {
    display: flex;
    align-items: center;
    gap: 2px;
}
.project-tools .zj-button {
    border-radius: 99px;
    padding-inline: 7px;
    font-size: var(--zj-text-caption);
    gap: 5px;
}
.project-tools .zj-button:hover {
    color: var(--zj-ink);
}
@container (max-width: 31rem) {
    .project-tools {
        justify-content: space-between;
    }
}
.project-tools .zj-button.is-ghost,
p {
    color: var(--zj-muted);
}
p {
    margin: 0 6px;
    font-size: var(--zj-text-caption);
    overflow-wrap: anywhere;
}
.project-tools .automatic,
p[role='alert'] {
    color: var(--zj-status-warning-ink);
}
.permission,
.zj-icon {
    flex: none;
}
.work-directory {
    flex: 0 1 auto;
    justify-content: start;
}
.work-directory,
.file-tags .zj-button {
    min-inline-size: 0;
}
.work-directory span,
.file-tags span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
    unicode-bidi: plaintext;
}
.project-tools .zj-icon,
.file-tags .zj-icon {
    inline-size: 14px;
    block-size: 14px;
}
.file-tags {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    max-block-size: 68px;
    overflow-y: auto;
}
.file-tags .zj-button {
    max-inline-size: min(100%, 18rem);
    background: var(--zj-panel-quiet-background);
    border-color: var(--zj-border);
}
.candidates {
    display: grid;
    max-block-size: 42dvh;
    overflow-y: auto;
}
.candidates .zj-button {
    justify-content: start;
    text-align: start;
}
.candidates [aria-pressed='true'] {
    background: var(--zj-control-track);
}
.candidates [aria-pressed='true'] .zj-icon:last-child {
    margin-inline-start: auto;
}
</style>
