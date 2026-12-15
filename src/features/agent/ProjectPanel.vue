<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'

import { projectError, type AgentProjects, type ProjectAction, type ProjectCatalog, type ProjectSnapshot } from '../../contracts/agent-projects'
import type { AgentAccount } from '../../contracts/agent-provider'
import { t } from '../../localization'
import { Button, EmptyState, SectionHeader, SelectField, StatusBadge, SurfacePanel, ZhijianIcons } from '../../ui'
import ProjectWorkPanel from './ProjectWorkPanel.vue'

const props = defineProps<{ api?: AgentProjects; account: AgentAccount | null; session: number }>()
const catalog = ref<ProjectCatalog>({ projects: [], services: [] })
const selectedId = ref('')
const busy = ref<'list' | 'choose' | 'read' | 'manage'>()
const snapshot = ref<ProjectSnapshot>()
const error = ref<ReturnType<typeof projectError>>()
const chooseButton = useTemplateRef<InstanceType<typeof Button>>('chooseButton')
let request = 0

function displayPath(path: string) {
  return path.startsWith('\\\\?\\') ? path.slice(4) : path
}

const selected = computed(() => catalog.value.projects.find(project => project.id === selectedId.value))
const projectOptions = computed(() => catalog.value.projects.map(project => ({ value: project.id, label: displayPath(project.path) })))
const serviceOptions = computed(() => {
  const options = [{ value: '', label: t('agent.projects.useDefault'), disabled: false }]
  for (const service of catalog.value.services) {
    options.push({ value: service.id, label: service.name, disabled: !service.enabled })
  }
  const saved = selected.value?.serviceId
  if (saved && !options.some(option => option.value === saved)) {
    options.push({ value: saved, label: t('agent.projects.unavailableService'), disabled: true })
  }
  return options
})

async function operate<T>(kind: NonNullable<typeof busy.value>, work: () => Promise<T>, apply: (result: T) => void) {
  const current = ++request
  busy.value = kind
  error.value = undefined
  try {
    const result = await work()
    if (current === request) apply(result)
  } catch (reason) {
    if (current === request) error.value = projectError(reason)
  } finally {
    if (current === request) busy.value = undefined
  }
}

function refresh() {
  const api = props.api
  const projectId = selectedId.value
  if (!api || !projectId) return
  snapshot.value = undefined
  return operate('read', () => api.read(props.account, projectId), result => { snapshot.value = result })
}

function select(projectId: string) {
  selectedId.value = projectId
  snapshot.value = undefined
  if (projectId) void refresh()
}

function load() {
  const api = props.api
  if (!api) return
  return operate('list', () => api.list(props.account), result => {
    catalog.value = result
    select(result.projects[0]?.id ?? '')
  })
}

async function choose() {
  const api = props.api
  if (!api || busy.value) return
  const account = props.account
  await operate('choose', () => api.choose(account), project => {
    if (!project) return
    const others = catalog.value.projects.filter(item => item.id !== project.id)
    catalog.value = { ...catalog.value, projects: [project, ...others] }
    select(project.id)
  })
}

async function manage(action: ProjectAction) {
  const api = props.api
  const projectId = selectedId.value
  if (!api || !projectId || busy.value) return
  let focusRequest: number | undefined
  await operate('manage', () => api.manage(props.account, projectId, action), result => {
    catalog.value = result
    if (action.type === 'forget') {
      select(result.projects[0]?.id ?? '')
      focusRequest = request
    }
  })
  if (focusRequest !== undefined) {
    await nextTick()
    if (focusRequest === request) chooseButton.value?.$el.focus({ preventScroll: true })
  }
}

watch([() => props.api, () => props.session, () => props.account?.origin, () => props.account?.userId], () => {
  ++request
  catalog.value = { projects: [], services: [] }
  selectedId.value = ''
  snapshot.value = undefined
  error.value = undefined
  busy.value = undefined
  void load()
}, { immediate: true, flush: 'sync' })

