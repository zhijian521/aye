<script setup lang="ts">
import { computed, reactive } from 'vue'

import { t } from '../../localization'
import { IconButton, ZhijianIcons } from '../../ui'
import { projectDirectoryLabel, type ProjectDirectory } from './project-directory'
import type { ProjectWorkState } from './project-work'
import SessionLinks from './SessionLinks.vue'

const { directory, work, active } = defineProps<{ directory: ProjectDirectory; work: ProjectWorkState; active: boolean }>()
const emit = defineEmits<{ newTask: [projectId: string]; openTask: [taskId: string, projectId: string] }>()
const collapsed = reactive(new Set<string>())
const groups = computed(() => {
  const projects = new Map(directory.catalog.value.projects.map(project => [
    project.id, { id: project.id, path: project.path, saved: true, items: [] as { id: string; title: string; status: string }[] },
  ]))
  for (const task of work.works.value) {
    const group = projects.get(task.projectId) ?? { id: task.projectId, path: task.directory, saved: false, items: [] }
    group.items.push({ id: task.id, title: task.objective, status: t(`agent.work.status.${task.status}`) })
    projects.set(group.id, group)
  }
  return [...projects.values()].map(group => {
    const path = projectDirectoryLabel(group.path)
    return { ...group, path, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path }
  })
})

function toggle(id: string) {
  if (collapsed.has(id)) collapsed.delete(id)
  else collapsed.add(id)
}

function startTask(id: string) {
  collapsed.delete(id)
  emit('newTask', id)
}
</script>

<template>
  <ul class="project-links" :aria-label="t('agent.work.history')">
    <li v-if="!groups.length" class="project-empty">
      {{ t(directory.busy.value === 'list' ? 'agent.projects.loading' : 'agent.projects.empty') }}
    </li>
    <li v-for="group in groups" :key="group.id">
      <div class="project-row">
        <button type="button" class="project-folder" :aria-expanded="!collapsed.has(group.id)" :title="group.path" @click="toggle(group.id)">
          <ZhijianIcons.FolderIcon class="zj-icon" aria-hidden="true" />
          <span>{{ group.name }}</span>
          <ZhijianIcons.ChevronRightIcon class="zj-icon project-chevron" aria-hidden="true" />
        </button>
        <IconButton v-if="group.saved" size="sm" :icon="ZhijianIcons.PlusIcon" :disabled="directory.choosingDisabled.value"
          :label="t('agent.nav.newProjectTask', { project: group.name })" :title="t('agent.nav.newProjectTask', { project: group.name })"
          @click="startTask(group.id)" />
      </div>
      <SessionLinks v-if="!collapsed.has(group.id)" :label="group.name" :items="group.items"
        :empty="t('agent.nav.noProjectTasks')" :selected="active ? work.selectedId.value : undefined"
        @select="emit('openTask', $event, group.id)" />
    </li>
  </ul>
</template>

<style scoped>
.project-links { display: grid; gap: 2px; min-inline-size: 0; margin: 2px 0 6px; padding-inline-start: 12px; list-style: none; }
.project-row { display: flex; align-items: center; min-inline-size: 0; }
.project-folder {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
  min-block-size: 30px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--zj-radius);
  color: var(--zj-ink);
  background: transparent;
  text-align: start;
  font-size: 12px;
  font-weight: 400;
}
.project-folder:hover { background: var(--zj-panel-quiet-background); }
.project-folder span { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.project-folder .zj-icon { flex: none; inline-size: 14px; block-size: 14px; }
.project-folder[aria-expanded='true'] .project-chevron { rotate: 90deg; }
.project-empty { padding: 6px; color: var(--zj-muted); font-size: 12px; }
</style>
