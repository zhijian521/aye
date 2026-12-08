<script setup lang="ts">
import { RestrictToVerticalAxis } from '@dnd-kit/abstract/modifiers'
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable'
import { useSortable } from '@dnd-kit/vue/sortable'
import { GripVertical, Link2 } from '@lucide/vue'
import { computed, nextTick, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand } from '../../contracts/project-todos'
import { Checkbox, SurfacePanel } from '../../ui'
import { planProgress } from './task-planning'

const props = defineProps<{
  task: ProjectTask
  projectId: string
  index: number
  archived: boolean
  busy: boolean
  canReorder: boolean
  save: (command: ProjectTodoCommand) => Promise<string>
}>()
const emit = defineEmits<{ open: [] }>()
const row = useTemplateRef<InstanceType<typeof SurfacePanel>>('row')
const rowElement = computed<HTMLLIElement | undefined>(() => row.value?.$el)
const handle = useTemplateRef<HTMLButtonElement>('handle')
const group = computed(() => `tasks:${props.projectId}:${props.task.completed}`)
const sortable = useSortable({
  id: () => `task:${props.projectId}:${props.task.id}`,
  group,
  type: group,
  accept: group,
  index: () => props.index,
  element: () => props.archived || !props.canReorder ? null : rowElement.value,
  handle,
  data: () => ({ projectId: props.projectId, taskId: props.task.id }),
  disabled: () => props.archived || props.busy || !props.canReorder,
  modifiers: [RestrictToVerticalAxis],
  plugins: [SortableKeyboardPlugin],
})
const { isDragging, isDropTarget } = sortable

async function changeCompletion(event: MouseEvent) {
  if (props.busy) return
  const list = rowElement.value?.closest('.task-scroll')
  const { id, completed } = props.task
  const wasFocused = event.currentTarget === document.activeElement
  function restoreFocus() {
    if (!wasFocused || document.activeElement !== document.body || !list?.isConnected) return
    const next = list.querySelector(`[data-task-id="${CSS.escape(id)}"]`)
    const details = next?.closest('details')
    const target = details && !details.open ? details.querySelector('summary') : next?.querySelector('.task-title')
    if (target instanceof HTMLElement) target.focus()
  }
  const saving = props.save({ type: 'task.complete', projectId: props.projectId, id, completed: !completed })
  await nextTick()
  restoreFocus()
  await saving
  await nextTick()
  restoreFocus()
}
</script>

<template>
  <SurfacePanel ref="row" as="li" variant="glass" :data-task-id="task.id" class="task-row"
    :class="{ 'is-completed': task.completed, 'is-dragging': isDragging, 'is-drop-target': isDropTarget && !isDragging, 'is-archived': archived }">
    <Checkbox v-if="!archived" class="task-check" label="" :model-value="task.completed"
      :aria-label="`${task.completed ? '恢复' : '完成'}任务：${task.title}`"
      :aria-disabled="busy" @click.prevent="changeCompletion" />
    <button class="task-title" type="button" aria-haspopup="dialog" :aria-disabled="busy" @click="!busy && emit('open')">{{ task.title }}</button>
    <button v-if="!archived && canReorder" ref="handle" class="task-drag" type="button" :aria-disabled="busy"
      :aria-label="`拖动待办：${task.title}`" aria-keyshortcuts="Space Enter" title="拖动排序，或用空格和上下方向键">
      <GripVertical class="zj-icon" aria-hidden="true" />
    </button>
    <div v-if="task.plan || task.dueDate || task.completedOn" class="task-meta">
      <span v-if="task.plan?.checklist.length" :aria-label="`检查项 ${planProgress(task)}`">{{ planProgress(task) }}</span>
      <time v-if="task.completedOn" :datetime="task.completedOn">完成于 {{ task.completedOn }}</time>
      <time v-if="task.plan?.date" :datetime="task.plan.date">计划 {{ task.plan.date }}</time>
      <time v-if="task.dueDate" :datetime="task.dueDate">{{ task.dueDate }}</time>
      <span v-if="task.plan?.link" class="task-link-icon" role="img" aria-label="有链接"><Link2 class="zj-icon" aria-hidden="true" /></span>
    </div>
  </SurfacePanel>
</template>

<style scoped>
.task-row {
  --zj-panel-padding: 7px 8px;
  --zj-panel-radius: var(--zj-control-radius-inner);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 2px 7px;
  min-block-size: 36px;
}
.task-row.is-archived { grid-template-columns: minmax(0, 1fr); }
.task-row.is-glass.is-dragging {
  border-color: transparent;
  --zj-panel-background: #d0d1d0;
  box-shadow: inset 0 1px #fff5, 0 4px 9px -2px #23232345;
}
.task-row.is-glass.is-drop-target {
  --zj-panel-background: var(--zj-control-track);
  box-shadow: inset 0 3px 5px -4px #27292766;
}
.task-check { margin-block-start: 1px; }
.task-check :deep(span:last-child) { display: none; }
.task-title {
  display: block;
  min-inline-size: 0;
  padding: 0 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  line-height: 21px;
  text-align: start;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.task-title:hover { text-decoration: underline; }
.is-completed .task-title { color: var(--zj-muted, #383838); text-decoration: line-through; }
.task-drag {
  display: grid;
  place-items: center;
  inline-size: 24px;
  block-size: 24px;
  margin-block: -1px -2px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--zj-muted, #626463);
  cursor: grab;
  touch-action: none;
}
.task-drag:hover,
.is-drop-target .task-drag { background: var(--zj-control-track); color: var(--zj-ink); }
.is-dragging .task-drag { cursor: grabbing; }
.task-meta { grid-column: 2 / -1; display: flex; flex-wrap: wrap; gap: 4px 8px; padding-inline: 2px; color: var(--zj-muted, #383838); font-size: 11px; font-variant-numeric: tabular-nums; }
.is-archived .task-meta { grid-column: 1; }
.task-link-icon { display: inline-flex; align-items: center; }
.task-link-icon .zj-icon { inline-size: 12px; block-size: 12px; }
</style>
