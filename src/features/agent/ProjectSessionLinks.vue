<script setup lang="ts">
import { computed, reactive, ref, useTemplateRef, watch } from 'vue'

import { t } from '../../localization'
import { activeWork } from '../../contracts/agent-projects'
import { ConfirmDialog, IconButton, ZhijianIcons } from '../../ui'
import { projectDirectoryLabel, type ProjectDirectory } from './project-directory'
import type { ProjectWorkState } from './project-work'
import SessionContextMenu from './SessionContextMenu.vue'
import SessionLinks from './SessionLinks.vue'

const { directory, work, active, session } = defineProps<{ directory: ProjectDirectory; work: ProjectWorkState; active: boolean; session: number }>()
const emit = defineEmits<{ newTask: [projectId: string]; openTask: [taskId: string, projectId: string] }>()
const menu = useTemplateRef('menu')
const pending = ref<{ id: string; action: string }>()
const touched = ref<'clear' | 'directory'>()
const collapsed = reactive(new Set<string>())
const groups = computed(() => {
  const projects = new Map(directory.catalog.value.projects.map(project => [
    project.id, { id: project.id, path: project.path, saved: true, pinned: project.pinned, items: [] as { id: string; title: string; status: string; running: boolean }[] },
  ]))
  for (const task of work.works.value) {
    const group = projects.get(task.projectId) ?? { id: task.projectId, path: task.directory, saved: false, pinned: false, items: [] }
    group.items.push({ id: task.id, title: task.objective, status: t(`agent.work.status.${task.status}`), running: activeWork(task.status) })
    projects.set(group.id, group)
  }
  return [...projects.values()].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)).map(group => {
    const path = projectDirectoryLabel(group.path)
    return { ...group, path, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path }
  })
})

const target = computed(() => groups.value.find(group => group.id === pending.value?.id))
const busy = computed(() => directory.busy.value === 'manage' || work.submitting.value)
const failure = computed(() => {
  if (touched.value === 'clear' && work.error.value) return t(`agent.work.error.${work.error.value}`)
  if (touched.value === 'directory' && directory.error.value) return t(`agent.projects.error.${directory.error.value}`)
  return ''
})

watch(() => session, () => {
  menu.value?.close()
  pending.value = touched.value = undefined
  collapsed.clear()
}, { flush: 'sync' })

function openMenu(event: MouseEvent | KeyboardEvent, group: typeof groups.value[number]) {
  const locked = busy.value || group.items.some(item => item.running)
  void menu.value?.show(event, group.id, [
    ...(group.saved ? [
      { id: group.pinned ? 'unpin' : 'pin', label: t(group.pinned ? 'agent.nav.unpin' : 'agent.nav.pin'), disabled: !!directory.busy.value },
      { id: 'openFolder', label: t('agent.projects.openFolder'), disabled: directory.choosingDisabled.value },
      { id: 'forget', label: t('agent.projects.forget'), disabled: locked || !!directory.busy.value },
    ] : []),
    { id: 'clear', label: t('agent.nav.clearWork'), disabled: locked || !group.items.length },
  ])
}

function choose(id: string, action: string) {
  if (action === 'pin' || action === 'unpin') {
    touched.value = 'directory'
    void directory.manage({ type: action }, id)
  } else if (action === 'openFolder') {
    touched.value = 'directory'
    void directory.openFolder(id)
  } else if (action === 'forget' || action === 'clear') {
    pending.value = { id, action }
  }
}

async function confirm() {
  const group = target.value
  const operation = pending.value
  if (!group || !operation || busy.value || group.items.some(item => item.running)) return
  const current = session
  if (operation.action === 'forget') {
    touched.value = 'directory'
    await directory.manage({ type: 'forget' }, group.id)
  } else {
    touched.value = 'clear'
    await work.clear(group.id)
  }
  if (current === session) pending.value = undefined
}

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
        <button type="button" class="project-folder" :aria-expanded="!collapsed.has(group.id)" :title="group.path"
          @click="toggle(group.id)" @contextmenu="openMenu($event, group)" @keydown="openMenu($event, group)">
          <ZhijianIcons.FolderIcon class="zj-icon" aria-hidden="true" />
          <span>{{ group.name }}</span>
          <ZhijianIcons.MapPinIcon v-if="group.pinned" class="zj-icon" :title="t('agent.nav.pinned')" aria-hidden="true" />
        </button>
        <div class="agent-sidebar-actions">
          <IconButton v-if="group.saved" size="sm" :icon="ZhijianIcons.PlusIcon" :disabled="directory.choosingDisabled.value"
            :label="t('agent.nav.newProjectTask', { project: group.name })" :title="t('agent.nav.newProjectTask', { project: group.name })"
            @click="startTask(group.id)" />
          <IconButton size="sm" :icon="ZhijianIcons.MoreHorizontalIcon" :label="t('agent.nav.moreItem', { title: group.name })"
            :title="t('agent.nav.more')" aria-haspopup="menu" :aria-expanded="menu?.openedId === group.id" @click="openMenu($event, group)" />
        </div>
      </div>
      <SessionLinks v-if="!collapsed.has(group.id)" :label="group.name" :items="group.items"
        :empty="t('agent.nav.noProjectTasks')" :selected="active ? work.selectedId.value : undefined"
        @select="emit('openTask', $event, group.id)" />
    </li>
  </ul>
  <SessionContextMenu ref="menu" @choose="choose" />
  <p v-if="failure" class="project-empty" role="alert">{{ failure }}</p>
  <ConfirmDialog v-if="pending && target" :open="true" :busy="busy"
    :title="t(pending.action === 'clear' ? 'agent.nav.clearWork' : 'agent.projects.forget')"
    :description="t(pending.action === 'clear' ? 'agent.nav.clearWorkHint' : 'agent.nav.forgetProjectHint', { name: target.name })"
    :confirm-label="t(pending.action === 'clear' ? 'agent.nav.clearWork' : 'agent.projects.forget')"
    :cancel-label="t('common.cancel')" :close-label="t('common.closeDialog')"
    @update:open="pending = undefined" @confirm="confirm" />
</template>

<style scoped>
.project-links { display: grid; gap: 2px; min-inline-size: 0; margin: 2px 0 6px; padding-inline-start: 12px; list-style: none; }
.project-links > li { min-inline-size: 0; }
.project-row { display: flex; align-items: center; min-inline-size: 0; border-radius: var(--zj-radius); }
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
  font-size: var(--zj-text-caption, 12px);
  font-weight: 400;
}
.project-row:is(:hover, :has(.project-folder:focus-visible), :has(.agent-sidebar-actions [aria-expanded='true'])) { background: var(--zj-panel-quiet-background); }
.project-folder span { flex: 1; min-inline-size: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.project-folder .zj-icon { flex: none; inline-size: 14px; block-size: 14px; }
.project-empty { padding: 6px; color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
</style>
