<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'

import type { AgentEngine } from '../../contracts/agent-engine'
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
import ClientAccess from './ClientAccess.vue'
import type { AgentExtensions, AgentClient } from '../../contracts/agent-extensions'
import ExtensionDialog from './ExtensionDialog.vue'
import type { AgentMemory } from '../../contracts/agent-memory'
import type { MemoryAccess } from './memory'
import MemoryDialog from './MemoryDialog.vue'
import ChatLibrary from './ChatLibrary.vue'
import { projectDirectoryLabel, type ProjectDirectory } from './project-directory'
import ProviderPanel from './ProviderPanel.vue'
import ChatPanel from './ChatPanel.vue'
import ProjectWorkPanel from './ProjectWorkPanel.vue'
import type { ChatSession } from './chat'
import { useProjectEngine } from './project-engines'
import type { ProjectWorkState } from './project-work'
import './workspace-layout.css'

const props = defineProps<{
    extensions?: AgentExtensions
    client?: AgentClient
    clientSpace?: string
    todayCounts?: () => Promise<{ pending: number; completed: number }>
    memory?: AgentMemory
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
    transferDraft?: (text: string) => boolean
    projectWork?: ProjectWorkState
    projectDirectory?: ProjectDirectory
    projects?: AgentProjects
    account: AgentAccount | null
    session: number
}>()
const emit = defineEmits<{ chooseProject: []; mode: [mode: 'chat' | 'project'] }>()
const editId = ref('')
const dirty = ref(false)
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
const extensionDialog = useTemplateRef('extensionDialog')
const takeExtension = () => extensionDialog.value?.take()
const memoryDialog = useTemplateRef('memoryDialog')
const memoryService = computed(() => (props.showProjects ? projectService.value : props.chat?.service.value))
const memorySource = computed(() =>
    props.showProjects ? props.projectWork?.selectedId.value : props.chat?.state.current,
)
const memoryKey = computed(() =>
    JSON.stringify([
        props.session,
        props.account?.origin,
        props.account?.userId,
        props.showChat,
        props.showProjects,
        props.chat?.assistant,
        props.showProjects && project.value?.id,
        memorySource.value,
        memoryService.value?.id,
        memoryService.value?.baseUrl,
        memoryService.value?.version,
        editId.value,
    ]),
)
const memoryAccess: MemoryAccess = {
    show: (text) => memoryDialog.value?.show(text),
    take: () => memoryDialog.value?.take(),
}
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
const hasProviderPanel = computed(() => !!props.provider)
const {
    state: engineState,
    retry,
    inventory,
    change: manageEngine,
    cancel: cancelInstall,
    managing,
    toggleManager,
    managementError,
    confirmRemove,
} = useProjectEngine(props.engine)

