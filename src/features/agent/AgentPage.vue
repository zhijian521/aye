<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

import { agentEngineError, type AgentEngine, type AgentEngineError, type AgentEngineInfo } from '../../contracts/agent-engine'
import type { AgentProjects } from '../../contracts/agent-projects'
import type { AgentAccount, AgentProvider, ProviderCatalog, ProviderCloudApi, SavedProvider } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, Disclosure, EmptyState, PageHeading, SectionHeader, StatusBadge, SurfacePanel, ZhijianIcons } from '../../ui'
import ProviderPanel from './ProviderPanel.vue'
import ChatPanel from './ChatPanel.vue'
import ProjectPanel from './ProjectPanel.vue'
import ProjectWorkPanel from './ProjectWorkPanel.vue'
import type { ProjectDirectory } from './project-directory'
import type { ChatSession } from './chat'
import type { ProjectWorkState } from './project-work'

const props = defineProps<{
  settingsTitle: string
  placeholderTitle?: string
  description: string
  openExternal?: (url: string) => Promise<void>
  engine?: AgentEngine
  provider?: AgentProvider
  providerCloud?: ProviderCloudApi
  chat?: ChatSession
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
const emit = defineEmits<{ chat: []; setup: []; services: []; chooseProject: [] }>()
const info = ref<AgentEngineInfo>()
const target = ref<SavedProvider | null>(null)
const editId = ref('')
const dirty = ref(false)
const running = computed(() => !!props.chat?.state.running.size)
const showSettings = computed(() => !props.showChat && !props.showServices && !props.showProjects && !props.showAssistant && !props.placeholderTitle)
const workspace = useTemplateRef<HTMLElement>('workspace')
const projectPanel = useTemplateRef<InstanceType<typeof ProjectPanel>>('projectPanel')
const projectDetailsOpen = ref(false)
const isProjectWorkspace = computed(() => props.showProjects && !!props.projects && !!props.projectDirectory && !!props.projectWork)

async function focusProjectPicker() {
  projectDetailsOpen.value = true
  await nextTick()
  projectPanel.value?.focusPicker()
}

async function forgetProject() {
  await props.projectDirectory?.manage({ type: 'forget' })
  if (props.showProjects) await focusProjectPicker()
}

async function setup(focusProvider: boolean) {
  if (!focusProvider) return emit('setup')
  emit('services')
  await nextTick()
  workspace.value?.querySelector<HTMLElement>('.agent-provider input:not([type=search]), .agent-provider [data-edit-provider]')?.focus()
}

function updateTarget(id: string, provider: SavedProvider | null, changed: boolean, catalog?: ProviderCatalog) {
  if (editId.value && id !== editId.value) props.chat?.detach(editId.value)
  editId.value = id
  dirty.value = changed
  target.value = provider
  if (catalog) props.chat?.bind(catalog)
}
const error = ref<AgentEngineError | undefined>(props.engine ? undefined : 'unsupported')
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
  return error.value ? t(`agent.${error.value}`) : t('agent.readyDetail')
})

