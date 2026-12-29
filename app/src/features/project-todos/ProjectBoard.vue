<script setup lang="ts">
import { dismissMessageLabel, t } from '../../localization'
import { Accessibility, KeyboardSensor, PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { nextTick, ref, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, Dialog, EmptyState, MessageHost, SurfacePanel } from '../../ui'
import { SharedProjectsIcon } from '../../ui/icons'
import type { MessageQueue } from '../../ui'
import ProjectColumn from './ProjectColumn.vue'

const dragAccessibility = Accessibility.configure({
    screenReaderInstructions: {
        get draggable() {
            return t('todos.boardDragInstructions')
        },
    },
    announcements: {
        dragstart: ({ operation: { source } }: DragStartEvent) =>
            source?.type === 'project' ? t('todos.boardDragProject') : t('todos.boardDragTask'),
        dragover: ({ operation: { target } }: DragOverEvent) =>
            isSortable(target)
                ? t(target.type === 'project' ? 'todos.boardDragColumn' : 'todos.boardDragRow', {
                      position: target.index + 1,
                  })
                : undefined,
        dragend: ({ canceled }: DragEndEvent) => (canceled ? t('todos.boardDragCancel') : t('todos.boardDragDrop')),
    },
})
const dragPlugins: DragDropProviderProps['plugins'] = (defaults) => [
    ...defaults.filter((plugin) => plugin !== Accessibility),
    dragAccessibility,
]
const boardDragDelay = 300
const pointerSensor = PointerSensor.configure({
    activationConstraints: [new PointerActivationConstraints.Delay({ value: boardDragDelay, tolerance: 8 })],
    preventActivation: (event) =>
        event.target instanceof Element && Boolean(event.target.closest('.task-check, .column-actions, summary')),
})
// 项目在列标题上按空格拾取；待办在标题上按 Shift+空格拾取，单按空格仍打开详情。
const keyboardSensor = KeyboardSensor.configure({
    keyboardCodes: {
        start: ['Space'],
        cancel: ['Escape'],
        end: ['Space', 'Tab'],
        up: ['ArrowUp'],
        down: ['ArrowDown'],
        left: ['ArrowLeft'],
        right: ['ArrowRight'],
    },
    preventActivation: (event, source) => {
        const target = event.target instanceof Element ? event.target : null
        if (!target) return true
        if (source.type === 'project') return !target.matches('.column-drag-title')
        return !(event.shiftKey && target.matches('.task-title'))
    },
})
const dragSensors: DragDropProviderProps['sensors'] = (defaults) => [
    ...defaults.filter((sensor) => sensor !== PointerSensor && sensor !== KeyboardSensor),
    keyboardSensor,
    pointerSensor,
]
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
    createProject: []
}>()
const track = useTemplateRef<HTMLElement>('track')
const archiveList = useTemplateRef<HTMLElement>('archiveList')
const archiveOpen = ref(false)

function saveFromList(command: ProjectTodoCommand) {
    return props.save(command, undefined, t('common.notSaved'))
}

function revealProject(id: string) {
    const element = track.value
    const column = document.getElementById(`project-todos-${id}`)
    if (!element || !column || !element.contains(column)) return
    const next = element.scrollLeft + column.getBoundingClientRect().left - element.getBoundingClientRect().left
    element.scrollTo({ left: next, behavior: 'instant' })
}

// 没有单独的拖动把手，记住拾取时的焦点元素，放下后恢复。
let dragFocus: Element | undefined
function rememberDragFocus(event: DragStartEvent) {
    const active = document.activeElement
    const sourceElement = event.operation.source?.element
    // 键盘拾取时库可能已把焦点移到被拖动的行或列上，此时改为记住其中的标题。
    // 只记住被拖动元素内部的焦点，避免指针拖动后把焦点拉回无关的旧元素。
    if (active instanceof HTMLElement && active === sourceElement) {
        dragFocus = active.querySelector<HTMLElement>('.task-title, .column-drag-title') ?? active
    } else {
        dragFocus = active instanceof HTMLElement && sourceElement?.contains(active) ? active : undefined
    }
}