onBeforeUnmount(() => {
    props.chat?.detach(editId.value)
    props.otherChat?.detach(editId.value)
})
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
        <ExtensionDialog
            v-if="extensions"
            ref="extensionDialog"
            :key="'ext' + memoryKey"
            :api="extensions"
            :draft="showChat ? chat?.state.draft : showProjects ? workPanel?.objective : undefined"
            :account="account"
            :service="memoryService"
            :settings="showSettings"
            :external="!!(showChat && chat?.assistant && chat?.workbench?.available())"
        />
        <MemoryDialog
            v-if="memory"
            :key="memoryKey"
            ref="memoryDialog"
            :api="memory"
            :account="account"
            :settings="showSettings"
            :service="memoryService"
            :projects="projectDirectory?.catalog.value.projects ?? []"
            :project="showProjects ? project : undefined"
            :source="showSettings ? undefined : memorySource"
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
                    v-if="extensions && (showChat || project)"
                    size="sm"
                    variant="ghost"
                    :title="extensionDialog?.label || t('agent.ext.title')"
                    :aria-label="t('agent.ext.title')"
                    @click="extensionDialog?.show()"
                >
                    <ZhijianIcons.PackageIcon class="zj-icon" aria-hidden="true" />
                    <span v-if="extensionDialog?.label" class="ext-label">{{ extensionDialog.label }}</span>
                </Button>
                <Button
                    v-if="memory && (showChat || project)"
                    size="sm"
                    variant="ghost"
                    :title="t('agent.memory.title')"
                    :aria-label="t('agent.memory.title')"
                    @click="memoryAccess.show()"
                >
                    <ZhijianIcons.BookOpenIcon class="zj-icon" aria-hidden="true" />
                    <span v-if="memoryDialog?.count">{{ t('agent.memory.count', { count: memoryDialog.count }) }}</span>
                </Button>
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
            :engine-state="engineState"
            :open-external="openExternal"
            :service="projectService"
            :extension="showProjects ? takeExtension : undefined"
            :memory="showProjects && memory ? memoryAccess : undefined"
            :directory="projectDirectory"
            :api="projects"
            :account="account"
            :session="session"
            :project="projectDirectory.selected.value"
            :work="projectWork"
            @focus-project-picker="emit('chooseProject')"
            :transfer-draft="transferDraft"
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
            :extension="showChat ? takeExtension : undefined"
            :memory="showChat && memory ? memoryAccess : undefined"
            :edit-id="editId"
            :dirty="dirty"
            :ready="engineState.ready"
            :checking="engineState.pending"
            :engine-status="engineState.status"
            :open-external="openExternal"
        />
        <SurfacePanel
            v-if="showSettings"
            as="section"
            variant="raised"
            class="agent-engine"
            aria-labelledby="opencode-title"
        >
            <SectionHeader heading-id="opencode-title" :title="t('agent.oc.title')">
                <template #badge>
                    <StatusBadge
                        dot
                        :tone="
                            !engine
                                ? 'neutral'
                                : engineState.pending
                                  ? 'pending'
                                  : engineState.ready
                                    ? 'success'
                                    : 'warning'
                        "
                    >
                        {{
                            !engine
                                ? t('agent.desktop')
                                : engineState.pending
                                  ? t('agent.checking')
                                  : engineState.ready
                                    ? t('agent.ready')
                                    : t('agent.problem')
                        }}
                    </StatusBadge>
                </template>
                <template v-if="engine" #actions>
                    <Button v-if="engine.manage && engineState.installing" size="sm" @click="cancelInstall">{{
                        t('common.cancel')
                    }}</Button>
                    <Button v-else-if="engine.manage" size="sm" :aria-expanded="managing" @click="toggleManager">{{
                        t('agent.oc.manage')
                    }}</Button>
                    <Button size="sm" :disabled="engineState.pending" @click="retry">
                        <template #icon><ZhijianIcons.RefreshIcon class="zj-icon" /></template>
                        {{ t(engineState.installable ? 'agent.oc.install' : 'agent.retry') }}
                    </Button>
                </template>
            </SectionHeader>
            <p v-if="!engineState.ready" role="status" class="engine-detail">
                {{ engineState.status }}
                {{ engineState.progress && engineState.installing ? engineState.progress + '%' : '' }}
            </p>
            <div v-if="managing" class="engine-control">
                <div class="engine-row">
                    <Button size="sm" :disabled="engineState.pending" @click="manageEngine({ type: 'import' })">{{
                        t('agent.oc.import')
                    }}</Button>
                    <Button size="sm" :disabled="engineState.pending" @click="manageEngine({ type: 'download' })"
                        >{{ t('agent.oc.fetch') }} {{ inventory?.versions[0] }}</Button
                    >
                </div>
                <div v-for="version in inventory?.installed" :key="version" class="engine-row">
                    <span>OpenCode {{ version }}</span>
                    <StatusBadge v-if="version === engineState.info?.version" tone="success" dot>{{
                        t('agent.oc.active')
                    }}</StatusBadge>
                    <Button
                        v-else
                        size="sm"
                        :disabled="engineState.pending"
                        @click="manageEngine({ type: 'activate', version })"
                        >{{ t('agent.oc.activate') }}</Button
                    >
                    <Button
                        size="sm"
                        variant="ghost"
                        :disabled="engineState.pending"
                        @click="manageEngine({ type: 'remove', version })"
                        >{{ t(confirmRemove === version ? 'agent.oc.confirm' : 'agent.oc.remove') }}</Button
                    >
                </div>
                <p v-if="managementError" role="alert">{{ managementError }}</p>
            </div>
            <p
                v-if="engineState.info && (!managing || !inventory?.installed.includes(engineState.info.version))"
                class="engine-path"
            >
                {{ engineState.info.version }}
            </p>
        </SurfacePanel>
        <SurfacePanel v-if="showSettings && memory" as="section" variant="raised" class="agent-memory">
            <SectionHeader heading-id="memory-title" :title="t('agent.memory.title')">
                <template #actions
                    ><Button size="sm" @click="memoryAccess.show()">{{ t('agent.memory.manage') }}</Button></template
                >
            </SectionHeader>
            <p class="engine-detail">{{ t('agent.memory.local') }}</p>
        </SurfacePanel>
        <SurfacePanel v-if="showSettings && extensions" as="section" variant="raised" class="agent-memory">
            <SectionHeader heading-id="extensions-title" :title="t('agent.ext.title')">
                <template #actions
                    ><Button size="sm" @click="extensionDialog?.show()">{{ t('agent.ext.manage') }}</Button></template
                >
            </SectionHeader>
            <p class="engine-detail">{{ t('agent.ext.local') }}</p>
        </SurfacePanel>
        <ClientAccess
            v-if="showSettings && client && todayCounts && clientSpace"
            :key="memoryKey + clientSpace"
            :api="client"
            :account="account"
            :counts="todayCounts"
        />
        <ProviderPanel
            v-if="provider"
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
.ext-label {
    max-inline-size: 8em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
.agent-settings .agent-memory,
.agent-settings .agent-engine {
    display: grid;
    gap: var(--zj-space-md);
}
.engine-control {
    display: grid;
    gap: var(--zj-space-sm);
    font-size: var(--zj-text-control);
}
.engine-row {
    display: flex;
    gap: var(--zj-space-sm);
    align-items: center;
    flex-wrap: wrap;
}
.engine-row > span:first-child {
    margin-right: auto;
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