onMounted(() => { void check() })
onBeforeUnmount(() => props.chat?.detach(editId.value))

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
  <div ref="workspace" class="agent-workspace" :class="{ 'agent-settings': showSettings || showServices || showAssistant || placeholderTitle, 'is-chat': (showChat && chat) || isProjectWorkspace }">
    <PageHeading v-show="(!showChat || !chat) && !isProjectWorkspace" :title="placeholderTitle ?? (showServices ? t('agent.services') : showProjects ? t('agent.nav.development') : showAssistant ? t('agent.nav.assistant') : showSettings ? settingsTitle : 'Agent')" :description="placeholderTitle || showProjects || showAssistant || showServices ? undefined : description">
      <template v-if="chat && !placeholderTitle && !showProjects && !showAssistant && !showServices" #actions>
        <Button size="sm" :variant="target && !dirty ? 'primary' : 'secondary'" @click="emit('chat')">
          {{ t('agent.chat.open') }}
        </Button>
      </template>
    </PageHeading>
    <ProjectWorkPanel v-if="showProjects && projects && projectDirectory && projectWork"
      :api="projects" :account="account" :session="session" :project="projectDirectory.selected.value" :work="projectWork"
      @focus-project-picker="focusProjectPicker">
      <ProjectPanel v-if="!projectDirectory.selected.value" ref="projectPanel" :directory="projectDirectory" @choose="emit('chooseProject')" />
      <Disclosure v-else v-model:open="projectDetailsOpen" class="project-details" :summary="t('agent.projects.title')">
        <ProjectPanel ref="projectPanel" :directory="projectDirectory" @choose="emit('chooseProject')" @forget="forgetProject" />
      </Disclosure>
      <p v-if="projectDirectory.selected.value && !projectDetailsOpen && projectDirectory.error.value" role="alert">
        {{ t(`agent.projects.error.${projectDirectory.error.value}`) }}
      </p>
    </ProjectWorkPanel>
    <EmptyState v-else-if="showProjects" :title="t('agent.projects.desktop')" />
    <SurfacePanel v-if="showAssistant" variant="raised">
      <EmptyState :title="t('agent.nav.noAssistantSessions')" :description="t('agent.nav.assistantPending')" />
    </SurfacePanel>
    <SurfacePanel v-if="placeholderTitle" variant="raised">
      <EmptyState :title="t('agent.nav.placeholder')" />
    </SurfacePanel>
    <SurfacePanel v-if="showChat && !chat" as="section" variant="glass" class="agent-engine">
      <header class="engine-header"><h2>{{ t('agent.chat.title') }}</h2></header>
      <p role="status" class="engine-detail">{{ t('agent.chat.desktop') }}</p>
    </SurfacePanel>
    <ChatPanel v-if="chat" v-show="showChat" :visible="showChat" :chat="chat" :api="provider" :edit-id="editId" :dirty="dirty"
      :ready="!!info && !choosing && !checking" :checking="checking || choosing" :engine-status="status" :open-external="openExternal" @setup="setup" />
    <SurfacePanel v-show="showSettings" as="section" variant="raised" class="agent-engine" aria-labelledby="engine-title">
      <SectionHeader heading-id="engine-title" :title="t('agent.title')">
        <template #badge>
          <StatusBadge dot :tone="!canCheck ? 'neutral' : checking ? 'pending' : error ? 'warning' : 'success'">
            {{ status }}
          </StatusBadge>
        </template>
      </SectionHeader>
      <p role="status" class="engine-detail">{{ detail }}</p>
      <template v-if="canCheck">
        <dl class="engine-info">
          <dt>{{ t('agent.version') }}</dt>
          <dd>{{ info?.version ?? '—' }}</dd>
          <dt>{{ t('agent.source') }}</dt>
          <dd>{{ info ? t(info.manual ? 'agent.selected' : 'agent.detected') : '—' }}</dd>
          <dt>{{ t('agent.path') }}</dt>
          <dd class="engine-path">{{ info?.path ?? '—' }}</dd>
        </dl>
        <div class="engine-actions">
          <Button v-if="info?.manual || error" class="engine-auto" variant="ghost" size="sm" :disabled="choosing || checking || running" @click="check(true)">
            {{ t('agent.detect') }}
          </Button>
          <Button ref="retryButton" :loading="checking" :disabled="choosing" @click="check()">
            <template #icon><ZhijianIcons.RefreshIcon class="zj-icon" /></template>
            {{ t('agent.retry') }}
          </Button>
          <Button variant="primary" :loading="choosing" :disabled="running" @click="choose">
            <template #icon><ZhijianIcons.FolderOpenIcon class="zj-icon" /></template>
            {{ t(info ? 'agent.change' : 'agent.choose') }}
          </Button>
        </div>
      </template>
      <p v-if="canCheck" class="engine-privacy">{{ t('agent.privacy') }}</p>
    </SurfacePanel>
    <SurfacePanel v-if="provider && error !== 'unsupported'" v-show="showSettings" as="section" variant="raised" class="agent-summary" aria-labelledby="agent-model-title">
      <SectionHeader heading-id="agent-model-title" :title="t('agent.model')"
        :description="target ? [target.name, target.model, target.alias].join(' · ') : t('agent.unconfigured')">
        <template #actions><Button @click="emit('services')">{{ t('agent.services') }}</Button></template>
      </SectionHeader>
    </SurfacePanel>
    <ProviderPanel v-if="provider && error !== 'unsupported'" v-show="showServices" :provider="provider" :cloud="providerCloud" :visible="showServices" :account="account" :session="session"
      :has-chat="!!(chat?.state.turns.length || chat?.state.draft)" @target="updateTarget" />
  </div>
</template>

<style scoped>
.agent-workspace {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 25rem), 1fr));
  align-items: start;
  gap: 20px;
  max-inline-size: 76rem;
}
.agent-workspace:not(.agent-settings) { --zj-panel-padding: clamp(16px, 3vw, 24px); }
.agent-workspace.is-chat {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  block-size: 100%;
  max-inline-size: 60rem;
  margin-inline: auto;
  gap: 0;
}
.agent-settings {
  grid-template-columns: minmax(0, 1fr);
  gap: var(--zj-space-xl);
  min-inline-size: 0;
  max-inline-size: 68rem;
  margin-inline: auto;
}
.agent-workspace > :first-child { grid-column: 1 / -1; }
.agent-settings .agent-engine { display: grid; gap: var(--zj-space-md); }
.engine-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--zj-space-sm);
  justify-content: flex-end;
}
.engine-header h2 {
  margin: 0 4px;
  font-size: 17px;
  font-weight: 400;
}
.engine-detail, .engine-privacy {
  max-inline-size: 42rem;
  margin: 0;
  color: var(--zj-heading-muted);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.engine-header + .engine-detail { margin-block-start: 14px; }
.engine-privacy { font-size: 12px; }
.engine-info {
  display: grid;
  grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
  gap: var(--zj-space-md) var(--zj-space-xl);
  margin: 0;
  padding-block: var(--zj-space-lg);
  border-block: 1px solid var(--zj-border);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.engine-info dt { color: var(--zj-heading-muted); }
.engine-info dd { margin: 0; }
.engine-path { user-select: text; }
.engine-auto { margin-inline-end: auto; }
</style>