async function reorderBoard(event: DragEndEvent) {
    const { source, target } = event.operation
    if (event.canceled) {
        const focused = dragFocus
        dragFocus = undefined
        await nextTick()
        const sourceElement = event.operation.source?.element
        const restoreCanceled = () => {
            const active = document.activeElement
            const displaced = !active || active === document.body || !active.isConnected || active === sourceElement
            if (focused instanceof HTMLElement && focused.isConnected && displaced && active !== focused)
                focused.focus({ preventScroll: true })
        }
        restoreCanceled()
        // 拖动库取消后也会把焦点交给整行或整列，下一帧再交还一次。
        requestAnimationFrame(() => requestAnimationFrame(restoreCanceled))
        return
    }
    if (props.busy || !isSortable(source) || !isSortable(target) || source.type !== target.type) return
    const { id } = source
    const remembered = dragFocus
    const handle = remembered ?? source.handle
    dragFocus = undefined
    const { index } = target
    if (typeof id !== 'string' || source.index === index) return
    let command: ProjectTodoCommand
    if (source.type === 'project') command = { type: 'project.reorder', id, index }
    else {
        const { projectId, taskId } = source.data
        if (typeof projectId !== 'string' || typeof taskId !== 'string') return
        command = { type: 'task.reorder', projectId, id: taskId, index }
    }
    const wasFocused = remembered !== undefined || document.activeElement === handle
    const sourceElement = source.element
    const restoreFocus = () => {
        const active = document.activeElement
        // 键盘拖动时库会把焦点移到被拖动的行或列上；放下后交还给拾取时的元素。
        const displaced = !active || active === document.body || !active.isConnected || active === sourceElement
        if (wasFocused && displaced && handle instanceof HTMLElement && handle.isConnected && active !== handle) {
            handle.focus({ preventScroll: true })
        }
    }
    const savingOrder = props.save(command, undefined, t('todos.orderNotSaved'))
    await nextTick()
    restoreFocus()
    // 拖动库会在放下动画结束后把焦点交给整行或整列，下一帧再交还一次。
    requestAnimationFrame(() => requestAnimationFrame(restoreFocus))
    await savingOrder
    await nextTick()
    restoreFocus()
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
    <DragDropProvider
        :plugins="dragPlugins"
        :sensors="dragSensors"
        @dragStart="rememberDragFocus"
        @dragEnd="reorderBoard"
    >
        <SurfacePanel v-if="!projects.length" class="board-empty" variant="raised">
            <EmptyState variant="page" :icon="SharedProjectsIcon" :title="t('todos.noProjects')">
                <template #actions>
                    <Button size="sm" variant="primary" :disabled="busy" @click="emit('createProject')">{{
                        t('todos.addProject')
                    }}</Button>
                </template>
            </EmptyState>
        </SurfacePanel>
        <div v-else class="project-viewport">
            <div ref="track" class="project-track" role="region" :aria-label="t('todos.projectList')" tabindex="0">
                <ProjectColumn
                    v-for="(project, index) in projects"
                    :key="project.id"
                    :project="project"
                    :busy="busy"
                    :sort-index="index"
                    :can-reorder="projects.length > 1"
                    :save="saveFromList"
                    @add="emit('add', project.id)"
                    @edit="emit('edit', project)"
                    @remove="emit('remove', project)"
                    @open-task="emit('openTask', project, $event)"
                />
            </div>
        </div>
        <Button
            v-if="archives.length || archiveOpen"
            class="archive-trigger"
            size="sm"
            variant="ghost"
            aria-haspopup="dialog"
            @click="setArchiveOpen(true)"
            >{{ t('todos.archives') }}</Button
        >
        <Dialog
            :close-label="t('common.closeDialog')"
            v-if="archives.length || archiveOpen"
            :open="archiveOpen"
            :title="t('todos.archives')"
            size="lg"
            @update:open="setArchiveOpen"
        >
            <MessageHost v-if="archiveOpen" :queue="messages" :dismiss-label="dismissMessageLabel" />
            <div ref="archiveList" tabindex="-1">
                <EmptyState v-if="!archives.length" :title="t('todos.noArchives')" />
                <div
                    v-else
                    class="project-track archive-track"
                    role="region"
                    :aria-label="t('todos.archiveList')"
                    tabindex="0"
                >
                    <ProjectColumn
                        v-for="(project, index) in archives"
                        :key="project.id"
                        :project="project"
                        :busy="busy"
                        :sort-index="index"
                        :can-reorder="false"
                        :save="saveFromList"
                        @open-task="emit('openTask', project, $event)"
                        @restored="focusArchive"
                    />
                </div>
            </div>
        </Dialog>
    </DragDropProvider>
</template>

<style scoped>
.project-viewport {
    container-type: size;
    flex: 1;
    min-block-size: 12rem;
    min-inline-size: 0;
    --track-gutter: var(--workspace-page-padding, 18px);
    --track-bar: 10px;
}
.project-viewport:has(+ .archive-trigger) {
    --track-gutter: 12px;
}
.project-track {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: min(100%, 20rem);
    gap: 12px;
    /* 给浮起面板的阴影留出空间，同时保持卡片与页面内容对齐。 */
    margin-inline: -12px;
    padding: 2px 12px 0;
    overflow: auto hidden;
    overscroll-behavior-x: contain;
}
.project-viewport > .project-track {
    /* 卡片按外层可用高度排版，滚动条居中放进下方留白，不挤占卡片高度。 */
    grid-template-rows: calc(100cqh - 2px);
    block-size: calc(100% + (var(--track-gutter) + var(--track-bar)) / 2);
}
/* 沿用全局透明轨道和细滑块，透明边缘扩大鼠标可抓取范围。 */
.project-track:not(.archive-track)::-webkit-scrollbar:horizontal {
    height: var(--track-bar);
}
.project-track:not(.archive-track)::-webkit-scrollbar-thumb:horizontal {
    border-block: 2px solid transparent;
    background-clip: padding-box;
}
.project-track:not(.archive-track)::-webkit-scrollbar-thumb:horizontal:hover {
    border-block-width: 1px;
}
.archive-track {
    grid-template-rows: minmax(0, 1fr);
    min-block-size: 12rem;
    block-size: min(24rem, 45dvh);
    padding-block-end: 18px;
    scrollbar-width: none;
}
.archive-trigger {
    align-self: flex-end;
}
</style>
