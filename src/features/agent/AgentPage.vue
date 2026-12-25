<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'

import {
    agentEngineError,
    type AgentEngine,
    type AgentEngineError,
    type AgentEngineInfo,
} from '../../contracts/agent-engine'
import type { AgentProjects } from '../../contracts/agent-projects'
import type {
    AgentAccount,
    AgentProvider,
    ProviderCatalog,
    ProviderCloudApi,
    SavedProvider,
} from '../../contracts/agent-provider'
import { t } from '../../localization'
import {
    Button,
    EmptyState,
    IconButton,
    PageHeading,
    SectionHeader,
    StatusBadge,
    SurfacePanel,
    ZhijianIcons,
} from '../../ui'
import AgentRouting from './AgentRouting.vue'
import ChatLibrary from './ChatLibrary.vue'
import { defaultProjectEngine, projectDirectoryLabel, type ProjectDirectory } from './project-directory'
import ProviderPanel from './ProviderPanel.vue'
import ChatPanel from './ChatPanel.vue'
import ProjectWorkPanel from './ProjectWorkPanel.vue'
import type { ChatSession } from './chat'
import { useProjectEngines } from './project-engines'
import type { ProjectWorkState } from './project-work'
import './workspace-layout.css'

const props = defineProps<{
    brand?: string
    settingsTitle: string
    description: string
    openExternal?: (url: string) => Promise<void>
    engine?: AgentEngine
    provider?: AgentProvider
    providerCloud?: ProviderCloudApi
    chat?: ChatSession
    otherChat?: ChatSession
    showChat: boolean
    showServices: boolean
    showProjects: boolean
    showAssistant: boolean
    projectWork?: ProjectWorkState
    projectDirectory?: ProjectDirectory
    projects?: AgentProjects
    account: AgentAccount | null
    session: number
}>()
const emit = defineEmits<{ chooseProject: []; mode: [mode: 'chat' | 'project'] }>()
const info = ref<AgentEngineInfo>()
const editId = ref('')
const dirty = ref(false)
const running = computed(() => !!props.chat?.state.running.size || !!props.otherChat?.state.running.size)
const latestCatalog = shallowRef<ProviderCatalog>()
const freshLabel = computed(() => (props.chat?.assistant ? 'agent.assistant.fresh' : 'agent.chat.fresh'))
watch(
    () => props.chat,
    (chat) => {
        if (latestCatalog.value && editId.value === latestCatalog.value.editId) chat?.bind(latestCatalog.value)
    },
)
watch(
    () => props.session,
    () => {
        latestCatalog.value = undefined
    },
    { flush: 'sync' },
)
const showSettings = computed(
    () => !props.showChat && !props.showServices && !props.showProjects && !props.showAssistant,
)
const workPanel = useTemplateRef('workPanel')
const project = computed(() => props.projectDirectory?.selected.value)
const projectService = computed(() =>
    latestCatalog.value?.services.find((item) => item.id === latestCatalog.value?.provider?.id && item.enabled),
)
const title = computed(() => {
    if (props.showChat) return props.chat?.current.value?.title || t(freshLabel.value)
    return props.projectWork?.thread.value[0]?.objective || t('agent.nav.development')
})
const newLabel = computed(() =>
    t(props.showChat ? freshLabel.value : project.value ? 'agent.nav.newWork' : 'agent.nav.addProject'),
)

function selectTask(id: string, projectId: string) {
    if (props.projectDirectory?.catalog.value.projects.some((item) => item.id === projectId))
        props.projectDirectory.select(projectId)
    props.projectWork?.selectFromSidebar(id)
    emit('mode', 'project')
}

function fresh() {
    if (props.showChat) props.chat?.startNew()
    else if (project.value) props.projectWork?.selectFromSidebar('')
    else emit('chooseProject')
}

const isProjectWorkspace = computed(
    () => props.showProjects && !!props.projects && !!props.projectDirectory && !!props.projectWork,
)
const activeEngine = computed(() => props.projectDirectory?.catalog.value.engine ?? defaultProjectEngine)
const switching = computed(
    () => !!props.projectDirectory?.savingEngine.value || props.projectDirectory?.busy.value === 'list',
)