onBeforeUnmount(() => { ++request })
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="project-panel" aria-labelledby="agent-project-title">
    <SectionHeader heading-id="agent-project-title" :title="t('agent.projects.title')">
      <template v-if="api" #badge><StatusBadge tone="neutral">{{ t('agent.projects.readOnly') }}</StatusBadge></template>
      <template v-if="api" #actions>
        <Button ref="chooseButton" variant="primary" size="sm" :loading="busy === 'choose'"
          :aria-disabled="!!busy || undefined" @click="choose">
          <template #icon><ZhijianIcons.FolderOpenIcon class="zj-icon" /></template>
          {{ t('agent.projects.choose') }}
        </Button>
      </template>
    </SectionHeader>

    <EmptyState v-if="!api" :title="t('agent.projects.desktop')" />
    <template v-else>
      <p class="project-note">{{ t('agent.projects.scope') }}</p>
      <p v-if="busy === 'list'" class="project-note" role="status">{{ t('agent.projects.loading') }}</p>
      <div v-if="error" class="project-actions">
        <p role="alert">{{ t(`agent.projects.error.${error}`) }}</p>
        <Button v-if="!catalog.projects.length && !busy" size="sm" @click="load">{{ t('agent.reload') }}</Button>
      </div>
      <EmptyState v-else-if="!busy && !catalog.projects.length" :title="t('agent.projects.empty')" />

      <template v-if="selected">
        <div class="project-options">
          <SelectField v-if="catalog.projects.length > 1" :model-value="selectedId" :label="t('agent.projects.savedProjects')"
            :options="projectOptions" :disabled="!!busy" truncate @update:model-value="select" />
          <SelectField :model-value="selected.serviceId ?? ''" :label="t('agent.projects.defaultService')" :options="serviceOptions"
            :disabled="!!busy || (!catalog.services.length && !selected.serviceId)" truncate
            @update:model-value="value => manage({ type: 'setService', serviceId: value || null })" />
        </div>
        <p class="project-path">{{ displayPath(selected.path) }}</p>
        <div class="project-actions">
          <Button size="sm" :loading="busy === 'read'" :aria-disabled="!!busy || undefined"
            @click="!busy && refresh()">{{ t('agent.projects.refresh') }}</Button>
          <Button size="sm" variant="ghost" :disabled="!!busy"
            @click="manage({ type: 'forget' })">{{ t('agent.projects.forget') }}</Button>
        </div>
        <section aria-labelledby="agent-project-changes" class="project-changes" :aria-busy="busy === 'read'">
          <SectionHeader heading-id="agent-project-changes" :title="t('agent.projects.changes')" as="h3" />
          <p v-if="busy === 'read'" role="status">{{ t('agent.projects.reading') }}</p>
          <p v-else-if="snapshot?.state === 'unavailable'" role="status">{{ t(`agent.projects.status.${snapshot.reason}`) }}</p>
          <template v-else-if="snapshot?.state === 'changes'">
            <p v-if="!snapshot.changes.length" role="status">{{ t('agent.projects.clean') }}</p>
            <ul v-else class="project-files">
              <li v-for="file in snapshot.changes" :key="file.path">
                <span class="project-path">{{ file.path }}</span>
                <span class="project-file-status">
                  <StatusBadge v-if="file.staged" tone="neutral">{{ t('agent.projects.staged') }}</StatusBadge>
                  <StatusBadge v-if="file.working" tone="pending">{{ t('agent.projects.working') }}</StatusBadge>
                  <StatusBadge v-if="file.untracked" tone="neutral">{{ t('agent.projects.untracked') }}</StatusBadge>
                </span>
              </li>
            </ul>
            <p v-if="snapshot.truncated">{{ t('agent.projects.truncated', { count: snapshot.changes.length }) }}</p>
          </template>
        </section>
      </template>
    </template>
  </SurfacePanel>
  <ProjectWorkPanel v-if="api" :api="api" :account="account" :session="session" :project="selected" />
</template>

<style scoped>
.project-panel, .project-changes { display: grid; gap: var(--zj-space-md); min-inline-size: 0; }
.project-panel p { margin: 0; overflow-wrap: anywhere; }
.project-note, .project-changes p { color: var(--zj-muted); font-size: 13px; }
.project-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--zj-space-md);
}
.project-path { overflow-wrap: anywhere; user-select: text; font-size: 13px; }
.project-actions, .project-file-status { display: flex; flex-wrap: wrap; align-items: center; gap: var(--zj-space-sm); }
.project-changes { padding-block-start: var(--zj-space-md); border-top: 1px solid var(--zj-border); }
.project-files {
  display: grid;
  max-block-size: 18rem;
  overflow: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}
.project-files li {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--zj-space-xs) var(--zj-space-md);
  padding-block: var(--zj-space-xs);
}
</style>
