<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'

import { t } from '../../localization'
import { Button, EmptyState, SectionHeader, SelectField, StatusBadge, SurfacePanel, ZhijianIcons } from '../../ui'
import { projectDirectoryLabel, type ProjectDirectory } from './project-directory'

const { directory } = defineProps<{ directory: ProjectDirectory }>()
const { catalog, selectedId, busy, snapshot, error, selected, select, load, refresh, choosingDisabled } = directory
const chooseButton = useTemplateRef<InstanceType<typeof Button>>('chooseButton')
const projectOptions = computed(() => catalog.value.projects.map(project => ({ value: project.id, label: projectDirectoryLabel(project.path) })))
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

const emit = defineEmits<{ choose: []; forget: [] }>()

defineExpose({ focusPicker: () => chooseButton.value?.$el.focus() })
</script>

<template>
  <SurfacePanel as="section" variant="raised" class="project-panel" aria-labelledby="agent-project-title">
    <SectionHeader heading-id="agent-project-title" :title="t('agent.projects.title')">
      <template #badge><StatusBadge tone="neutral">{{ t('agent.projects.readOnly') }}</StatusBadge></template>
      <template #actions>
        <Button ref="chooseButton" variant="primary" size="sm" :loading="busy === 'choose'"
          :aria-disabled="choosingDisabled || undefined" @click="emit('choose')">
          <template #icon><ZhijianIcons.FolderOpenIcon class="zj-icon" /></template>
          {{ t('agent.projects.choose') }}
        </Button>
      </template>
    </SectionHeader>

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
            @update:model-value="value => directory.manage({ type: 'setService', serviceId: value || null })" />
        </div>
        <p class="project-path">{{ projectDirectoryLabel(selected.path) }}</p>
        <div class="project-actions">
          <Button size="sm" :loading="busy === 'read'" :aria-disabled="!!busy || undefined"
            @click="!busy && refresh()">{{ t('agent.projects.refresh') }}</Button>
          <Button size="sm" variant="ghost" :disabled="!!busy"
            @click="emit('forget')">{{ t('agent.projects.forget') }}</Button>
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
  </SurfacePanel>
</template>

<style scoped>
.project-panel, .project-changes { display: grid; gap: var(--zj-space-md); min-inline-size: 0; }
.project-panel p { margin: 0; overflow-wrap: anywhere; }
.project-note, .project-changes p { color: var(--zj-muted); font-size: var(--zj-text-control, 13px); }
.project-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--zj-space-md);
}
.project-path { overflow-wrap: anywhere; user-select: text; font-size: var(--zj-text-control, 13px); }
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
