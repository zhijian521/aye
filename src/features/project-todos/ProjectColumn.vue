<script setup lang="ts">
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable'
import { useSortable } from '@dnd-kit/vue/sortable'
import { ChevronRight, Ellipsis, GripVertical, Link2, Pencil, Plus } from '@lucide/vue'
import { computed, nextTick, ref, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, IconButton, InlineNotice, RailFlyout } from '../../ui'
import { planProgress } from './task-planning'

const props = defineProps<{
  project: TodoProject
  busy: boolean
  sortIndex: number
  canReorder: boolean
  save: (command: ProjectTodoCommand) => Promise<string>
  draft?: string
  submitDraft?: (projectId: string) => Promise<{ id?: string; error?: string } | undefined>
}>()
const emit = defineEmits<{ edit: []; 'open-task': [task: ProjectTask]; restored: []; 'update:draft': [title: string | undefined] }>()
const column = useTemplateRef<HTMLElement>('column')
const dragHandle = useTemplateRef<HTMLButtonElement>('dragHandle')
const menuTrigger = useTemplateRef('menuTrigger')
const entry = useTemplateRef<HTMLInputElement>('entry')
const addTrigger = useTemplateRef('addTrigger')
const title = computed({ get: () => props.draft ?? '', set: value => emit('update:draft', value) })
const error = ref('')
const pending = computed(() => props.project.tasks.filter(task => !task.completed))
const completed = computed(() => props.project.tasks.filter(task => task.completed))
const groups = computed(() => [pending.value, completed.value])
const actionItems = [
  { id: 'add-task', label: '快速添加', icon: Plus },
  { id: 'edit-project', label: '编辑项目', icon: Pencil },
]
const actionMenu = computed(() => props.busy ? undefined : {
  title: `项目操作：${props.project.title}`,
  groups: [{ items: actionItems }],
})
const { isDragging, isDropTarget } = useSortable({
  id: () => props.project.id,
  index: () => props.sortIndex,
  element: () => props.project.archived ? null : column.value,
  handle: dragHandle,
  disabled: () => props.busy || !props.canReorder || props.project.archived,
  // 由服务端确认顺序，避免默认插件先改动 DOM。
  plugins: [SortableKeyboardPlugin],
})

async function startAdding() {
  if (props.draft === undefined) title.value = ''
  error.value = ''
  await nextTick()
  entry.value?.focus()
}

async function cancelAdding() {
  emit('update:draft', undefined)
  error.value = ''
  await nextTick()
  addTrigger.value?.$el.focus()
}

async function addTask(event: SubmitEvent) {
  if (props.busy || !title.value.trim()) return
  const input = entry.value
  const active = document.activeElement
  const result = await props.submitDraft?.(props.project.id)
  if (!result || !input?.isConnected) return
  error.value = result.error ?? ''
  await nextTick()
  if (!input.isConnected || (active !== document.activeElement && !(active === event.submitter && document.activeElement === document.body))) return
  if (result.id) {
    const list = column.value?.querySelector('.task-scroll')
    const row = list?.querySelector(`[data-task-id="${CSS.escape(result.id)}"]`)
    if (list && row) list.scrollBy(0, Math.max(0, row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + 8))
  }
  input.focus({ preventScroll: true })
}

async function changeTask(task: ProjectTask, event: MouseEvent) {
  if (props.busy) return
  const control = event.currentTarget
  error.value = await props.save({ type: 'task.complete', projectId: props.project.id, id: task.id, completed: !task.completed })
  await nextTick()
  if (error.value || !(control instanceof HTMLElement) || control.isConnected || document.activeElement !== document.body) return
  const completedList = column.value?.querySelector('details')
  if (!task.completed && !completedList?.open) completedList?.querySelector('summary')?.focus()
  else column.value?.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(task.id)}"] button`)?.focus()
}

function selectAction(id: string) {
  if (props.busy) return
  if (id === 'add-task') void startAdding()
  if (id === 'edit-project') {
    menuTrigger.value?.$el.focus({ preventScroll: true })
    emit('edit')
  }
}

