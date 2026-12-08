<script setup lang="ts">
import { Accessibility } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { nextTick, ref, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, Dialog, EmptyState, MessageHost } from '../../ui'
import type { MessageQueue } from '../../ui'
import ProjectColumn from './ProjectColumn.vue'

const dragAccessibility = Accessibility.configure({
  screenReaderInstructions: { draggable: '按空格拾取；项目用左右方向键，待办用上下方向键。再次按空格放下，按 Esc 取消。' },
  announcements: {
    dragstart: ({ operation: { source } }: DragStartEvent) => source?.type === 'project' ? '已拾取项目。' : '已拾取待办。',
    dragover: ({ operation: { target } }: DragOverEvent) => isSortable(target)
      ? `目标位置：第 ${target.index + 1} ${target.type === 'project' ? '列' : '项'}。` : undefined,
    dragend: ({ canceled }: DragEndEvent) => canceled ? '已取消排序。' : '已放下。',
  },
})
const dragPlugins: DragDropProviderProps['plugins'] = defaults =>
  [...defaults.filter(plugin => plugin !== Accessibility), dragAccessibility]
const props = defineProps<{
  projects: readonly TodoProject[]
  archives: readonly TodoProject[]
  busy: boolean
  messages: MessageQueue
  save: (command: ProjectTodoCommand, successText?: string, failureLabel?: string) => Promise<string>
}>()
const emit = defineEmits<{
  add: [projectId: string]
  edit: [project: TodoProject]
  remove: [project: TodoProject]
  openTask: [project: TodoProject, task: ProjectTask]
  returnFocus: []
}>()
const track = useTemplateRef<HTMLElement>('track')
const archiveList = useTemplateRef<HTMLElement>('archiveList')
const archiveOpen = ref(false)

function saveFromList(command: ProjectTodoCommand) {
  return props.save(command, undefined, '未保存')
}

function revealProject(id: string) {
  const element = track.value
  const column = document.getElementById(`project-todos-${id}`)
  if (!element || !column || !element.contains(column)) return
  const next = element.scrollLeft + column.getBoundingClientRect().left - element.getBoundingClientRect().left
  element.scrollTo({ left: next, behavior: 'instant' })
}

async function reorderBoard(event: DragEndEvent) {
  const { source, target } = event.operation
  if (event.canceled || props.busy || !isSortable(source) || !isSortable(target) || source.type !== target.type) return
  const { id, handle } = source
  const { index } = target
  if (typeof id !== 'string' || source.index === index) return
  let command: ProjectTodoCommand
  if (source.type === 'project') command = { type: 'project.reorder', id, index }
  else {
    const { projectId, taskId } = source.data
    if (typeof projectId !== 'string' || typeof taskId !== 'string') return
    command = { type: 'task.reorder', projectId, id: taskId, index }
  }
  const wasFocused = document.activeElement === handle
  const restoreFocus = () => {
    if (wasFocused && handle instanceof HTMLElement && handle.isConnected && document.activeElement === document.body) {
      handle.focus({ preventScroll: true })
    }
  }
  const savingOrder = props.save(command, undefined, '顺序未保存')
  await nextTick()
  restoreFocus()
  if (await savingOrder) {
    await nextTick()
    restoreFocus()
  }
}

function focusTask(projectId: string, taskId: string) {
  const column = document.getElementById(`project-todos-${projectId}`)
  if (!track.value?.contains(column) && !archiveList.value?.contains(column)) return false
  const title = column?.querySelector<HTMLButtonElement>(`[data-task-id="${CSS.escape(taskId)}"] .task-title`)
  if (!title?.getClientRects().length || title.closest('details:not([open])')) return false
  title.focus()
  return true
}

async function focusArchive() {
  await nextTick()
  archiveList.value?.focus({ preventScroll: true })
}

function setArchiveOpen(open: boolean) {
  archiveOpen.value = open
  if (!open && !props.archives.length) void nextTick(() => emit('returnFocus'))
}

defineExpose({ archiveOpen, revealProject, focusTask })
</script>

<template>
  <DragDropProvider :plugins="dragPlugins" @dragEnd="reorderBoard">
    <EmptyState v-if="!projects.length" title="暂无项目" />
    <div v-else ref="track" class="project-track" role="region" aria-label="项目列表" tabindex="0">
      <ProjectColumn v-for="(project, index) in projects" :key="project.id" :project="project" :busy="busy"
        :sort-index="index" :can-reorder="projects.length > 1" :save="saveFromList"
        @add="emit('add', project.id)" @edit="emit('edit', project)" @remove="emit('remove', project)"
        @open-task="emit('openTask', project, $event)" />
    </div>
    <Button v-if="archives.length || archiveOpen" class="archive-trigger" size="sm" variant="ghost" aria-haspopup="dialog"
      @click="setArchiveOpen(true)">归档管理</Button>
    <Dialog v-if="archives.length || archiveOpen" :open="archiveOpen" title="归档管理" size="lg" @update:open="setArchiveOpen">
      <MessageHost v-if="archiveOpen" :queue="messages" />
      <div ref="archiveList" tabindex="-1">
        <EmptyState v-if="!archives.length" title="暂无归档项目" />
        <div v-else class="project-track archive-track" role="region" aria-label="归档项目列表" tabindex="0">
          <ProjectColumn v-for="(project, index) in archives" :key="project.id" :project="project" :busy="busy"
            :sort-index="index" :can-reorder="false" :save="saveFromList" @open-task="emit('openTask', project, $event)" @restored="focusArchive" />
        </div>
      </div>
    </Dialog>
  </DragDropProvider>
</template>

<style scoped>
.project-track {
  --project-track-shadow-space: 18px;
  display: grid;
  flex: 1;
  grid-auto-flow: column;
  grid-auto-columns: min(100%, 20rem);
  grid-template-rows: minmax(0, 1fr);
  gap: 12px;
  min-block-size: 12rem;
  min-inline-size: 0;
  /* 给浮起面板的阴影留出空间，同时保持卡片与页面内容对齐。 */
  margin-inline: -12px;
  padding: 2px 12px var(--project-track-shadow-space);
  overflow: auto hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}
.project-track:not(.archive-track) {
  margin-block-end: calc(-1 * var(--project-track-shadow-space));
}
.project-track:not(.archive-track):has(+ .archive-trigger) { --project-track-shadow-space: 12px; }
.archive-track { block-size: min(24rem, 45dvh); }
.archive-trigger { align-self: flex-end; }
</style>