function updateTarget(id: string, _provider: SavedProvider | null, changed: boolean, catalog?: ProviderCatalog) {
    if (editId.value && id !== editId.value) {
        props.chat?.detach(editId.value)
        props.otherChat?.detach(editId.value)
        latestCatalog.value = undefined
    }
    editId.value = id
    dirty.value = changed
    if (catalog) {
        latestCatalog.value = catalog
        props.chat?.bind(catalog)
        if (props.otherChat?.editorId.value || props.otherChat?.state.running.size) props.otherChat.bind(catalog)
    }
}
const error = ref<AgentEngineError | undefined>(props.engine ? undefined : 'unsupported')
const hasProviderPanel = computed(() => !!props.provider && error.value !== 'unsupported')
const checking = ref(!!props.engine)
const choosing = ref(false)
const retryButton = useTemplateRef<InstanceType<typeof Button>>('retryButton')
const canCheck = computed(() => !!props.engine && error.value !== 'unsupported')
let request = 0

const status = computed(() => {
    if (checking.value) return t('agent.checking')
    if (error.value === 'unsupported') return t('agent.desktop')
    if (error.value === 'missing') return t('agent.notFound')
    return error.value ? t('agent.problem') : t('agent.ready')
})
const detail = computed(() => {
    if (checking.value) return t('agent.checkDetail')
    return error.value ? t(`agent.${error.value}`) : ''
})

const engines = useProjectEngines(
    props.engine,
    () => showSettings.value || activeEngine.value === 'opencode',
    () => ({
        ready: !!info.value && !checking.value && !choosing.value,
        pending: checking.value || choosing.value,
        status: status.value,
    }),
    () => {
        void check()
    },
)
const { opencode } = engines
const engineState = computed(() => engines.state(activeEngine.value))

onMounted(() => {
    void check()
})
onBeforeUnmount(() => {
    props.chat?.detach(editId.value)
    props.otherChat?.detach(editId.value)
})

async function check(reset = false) {
    if (!props.engine) return
    if (reset) {
        retryButton.value?.$el.focus({ preventScroll: true })
        info.value = undefined
    }
    const current = ++request
    checking.value = true
    error.value = undefined
    try {
        const result = await props.engine.check(reset)
        if (current === request) info.value = result
    } catch (reason) {
        if (current !== request) return
        info.value = undefined
        error.value = agentEngineError(reason)
    } finally {
        if (current === request) checking.value = false
    }
}

async function choose() {
    if (!props.engine || choosing.value) return
    choosing.value = true
    try {
        if (await props.engine.choose()) {
            info.value = undefined
            void check()
        }
    } catch {
        ++request
        checking.value = false
        error.value = 'dialog'
    } finally {
        choosing.value = false
    }
}
</script>

