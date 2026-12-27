<script setup lang="ts">
import ReminderTime from '../../shared/ReminderTime.vue'
import { t } from '../../localization'
import { RestrictToVerticalAxis } from '@dnd-kit/abstract/modifiers'
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable'
import { useSortable } from '@dnd-kit/vue/sortable'
import { LinkIcon } from '../../ui/icons'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import type { ProjectTask, ProjectTodoCommand } from '../../contracts/project-todos'
import { Checkbox, SurfacePanel } from '../../ui'
import TaskDates from './TaskDates.vue'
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
const group = computed(() => `tasks:${props.projectId}:${props.task.completed}`)
const sortable = useSortable({
    id: () => `task:${props.projectId}:${props.task.id}`,
    group,
    type: group,
    accept: group,
    index: () => props.index,
    element: () => (props.archived || !props.canReorder ? null : rowElement.value),
    data: () => ({ projectId: props.projectId, taskId: props.task.id }),
    disabled: () => props.archived || props.busy || !props.canReorder,
    modifiers: [RestrictToVerticalAxis],
    plugins: [SortableKeyboardPlugin],
})
const { isDragging, isDropTarget } = sortable
// 长按拖动结束后松手会产生一次点击：拖动刚结束时短暂忽略，由标题和勾选框自行判断。
// 不在行上挂捕获监听，避免影响子按钮自身的 Vue 事件处理。
const justDragged = ref(false)
watch(isDragging, (dragging) => {
    if (dragging) justDragged.value = true
    else
        setTimeout(() => {
            justDragged.value = false
        })
})
function openTitle() {
    if (!props.busy && !justDragged.value) emit('open')
}

async function changeCompletion(event: MouseEvent) {
    if (props.busy || justDragged.value) return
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
    <SurfacePanel
        ref="row"
        as="li"
        role="listitem"
        variant="glass"
        :data-task-id="task.id"
        class="task-row"
        :class="{
            'is-completed': task.completed,
            'is-dragging': isDragging,
            'is-drop-target': isDropTarget && !isDragging,
            'is-archived': archived,
            'is-draggable': !archived && canReorder,
        }"
        :aria-roledescription="!archived && canReorder ? t('todos.draggable') : undefined"
    >
        <Checkbox
            v-if="!archived"
            class="task-check"
            label=""
            :model-value="task.completed"
            :aria-label="t(task.completed ? 'todos.reopenLabel' : 'todos.completeLabel', { title: task.title })"
            :aria-disabled="busy"
            @click.prevent="changeCompletion"
        />
        <button class="task-title" type="button" aria-haspopup="dialog" :aria-disabled="busy" @click="openTitle">
            {{ task.title }}<ReminderTime v-if="!task.completed" :id="task.id" :due-date="task.dueDate" />
        </button>
        <div v-if="task.plan || task.dueDate || task.completedOn" class="task-meta">
            <span
                v-if="task.plan?.checklist.length"
                :aria-label="t('todos.checklistProgress', { progress: planProgress(task) ?? '' })"
                >{{ planProgress(task) }}</span
            >
            <TaskDates :task="task" />
            <span v-if="task.plan?.link" class="task-link-icon" role="img" :aria-label="t('todos.hasLink')"
                ><LinkIcon class="zj-icon" aria-hidden="true"
            /></span>
        </div>
    </SurfacePanel>
</template>

<style scoped>
.task-row {
    --zj-panel-padding: 7px 8px;
    --zj-panel-radius: var(--zj-control-radius-inner);
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    gap: 2px 7px;
    min-block-size: 36px;
}
.task-row.is-archived {
    grid-template-columns: minmax(0, 1fr);
}
.task-row.is-glass.is-dragging {
    border-color: transparent;
    --zj-panel-background: var(--zj-drag-item-surface);
    box-shadow: var(--zj-drag-shadow);
}
.task-row.is-glass.is-drop-target {
    --zj-panel-background: var(--zj-control-track);
    box-shadow: var(--zj-drop-shadow);
}
.task-check {
    margin-block-start: 1px;
}
.task-check :deep(span:last-child) {
    display: none;
}
.task-title {
    display: block;
    min-inline-size: 0;
    padding: 0 2px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font-size: var(--zj-text-control, 13px);
    line-height: 21px;
    text-align: start;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    cursor: pointer;
}
.task-title:hover {
    text-decoration: underline;
}
.is-completed .task-title {
    color: var(--zj-muted, #383838);
    text-decoration: line-through;
}
.task-row.is-draggable {
    user-select: none;
    -webkit-touch-callout: none;
}
.task-row.is-dragging,
.task-row.is-dragging .task-title {
    cursor: grabbing;
}
.task-meta {
    grid-column: 2 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    padding-inline: 2px;
    color: var(--zj-muted, #383838);
    font-size: var(--zj-text-fine, 11px);
    font-variant-numeric: tabular-nums;
}
.is-archived .task-meta {
    grid-column: 1;
}
.task-link-icon {
    display: inline-flex;
    align-items: center;
}
.task-link-icon .zj-icon {
    inline-size: 12px;
    block-size: 12px;
}
</style>