async function restoreProject() {
  if (props.busy) return
  error.value = await props.save({ type: 'project.archive', id: props.project.id, archived: false })
  if (!error.value) emit('restored')
}
</script>

<template>
  <article :id="`project-todos-${project.id}`" ref="column" class="project-column"
    :class="{ 'is-dragging': isDragging, 'is-drop-target': isDropTarget && !isDragging }" :aria-labelledby="`project-title-${project.id}`">
    <header class="column-heading">
      <div class="column-copy">
        <h2 :id="`project-title-${project.id}`">{{ project.title }}</h2>
        <span class="column-progress">{{ completed.length }}/{{ project.tasks.length }} 项已完成</span>
      </div>
      <div v-if="!project.archived" class="column-actions">
        <button ref="dragHandle" class="drag-handle" type="button" :aria-disabled="busy || !canReorder"
          :aria-label="`拖动排序：${project.title}`" aria-keyshortcuts="Space Enter"
          title="按空格拾取，使用左右方向键移动，再按空格放下">
          <GripVertical class="zj-icon" aria-hidden="true" />
        </button>
        <RailFlyout :menu="actionMenu" @select="selectAction">
          <template #default="{ triggerAttrs, openMenu }">
            <IconButton ref="menuTrigger" v-bind="triggerAttrs" :icon="Ellipsis" size="sm"
              :label="`项目操作：${project.title}`" :disabled="busy" @click="openMenu" />
          </template>
        </RailFlyout>
      </div>
    </header>
    <div class="task-scroll">
      <p v-if="!project.tasks.length" class="column-empty">暂无任务</p>
      <template v-for="(tasks, index) in groups" :key="index">
        <component :is="index === 0 ? 'div' : 'details'" v-if="index === 0 || tasks.length > 0" class="task-group">
          <summary v-if="index === 1">
            <ChevronRight class="zj-icon" aria-hidden="true" />已完成 {{ tasks.length }} 项
          </summary>
          <ul v-if="tasks.length" class="task-list">
            <li v-for="task in tasks" :key="task.id" :data-task-id="task.id" class="task-row" :class="{ 'is-completed': task.completed }">
              <Checkbox v-if="!project.archived" class="task-check" label="" :model-value="task.completed"
                :aria-label="`${task.completed ? '恢复' : '完成'}任务：${task.title}`"
                :aria-disabled="busy" @click.prevent="changeTask(task, $event)" />
              <button class="task-title" type="button" aria-haspopup="dialog" :aria-disabled="busy" @click="!busy && emit('open-task', task)">
                {{ task.title }}
              </button>
              <div v-if="task.plan || task.dueDate" class="task-meta">
                <span v-if="task.plan?.checklist.length" :aria-label="`检查项 ${planProgress(task)}`">{{ planProgress(task) }}</span>
                <time v-if="task.plan?.date" :datetime="task.plan.date">计划 {{ task.plan.date }}</time>
                <time v-if="task.dueDate" :datetime="task.dueDate">{{ task.dueDate }}</time>
                <span v-if="task.plan?.link" class="task-link-icon" role="img" aria-label="有链接"><Link2 class="zj-icon" aria-hidden="true" /></span>
              </div>
            </li>
          </ul>
        </component>
      </template>
    </div>
    <footer class="column-footer">
      <InlineNotice v-if="error" role="alert" tone="warning">未保存 · {{ error }}</InlineNotice>
      <Button v-if="project.archived" variant="secondary" size="sm" :aria-disabled="busy" @click="restoreProject">
        恢复项目
      </Button>
      <form v-else-if="draft !== undefined" class="task-entry" @submit.prevent="addTask" @keydown.esc.prevent.stop="!busy && cancelAdding()">
        <input ref="entry" v-model="title" class="zj-field-control" maxlength="80" placeholder="输入标题，回车添加"
          aria-label="新任务标题" :readonly="busy" required />
        <Button size="sm" variant="primary" type="submit" :disabled="!title.trim()" :aria-disabled="busy">添加</Button>
        <Button size="sm" variant="ghost" :aria-disabled="busy" @click="!busy && cancelAdding()">取消</Button>
      </form>
      <Button v-else ref="addTrigger" class="add-task" variant="outline" size="sm" outline-style="dashed"
        :aria-disabled="busy" @click="!busy && startAdding()">
        <template #icon><Plus class="zj-icon" aria-hidden="true" /></template>
        添加任务
      </Button>
    </footer>
  </article>