<template>
    <div
        class="agent-workspace"
        :class="{
            'agent-settings': showSettings || showServices || showAssistant,
            'is-chat': (showChat && chat) || isProjectWorkspace,
        }"
    >
        <PageHeading
            v-show="(!showChat || !chat) && !isProjectWorkspace && !(showServices && hasProviderPanel)"
            :title="
                showServices
                    ? t('agent.services')
                    : showProjects
                      ? t('agent.nav.development')
                      : showAssistant
                        ? t('agent.nav.assistant')
                        : showSettings
                          ? settingsTitle
                          : 'Agent'
            "
            :description="showSettings && !engine ? description : undefined"
        />
        <ChatLibrary
            v-if="chat"
            :key="chat.assistant ? 1 : 0"
            v-model:open="chat.state.libraryOpen"
            :chat="chat"
            :edit-id="editId"
            :projects="projectWork"
            @select="emit('mode', 'chat')"
            @project="selectTask"
        />
        <header v-if="(showChat && chat) || isProjectWorkspace" class="agent-toolbar">
            <div class="crumb">
                <Button
                    v-if="showProjects && project && projectWork?.selectedId.value"
                    variant="ghost"
                    size="sm"
                    :title="projectDirectoryLabel(project.path)"
                    @click="projectWork.select('')"
                >
                    <span>{{ projectDirectoryLabel(project.path).split(/[\\/]/).at(-1) }}</span> /
                </Button>
                <h1 :title="title">{{ title }}</h1>
            </div>
            <div class="header-actions">
                <Button
                    v-if="
                        showProjects &&
                        (projectWork?.thread.value.at(-1)?.edits.length ||
                            projectWork?.thread.value.at(-1)?.nativeItems?.some((item) => item.kind === 'fileChange'))
                    "
                    size="sm"
                    variant="ghost"
                    @click="workPanel?.inspect($event)"
                    >{{ t('agent.review.title') }}</Button
                >
                <IconButton
                    class="create"
                    :label="newLabel"
                    :title="newLabel"
                    :icon="ZhijianIcons.PencilIcon"
                    :disabled="showChat ? chat?.switchingLocked.value : projectDirectory?.choosingDisabled.value"
                    @click="fresh"
                />
            </div>
        </header>
        <ProjectWorkPanel
            ref="workPanel"
            v-if="projects && projectDirectory && projectWork"
            v-show="showProjects"
            :visible="showProjects"
            :engines="engines"
            :open-external="openExternal"
            :service="projectService"
            :directory="projectDirectory"
            :api="projects"
            :account="account"
            :session="session"
            :project="projectDirectory.selected.value"
            :work="projectWork"
            @focus-project-picker="emit('chooseProject')"
        >
            <div v-if="!project && !projectWork.selectedId.value" class="project-empty">
                <Button
                    variant="outline"
                    :disabled="projectDirectory.choosingDisabled.value"
                    @click="emit('chooseProject')"
                >
                    <template #icon><ZhijianIcons.FolderOpenIcon class="zj-icon" /></template
                    >{{ t('agent.projects.choose') }}
                </Button>
            </div>
            <p v-if="projectDirectory.error.value" role="alert">
                {{ t(`agent.projects.error.${projectDirectory.error.value}`) }}
            </p>
        </ProjectWorkPanel>
        <EmptyState v-if="showProjects && !isProjectWorkspace" :title="t('agent.projects.desktop')" />
        <SurfacePanel v-if="showAssistant" variant="raised">
            <EmptyState :title="t('agent.nav.noAssistantSessions')" :description="t('agent.nav.assistantPending')" />
        </SurfacePanel>
        <SurfacePanel v-if="showChat && !chat" as="section" variant="glass" class="agent-engine">
            <header class="engine-header">
                <h2>{{ t('agent.chat.title') }}</h2>
            </header>
            <p role="status" class="engine-detail">{{ t('agent.chat.desktop') }}</p>
        </SurfacePanel>
        <ChatPanel
            v-if="chat"
            :key="chat.assistant ? 3 : 2"
            :brand="brand"
            v-show="showChat"
            :visible="showChat"
            :chat="chat"
            :api="provider"
            :edit-id="editId"
            :dirty="dirty"
            :ready="engineState.ready && !switching"
            :checking="engineState.pending || switching"
            :engine-status="engineState.status"
            :open-external="openExternal"
        />
        <AgentRouting v-if="showSettings && engine && projectDirectory" :key="session" :directory="projectDirectory" />
        <SurfacePanel
            v-show="showSettings"
            as="section"
            variant="raised"
            class="agent-engine"
            aria-labelledby="engine-title"
        >
            <SectionHeader heading-id="engine-title" :title="t('agent.title')">
                <template #badge>
                    <StatusBadge
                        dot
                        :tone="!canCheck ? 'neutral' : checking ? 'pending' : error ? 'warning' : 'success'"
                    >
                        {{ status }}
                    </StatusBadge>
                </template>
                <template v-if="canCheck" #actions>
                    <Button
                        v-if="info?.manual || error"
                        variant="ghost"
                        size="sm"
                        :disabled="choosing || checking || running"
                        @click="check(true)"
                    >
                        {{ t('agent.detect') }}
                    </Button>
                    <Button
                        size="sm"
                        ref="retryButton"
                        :title="t('agent.privacy')"
                        :loading="checking"
                        :disabled="choosing"
                        @click="check()"
                    >
                        <template #icon><ZhijianIcons.RefreshIcon class="zj-icon" /></template>
                        {{ t('agent.retry') }}
                    </Button>
                    <Button size="sm" variant="primary" :loading="choosing" :disabled="running" @click="choose">
                        <template #icon><ZhijianIcons.FolderOpenIcon class="zj-icon" /></template>
                        {{ t(info ? 'agent.change' : 'agent.choose') }}
                    </Button>
                </template>
            </SectionHeader>
            <p v-if="detail" role="status" class="engine-detail">{{ detail }}</p>
            <p v-if="info" class="engine-path">
                {{ info.version }} · {{ t(info.manual ? 'agent.selected' : 'agent.detected') }} · {{ info.path }}
            </p>
        </SurfacePanel>
        <SurfacePanel
            v-if="showSettings && engine"
            as="section"
            variant="raised"
            class="opencode-engine"
            aria-labelledby="opencode-title"
        >
            <SectionHeader heading-id="opencode-title" :title="t('agent.oc.title')">
                <template #badge>
                    <StatusBadge dot :tone="opencode.pending ? 'pending' : opencode.ready ? 'success' : 'warning'">
                        {{
                            opencode.pending
                                ? t('agent.checking')
                                : opencode.ready
                                  ? t('agent.ready')
                                  : t('agent.problem')
                        }}
                    </StatusBadge>
                </template>
                <template #actions>
                    <Button size="sm" :disabled="opencode.pending" @click="engines.retry('opencode')">
                        <template #icon><ZhijianIcons.RefreshIcon class="zj-icon" /></template>
                        {{ t('agent.retry') }}
                    </Button>
                    <Button v-if="opencode.installable" size="sm" variant="primary" @click="engines.install()">{{
                        t('agent.oc.install')
                    }}</Button>
                </template>
            </SectionHeader>
            <p v-if="!opencode.ready" role="status" class="engine-detail">{{ opencode.status }}</p>
            <p v-if="opencode.info" class="engine-path">{{ opencode.info.version }} · {{ opencode.info.path }}</p>
        </SurfacePanel>
        <ProviderPanel
            v-if="provider && hasProviderPanel"
            v-show="showServices"
            :provider="provider"
            :cloud="providerCloud"
            :visible="showServices"
            :account="account"
            :session="session"
            :has-chat="
                !!(
                    chat?.state.turns.length ||
                    chat?.state.draft ||
                    otherChat?.state.turns.length ||
                    otherChat?.state.draft
                )
            "
            @target="updateTarget"
        />
    </div>
