<script setup lang="ts">
import { t } from '../../localization'
import { RestrictToHorizontalAxis } from '@dnd-kit/abstract/modifiers'
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable'
import { useSortable } from '@dnd-kit/vue/sortable'
import { ChevronRightIcon, PlusIcon, TrashIcon } from '../../ui/icons'
import { computed, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { ActionMenu, Button, IconButton, SurfacePanel, ZhijianIcons, vTooltip } from '../../ui'
import ProjectTaskRow from './ProjectTaskRow.vue'

const props = defineProps<{
    project: TodoProject
    busy: boolean
    sortIndex: number
    canReorder: boolean
    save: (command: ProjectTodoCommand) => Promise<string>
}>()
const emit = defineEmits<{ edit: []; remove: []; add: []; 'open-task': [task: ProjectTask]; restored: [] }>()
const column = useTemplateRef<InstanceType<typeof SurfacePanel>>('column')
const pending = computed(() => props.project.tasks.filter((task) => !task.completed))
const completed = computed(() => props.project.tasks.filter((task) => task.completed))
const groups = computed(() => [pending.value, completed.value])
const actionItems = computed(() => [
    { id: 'edit-project', label: t('todos.projectEdit'), icon: ZhijianIcons.PencilIcon },
    { id: 'delete-project', label: t('todos.projectDelete'), icon: TrashIcon },
])
const { isDragging, isDropTarget } = useSortable({
    id: () => props.project.id,
    type: 'project',
    accept: 'project',
    modifiers: [RestrictToHorizontalAxis],
    index: () => props.sortIndex,
    element: () => (props.project.archived ? null : column.value?.$el),
    // 长按整列拖动；键盘拾取由看板传感器限定在列标题上。
    disabled: () => props.busy || !props.canReorder || props.project.archived,
    // 由服务端确认顺序，避免默认插件先改动 DOM。
    plugins: [SortableKeyboardPlugin],
})

function selectAction(id: string) {
    if (props.busy) return
    if (id === 'edit-project') emit('edit')
    else if (id === 'delete-project') emit('remove')
}

async function restoreProject() {
    if (props.busy) return
    const error = await props.save({ type: 'project.archive', id: props.project.id, archived: false })
    if (!error) emit('restored')
}
</script>

<template>
    <SurfacePanel
        :id="`project-todos-${project.id}`"
        ref="column"
        as="article"
        role="article"
        class="project-column"
        :class="{ 'is-dragging': isDragging, 'is-drop-target': isDropTarget && !isDragging }"
        :aria-labelledby="`project-title-${project.id}`"
    >
        <header class="column-heading">
            <div class="column-title-row">
                <div class="column-copy">
                    <h2
                        :id="`project-title-${project.id}`"
                        class="column-drag-title"
                        :tabindex="!project.archived && canReorder ? 0 : undefined"
                        :aria-keyshortcuts="!project.archived && canReorder ? 'Space' : undefined"
                    >
                        {{ project.title }}
                    </h2>
                    <p v-if="project.description" class="column-description" :title="project.description">
                        {{ project.description }}
                    </p>
                    <div class="column-progress">
                        <span>{{
                            t('todos.projectProgress', { done: completed.length, total: project.tasks.length })
                        }}</span>
                        <time v-if="project.dueDate" :datetime="project.dueDate">{{
                            t('todos.dueOn', { date: project.dueDate })
                        }}</time>
                    </div>
                </div>
                <div v-if="!project.archived" class="column-actions">
                    <IconButton
                        v-tooltip:top="t('todos.addToProject')"
                        :icon="PlusIcon"
                        size="sm"
                        :label="t('todos.addToProject')"
                        aria-haspopup="dialog"
                        :aria-disabled="busy"
                        @click="!busy && emit('add')"
                    />
                    <ActionMenu
                        :label="t('todos.projectActions', { title: project.title })"
                        :items="actionItems"
                        :disabled="busy"
                        @select="selectAction"
                    >
                        <template #default="{ triggerAttrs, openMenu }">
                            <IconButton
                                v-bind="triggerAttrs"
                                :icon="ZhijianIcons.MoreHorizontalIcon"
                                size="sm"
                                :label="t('todos.projectActions', { title: project.title })"
                                :disabled="busy"
                                @click="openMenu"
                            />
                        </template>
                    </ActionMenu>
                </div>
            </div>
        </header>
        <div class="task-scroll">
            <p v-if="!project.tasks.length" class="column-empty">{{ t('todos.projectEmpty') }}</p>
            <template v-for="(tasks, index) in groups" :key="index">
                <component
                    :is="index === 0 ? 'div' : 'details'"
                    v-if="index === 0 || tasks.length > 0"
                    class="task-group"
                >
                    <summary v-if="index === 1">
                        <ChevronRightIcon class="zj-icon" aria-hidden="true" />{{
                            t('todos.projectDoneCount', { count: tasks.length })
                        }}
                    </summary>
                    <ul v-if="tasks.length" class="task-list">
                        <ProjectTaskRow
                            v-for="(task, taskIndex) in tasks"
                            :key="task.id"
                            :task="task"
                            :project-id="project.id"
                            :index="taskIndex"
                            :archived="project.archived"
                            :busy="busy"
                            :can-reorder="tasks.length > 1"
                            :save="save"
                            @open="emit('open-task', task)"
                        />
                    </ul>
                </component>
            </template>
        </div>
        <footer v-if="project.archived" class="column-footer">
            <Button variant="secondary" size="sm" :aria-disabled="busy" @click="restoreProject">{{
                t('todos.restoreProject')
            }}</Button>
        </footer>
    </SurfacePanel>
</template>

<style scoped>
.project-column {
    --zj-panel-padding: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    min-inline-size: 0;
    min-block-size: 0;
    overflow: hidden;
}
.project-column.is-raised.is-dragging {
    border-color: transparent;
    background: var(--zj-drag-surface);
    box-shadow: var(--zj-drag-shadow);
}
.project-column.is-raised.is-drop-target {
    background: var(--zj-control-track);
    box-shadow: var(--zj-drop-shadow);
}
.column-heading {
    display: grid;
    min-inline-size: 0;
    gap: 8px;
    padding: 9px 8px 9px 12px;
    border-block-end: 1px solid var(--zj-border);
}
.column-title-row {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 6px;
    min-inline-size: 0;
}
.column-copy {
    min-inline-size: 0;
    padding-block-start: 3px;
}
.column-copy h2 {
    margin: 0 0 4px;
    font-size: var(--zj-text-section, 15px);
    font-weight: 400;
    overflow-wrap: anywhere;
}
.column-description {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    margin: 0 0 5px;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.column-progress {
    display: flex;
    flex-wrap: wrap;
    gap: 3px 8px;
    font-size: var(--zj-text-fine, 11px);
    color: var(--zj-muted, #383838);
}
.column-progress time {
    white-space: nowrap;
}
.column-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
}
.column-actions :deep(.zj-icon) {
    inline-size: 15px;
    block-size: 15px;
}
.column-actions :deep(button[aria-disabled='true']) {
    opacity: 0.45;
}
.column-heading {
    user-select: none;
}
.column-drag-title {
    border-radius: 4px;
}
.column-drag-title:focus-visible {
    outline: 2px solid var(--zj-button-primary-surface);
    outline-offset: 2px;
}
.is-dragging .column-heading {
    cursor: grabbing;
}
.task-scroll {
    overflow: hidden auto;
    overscroll-behavior-y: contain;
    padding: 10px;
}
.column-empty {
    margin: 4px 2px;
    color: var(--zj-muted, #383838);
    font-size: var(--zj-text-caption, 12px);
}
.task-group + details {
    margin-block-start: 8px;
}
.task-group summary {
    display: flex;
    align-items: center;
    gap: 5px;
    border-radius: 6px;
    padding: 5px 3px;
    font-size: var(--zj-text-caption, 12px);
    cursor: pointer;
}
.task-group summary::-webkit-details-marker {
    display: none;
}
.task-group summary .zj-icon {
    inline-size: 14px;
    block-size: 14px;
}
.task-group[open] summary .zj-icon {
    rotate: 90deg;
}
.task-list {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
}
details .task-list {
    margin-block-start: 5px;
}
.column-footer {
    display: grid;
    gap: 6px;
    padding: 8px 10px 10px;
}
</style>