</template>

<style scoped>
.project-column {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  min-inline-size: 0;
  min-block-size: 0;
  overflow: hidden;
  border: 1px solid var(--zj-border);
  border-radius: 12px;
  background: var(--zj-panel, #d0d0d05e);
  box-shadow: inset 0 1px #fff4;
}
.project-column.is-dragging { box-shadow: inset 0 1px #fff4, 0 6px 18px #23232338; }
.project-column.is-drop-target { border-color: var(--zj-muted, #535353); }
.column-heading {
  display: flex;
  align-items: start;
  justify-content: space-between;
  gap: 4px;
  padding: 13px 10px 10px 12px;
  border-block-end: 1px solid var(--zj-border);
}
.column-copy { min-inline-size: 0; }
.column-copy h2 { margin: 0 0 4px; font-size: 15px; font-weight: 400; overflow-wrap: anywhere; }
.column-progress { font-size: 11px; color: var(--zj-muted, #383838); }
.column-actions { display: flex; align-items: center; }
.column-actions :deep(button[aria-disabled='true']) { opacity: .45; }
.drag-handle {
  display: grid;
  place-items: center;
  inline-size: var(--zj-control-height-sm, 28px);
  block-size: var(--zj-control-height-sm, 28px);
  padding: 0;
  border: 0;
  border-radius: var(--zj-radius, 10px);
  color: inherit;
  background: transparent;
  cursor: grab;
  touch-action: none;
}
.drag-handle[aria-disabled='true'] { cursor: default; }
.drag-handle:hover:not([aria-disabled='true']) { background: var(--zj-control-track); }
.is-dragging .drag-handle { cursor: grabbing; }
.task-scroll { overflow: hidden auto; overscroll-behavior-y: contain; scrollbar-width: thin; padding: 10px; }
.column-empty { margin: 4px 2px; color: var(--zj-muted, #383838); font-size: 12px; }
.task-group + details { margin-block-start: 8px; }
.task-group summary {
  display: flex;
  align-items: center;
  gap: 5px;
  border-radius: 6px;
  padding: 5px 3px;
  font-size: 12px;
  cursor: pointer;
}
.task-group summary::-webkit-details-marker { display: none; }
.task-group summary .zj-icon { inline-size: 14px; block-size: 14px; }
.task-group[open] summary .zj-icon { rotate: 90deg; }
.task-list { display: grid; gap: 5px; margin: 0; padding: 0; list-style: none; }
details .task-list { margin-block-start: 5px; }
.task-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: 2px 7px;
  min-block-size: 36px;
  padding: 6px 8px;
  border: 1px solid var(--zj-border);
  border-radius: 7px;
  background: #ffffff34;
}
.task-row:not(:has(.task-check)) { grid-template-columns: minmax(0, 1fr); }
.task-check { align-self: center; }
.task-check :deep(span:last-child) { display: none; }
.task-title {
  display: block;
  align-self: center;
  min-inline-size: 0;
  padding: 2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-size: 13px;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.task-title:hover { text-decoration: underline; }
.task-row.is-completed .task-title { color: var(--zj-muted, #383838); text-decoration: line-through; }
.task-meta { grid-column: -2 / -1; display: flex; flex-wrap: wrap; gap: 4px 8px; padding-inline: 2px; color: var(--zj-muted, #383838); font-size: 11px; font-variant-numeric: tabular-nums; }
.task-link-icon { display: inline-flex; align-items: center; --zj-icon-size: 12px; }
.column-footer { display: grid; gap: 6px; padding: 8px 10px 10px; }
.task-entry { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
.task-entry input { flex: 1 0 8rem; min-inline-size: 0; max-inline-size: 100%; }
</style>