</template>

<style scoped>
.agent-workspace {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 25rem), 1fr));
    align-items: start;
    gap: var(--zj-page-gap) var(--zj-space-xl);
    max-inline-size: 76rem;
}
.agent-workspace:not(.agent-settings) {
    --zj-panel-padding: clamp(16px, 3vw, 24px);
}
.agent-workspace.is-chat {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    block-size: 100%;
    min-inline-size: 0;
    max-inline-size: none;
    gap: 0;
}
.agent-toolbar {
    inline-size: min(100% - 2 * var(--workspace-page-padding), 88rem);
    margin-inline: auto;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--zj-space-sm);
    margin-block-end: var(--zj-page-gap);
    min-block-size: var(--zj-control-height);
}
.project-empty {
    display: flex;
    justify-content: center;
    padding-block: var(--zj-space-xl);
}
.agent-toolbar h1 {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--zj-text-heading);
    font-weight: 400;
    line-height: 1.25;
}
.crumb {
    display: flex;
    min-inline-size: 0;
    align-items: center;
    gap: 6px;
}
.crumb .zj-button {
    flex: none;
    max-inline-size: 40%;
    color: var(--zj-muted);
}
.crumb .zj-button span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
:global(.sidebar-open .agent-toolbar .create) {
    display: none;
}
.header-actions {
    justify-self: end;
    display: flex;
    gap: 4px;
}
@media (max-width: 900px) {
    .agent-toolbar h1 {
        text-align: center;
    }
}
.agent-settings {
    grid-template-columns: minmax(0, 1fr);
    min-inline-size: 0;
    max-inline-size: 68rem;
    margin-inline: auto;
}
.agent-workspace > :first-child {
    grid-column: 1 / -1;
}
.agent-settings .agent-engine,
.opencode-engine {
    display: grid;
    gap: var(--zj-space-md);
}
.engine-header h2 {
    margin: 0 4px;
    font-size: var(--zj-text-title, 17px);
    font-weight: 400;
}
.engine-detail,
.engine-path {
    margin: 0;
    color: var(--zj-heading-muted);
    font-size: var(--zj-text-control, 13px);
    line-height: 1.6;
    overflow-wrap: anywhere;
}
.engine-header + .engine-detail {
    margin-block-start: 14px;
}
.engine-path {
    font-size: var(--zj-text-caption);
    user-select: text;
}
</style>
