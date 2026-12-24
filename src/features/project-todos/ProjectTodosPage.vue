<script setup lang="ts">
import { dismissMessageLabel, t } from '../../localization'
import { ArchiveIcon, PlusIcon } from '../../ui/icons'
import { computed, nextTick, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, ConfirmDialog, InlineNotice, LoadingState, MessageHost, PageHeading, SegmentedControl } from '../../ui'
import TodoCalendar from './calendar/TodoCalendar.vue'
import HabitPlanner from './habits/HabitPlanner.vue'
import type { HabitSync } from './habits/habit-sync'
import ProjectBoardView from './ProjectBoard.vue'
import { conflictNotice, isTodoReorder } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import TaskAgenda from './TaskAgenda.vue'
import TodoEditorDialog from './TodoEditorDialog.vue'
import TodoArchiveDialog from './TodoArchiveDialog.vue'
import { inboxProjectId, taskCaptureTitleKeys } from './task-planning'
import { displayTodoError } from './todo-copy'
import { useProjectBoard } from './use-project-board'

const viewOptions = [
    { value: 'today', label: 'todos.today' },
    { value: 'upcoming', label: 'todos.upcoming' },
    { value: 'inbox', label: 'todos.inbox' },
    { value: 'projects', label: 'todos.projects' },
    { value: 'habits', label: 'todos.habits' },
] as const
const views = computed(() => viewOptions.map(({ value, label }) => ({ value, label: t(label) })))
const viewKey = 'aye.project-todos.view'
function readView() {
    try {
        return viewOptions.find((item) => item.value === localStorage.getItem(viewKey))?.value ?? 'today'
    } catch {
        return 'today'
    }
}
const props = defineProps<{
    title: string
    calendar?: boolean
    homeEntry?: 'today' | 'capture'
    homeTask?: { projectId: string; taskId: string }
    sync: ProjectTodosSync
    habitSync: HabitSync
    openExternal?: (url: string) => Promise<void>
}>()
const {
    state: syncState,
    isLocal,
    api,
    board,
    visibleProjects,
    loading,
    loadError,
    saving,
    busy,
    load,
    save: saveCommand,
} = useProjectBoard(props.sync, () => (props.calendar ? 'calendar' : 'agenda'))
const messages = props.sync.messages
const view = ref(props.homeEntry ? 'today' : readView())
watch(view, (value) => {
    try {
        localStorage.setItem(viewKey, value)
    } catch {
        /* Session state is still available. */
    }
})
const content = useTemplateRef<HTMLElement>('content')
const habitView = computed(() =>
    view.value === 'habits' || view.value === 'today' || view.value === 'upcoming' ? view.value : null,
)
const hasOpenedHabits = ref(habitView.value !== null)
watch(habitView, (target) => {
    if (target) hasOpenedHabits.value = true
})
watch(
    view,
    (_current, _previous, cleanup) => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
        const animation = content.value?.animate([{ opacity: 0.84 }, { opacity: 1 }], {
            duration: 150,
            easing: 'ease-out',
        })
        if (animation) cleanup(() => animation.cancel())
    },
    { flush: 'post' },
)
function selectView(value: string) {
    const selected = viewOptions.find((item) => item.value === value)
    if (!selected) return
    view.value = selected.value
}
const todoCalendar = useTemplateRef('todoCalendar')
const projectBoard = useTemplateRef('projectBoard')
const taskAgenda = useTemplateRef('taskAgenda')
const editorDialog = useTemplateRef('editorDialog')
let openedTask: typeof props.homeTask
watch(
    [() => props.homeTask, editorDialog, board, busy],
    ([target, dialog, data, pending]) => {
        if (!target || target === openedTask || !dialog || !data || pending) return
        openedTask = target
        const project = visibleProjects.value.find((item) => !item.archived && item.id === target.projectId)
        const task = project?.tasks.find((item) => item.id === target.taskId)
        if (project && task) dialog.openTask(project, task)
    },
    { flush: 'post' },
)
const habitPlanner = useTemplateRef('habitPlanner')
const createLabelKeys = { ...taskCaptureTitleKeys, projects: 'todos.addProject', habits: 'habits.add' } as const
const showCreate = computed(() => view.value === 'habits' || (!!api.value && !!board.value))
const archiveOpen = ref(false)
const createDisabled = computed(() => (view.value === 'habits' ? !habitPlanner.value?.canCreate : busy.value))
const createButton = useTemplateRef('createButton')
let openedHomeCapture = false
watch(
    [busy, createButton, editorDialog],
    () => {
        if (
            openedHomeCapture ||
            props.homeEntry !== 'capture' ||
            busy.value ||
            !createButton.value ||
            !editorDialog.value
        )
            return
        openedHomeCapture = true
        createButton.value.$el.focus()
        editorDialog.value.show('today')
    },
    { flush: 'post' },
)

function createForView() {
    if (!showCreate.value || createDisabled.value) return
    if (view.value === 'projects') editorDialog.value?.newProject()
    else if (view.value === 'habits') habitPlanner.value?.createGoal()
    else editorDialog.value?.show(view.value)
}
let undoMessageId: number | undefined
const messageHost = useTemplateRef('messageHost')
const removalTarget = shallowRef<{ projectId: string; id: string; title: string }>()
const removalOpen = ref(false)
const confirmRemovalError = ref('')
const projectRemovalId = ref<string>()
const projectRemovalOpen = ref(false)
const projectRemovalError = ref('')
const projectRemovalTarget = computed(() =>
    board.value?.projects.find((project) => project.id === projectRemovalId.value),
)
const projectRemovalDescription = computed(() => {
    const target = projectRemovalTarget.value
    if (!target) return t('todos.projectMissing')
    const count = target.tasks.length
    return count
        ? t('todos.projectDeleteWithTasks', { title: target.title, count }, count)
        : t('todos.projectDeleteDescription', { title: target.title })
})
const page = useTemplateRef<HTMLElement>('page')
const projects = computed(() =>
    visibleProjects.value.filter((project) => !project.archived && project.id !== inboxProjectId),
)
const archives = computed(() => board.value?.projects.filter((project) => project.archived) ?? [])
const activeDestinations = computed(() => [
    { value: inboxProjectId, label: t('todos.inbox') },
    ...projects.value.map(({ id, title }) => ({ value: id, label: title })),
])

watch([props.sync.session, () => props.sync.workspace?.current.value], () => {
    archiveOpen.value = false
    editorDialog.value?.reset()
    projectRemovalId.value = undefined
    projectRemovalOpen.value = false
    removalOpen.value = false
    removalTarget.value = undefined
    undoMessageId = undefined
})
let active = true
onUnmounted(() => {
    active = false
    // Retry and undo actions refer to the dialogs or focus targets of this page instance.
    for (const item of messages.items.value) {
        if (item.action) messages.dismiss(item.id)
        else messages.resume(item.id)
    }
})

function notifySaved(text: string, acrossNavigation = false) {
    const session = props.sync.session.value
    // Let the caller close its native dialog before updating the live region.
    void nextTick()
        .then(() => nextTick())
        .then(() => {
            if ((active || acrossNavigation) && session === props.sync.session.value) messages.success(text)
        })
}

function confirmation(command: ProjectTodoCommand) {
    switch (command.type) {
        case 'task.edit':
            return t('todos.saved')
        case 'task.complete':
            return command.completed ? t('todos.completedToast') : t('todos.reopened')
        case 'project.create':
            return t('todos.projectCreated')
        case 'project.edit':
            return t('todos.projectSaved')
        case 'project.archive':
            return command.archived ? t('todos.projectArchived') : t('todos.projectRestored')
        case 'project.reorder':
            return t('todos.projectReordered')
        case 'project.delete':
            return t('todos.projectDeleted')
        case 'task.reorder':
            return t('todos.reordered')
    }
}

function showSaveFailure(error: string, label: string, retry: () => void) {
    const id = messages.show(t('common.notSavedDetail', { error: displayTodoError(error) }), {
        tone: error === conflictNotice ? 'warning' : 'error',
        duration: 0,
        action: {
            label,
            onClick: () => {
                if (busy.value) return
                if (id !== undefined) messages.dismiss(id)
                retry()
            },
        },
    })
}

function saveFromList(command: ProjectTodoCommand, successText?: string) {
    return save(command, successText, t('common.notSaved'))
}

async function save(command: ProjectTodoCommand, successText?: string, failureLabel?: string) {
    if (busy.value) return t('common.operationPending')
    const session = props.sync.session.value
    const acrossNavigation = !isLocal.value && isTodoReorder(command)
    const error = await saveCommand(command)
    if (session !== props.sync.session.value) return error
    if (!error) {
        const text = successText ?? confirmation(command)
        if (text && !props.sync.workspace) notifySaved(text, acrossNavigation)
    } else if ((active || acrossNavigation) && failureLabel) {
        const text = `${failureLabel} · ${displayTodoError(error)}`
        if (error === conflictNotice) messages.warning(text)
        else messages.error(text)
    }
    return error
}

function requestProjectRemoval(project: TodoProject) {
    if (busy.value || project.id === inboxProjectId) return
    projectRemovalId.value = project.id
    projectRemovalError.value = ''
    projectRemovalOpen.value = true
}

async function removeProject() {
    const id = projectRemovalId.value
    if (!id || !projectRemovalOpen.value || busy.value) return
    const closeEarly = !isLocal.value
    const session = props.sync.session.value
    const operation = projectRemovalTarget.value ? save({ type: 'project.delete', id }) : Promise.resolve('')
    async function closeConfirmation() {
        projectRemovalOpen.value = false
        await nextTick()
        focusCurrentView()
    }
    if (closeEarly) await closeConfirmation()
    const error = await operation
    if (!active || props.sync.session.value !== session) return
    if (error) {
        if (!closeEarly) projectRemovalError.value = error
        else
            showSaveFailure(error, t('todos.confirmAgain'), () => {
                projectRemovalId.value = id
                projectRemovalError.value = error
                projectRemovalOpen.value = true
            })
        return
    }
    editorDialog.value?.discardProject(id)
    if (!closeEarly) await closeConfirmation()
}

function requestRemoval(project: TodoProject, task: ProjectTask) {
    if (busy.value || project.archived) return
    removalTarget.value = { projectId: project.id, id: task.id, title: task.title }
    confirmRemovalError.value = ''
    removalOpen.value = true
}

async function removeTask() {
    const target = removalTarget.value
    if (!target || !removalOpen.value || busy.value) return
    const project = board.value?.projects.find((item) => item.id === target.projectId)
    const task = project?.tasks.find((item) => item.id === target.id)
    if (!project || !task || project.archived) {
        confirmRemovalError.value = t('todos.deleteMoved')
        return
    }
    if (task.title !== target.title) {
        removalTarget.value = { ...target, title: task.title }
        confirmRemovalError.value = t('todos.deleteChanged')
        return
    }
    const index = project.tasks.indexOf(task)
    const session = props.sync.session.value
    const closeEarly = !isLocal.value
    const operation = save({ type: 'task.delete', projectId: project.id, id: task.id })
    async function closeConfirmation() {
        removalOpen.value = false
        editorDialog.value?.close()
        await nextTick()
        focusCurrentView()
    }
    if (closeEarly) await closeConfirmation()
    const error = await operation
    if (!active || props.sync.session.value !== session) return
    if (error) {
        const restoreConfirmation = () => {
            const latest = board.value?.projects
                .find((item) => item.id === target.projectId)
                ?.tasks.find((item) => item.id === target.id)
            removalTarget.value = latest ? { ...target, title: latest.title } : target
            confirmRemovalError.value = error
            removalOpen.value = true
        }
        if (!closeEarly) restoreConfirmation()
        else showSaveFailure(error, t('todos.confirmAgain'), restoreConfirmation)
        return
    }
    if (!closeEarly) await closeConfirmation()
    if (undoMessageId !== undefined) messages.dismiss(undoMessageId)
    const entry = { projectId: project.id, index, task }
    const id = messages.show(t('todos.deletedTitle', { title: task.title }), {
        tone: 'success',
        duration: 10_000,
        action: {
            label: t('todos.undoDelete'),
            onClick: (event) => {
                if (id === undoMessageId) void undoRemoval(entry, event)
            },
        },
    })
    undoMessageId = id
    await nextTick()
    if (id === undefined || id !== undoMessageId) return
    if (!closeEarly) messageHost.value?.focusAction(id)
}

async function undoRemoval(entry: { projectId: string; index: number; task: ProjectTask }, event: MouseEvent) {
    if (busy.value) return
    const id = undoMessageId
    const session = props.sync.session.value
    const trigger = event.currentTarget
    const error = await save({ type: 'task.restore', ...entry, id: entry.task.id }, undefined, t('todos.notRestored'))
    if (error) return
    await nextTick()
    if (!active || props.sync.session.value !== session || undoMessageId !== id) return
    if (document.activeElement === trigger) focusRestoredTask(entry.projectId, entry.task.id)
    if (id !== undefined) messages.dismiss(id)
    undoMessageId = undefined
    notifySaved(t('todos.restoredTitle', { title: entry.task.title }))
}

function focusRestoredTask(projectId: string, taskId: string) {
    if (props.calendar) {
        todoCalendar.value?.focusTask(projectId, taskId)
        return
    }
    if (taskAgenda.value?.focusTask(projectId, taskId) || projectBoard.value?.focusTask(projectId, taskId)) return
    else focusSelectedView()
}

function focusCurrentView() {
    if (props.calendar) todoCalendar.value?.focusSelectedDay()
    else focusSelectedView()
}

function focusSelectedView() {
    page.value?.querySelector<HTMLInputElement>('.todo-views input[type="radio"]:checked')?.focus()
}

function focusBoard() {
    page.value?.focus({ preventScroll: true })
}
</script>

<template>
    <div ref="page" class="project-todos-page" tabindex="-1">
        <MessageHost
            v-if="!projectBoard?.archiveOpen && !todoCalendar?.listOpen"
            ref="messageHost"
            :queue="messages"
            :dismiss-label="dismissMessageLabel"
        />
        <TodoCalendar
            v-if="calendar"
            ref="todoCalendar"
            :title="title"
            :projects="visibleProjects"
            :busy="busy"
            :ready="!!board"
            :loading="loading || syncState.kind === 'checking'"
            :messages="messages"
            :save="saveFromList"
            @add="editorDialog?.showCalendarDay($event)"
            @open-task="(project, task) => editorDialog?.openTask(project, task)"
        >
            <template #notice>
                <InlineNotice v-if="loadError" role="alert" tone="warning">
                    {{ displayTodoError(loadError) }}
                    <template #actions
                        ><Button size="sm" @click="load">{{ t('common.reload') }}</Button></template
                    >
                </InlineNotice>
            </template>
        </TodoCalendar>
        <template v-else>
            <PageHeading class="todo-heading" :title="title">
                <template #actions>
                    <Button
                        v-if="sync.session.value || sync.localArchive.value"
                        variant="secondary"
                        size="sm"
                        aria-haspopup="dialog"
                        @click="archiveOpen = true"
                    >
                        <template #icon><ArchiveIcon class="zj-icon" aria-hidden="true" /></template>
                        {{ t('todos.archiveButton') }}
                    </Button>
                    <SegmentedControl
                        class="todo-views"
                        :model-value="view"
                        :options="views"
                        :label="t('todos.view')"
                        @update:model-value="selectView"
                    />
                    <Button
                        ref="createButton"
                        class="todo-create-action"
                        variant="primary"
                        size="sm"
                        aria-haspopup="dialog"
                        :aria-disabled="createDisabled"
                        :inert="!showCreate"
                        @click="createForView"
                    >
                        <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>
                        {{ t(createLabelKeys[view]) }}
                    </Button>
                </template>
            </PageHeading>

            <LoadingState v-if="loading && !board && api" :label="t('todos.loading')" />
            <InlineNotice v-else-if="loadError" role="alert" tone="warning">
                {{ displayTodoError(loadError) }}
                <template #actions
                    ><Button size="sm" @click="load">{{ t('common.reload') }}</Button></template
                >
            </InlineNotice>

            <div ref="content" class="todo-view-content">
                <TaskAgenda
                    ref="taskAgenda"
                    v-if="board && (view === 'today' || view === 'inbox' || view === 'upcoming')"
                    :key="view"
                    :view="view"
                    :projects="visibleProjects"
                    :busy="busy"
                    :save="saveFromList"
                    @open-task="(project, task) => editorDialog?.openTask(project, task)"
                    @delete-task="requestRemoval"
                    @create="createForView"
                    @return-focus="focusSelectedView"
                />
                <ProjectBoardView
                    v-else-if="board && view === 'projects'"
                    ref="projectBoard"
                    :projects="projects"
                    :archives="archives"
                    :busy="busy"
                    :messages="messages"
                    :save="save"
                    @add="editorDialog?.showProject($event)"
                    @create-project="editorDialog?.newProject()"
                    @edit="editorDialog?.openProject($event)"
                    @remove="requestProjectRemoval"
                    @open-task="(project, task) => editorDialog?.openTask(project, task)"
                    @return-focus="focusBoard"
                />
                <HabitPlanner
                    v-if="hasOpenedHabits"
                    ref="habitPlanner"
                    :view="habitView"
                    :sync="habitSync"
                    @return-focus="focusSelectedView"
                    @saved="notifySaved"
                    @failed="messages.error($event)"
                />
            </div>
        </template>

        <TodoArchiveDialog v-if="!calendar" v-model:open="archiveOpen" :sync="sync" :open-external="openExternal" />
        <TodoEditorDialog
            ref="editorDialog"
            :board="board"
            :session="sync.session.value"
            :destinations="activeDestinations"
            :is-local="isLocal"
            :busy="busy"
            :saving="saving"
            :save="save"
            :open-external="openExternal"
            @delete-task="requestRemoval"
            @reveal-project="projectBoard?.revealProject($event)"
            @restore-task-focus="focusRestoredTask"
            @restore-view-focus="focusCurrentView"
            @archived="focusBoard"
            @save-failure="(error, retry) => showSaveFailure(error, t('todos.continueEditing'), retry)"
        />

        <ConfirmDialog
            :close-label="t('common.closeDialog')"
            :cancel-label="t('common.cancel')"
            v-if="projectRemovalId"
            v-model:open="projectRemovalOpen"
            :title="t('todos.projectDelete')"
            :description="projectRemovalDescription"
            :confirm-label="t('common.confirmDelete')"
            :error="displayTodoError(projectRemovalError)"
            :busy="busy"
            @confirm="removeProject"
        />
        <ConfirmDialog
            :close-label="t('common.closeDialog')"
            :cancel-label="t('common.cancel')"
            v-if="removalTarget"
            v-model:open="removalOpen"
            :title="t('todos.delete')"
            :description="t('todos.deleteDescription', { title: removalTarget.title })"
            :confirm-label="t('common.confirmDelete')"
            :error="displayTodoError(confirmRemovalError)"
            :busy="saving"
            @confirm="removeTask"
        />
    </div>
</template>

<style scoped>
.project-todos-page {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    min-block-size: 0;
}
.project-todos-page:focus {
    outline: none;
}
/* 标题只占实际宽度，把剩余空间留给同一行的归档、视图切换和新增按钮。 */
.todo-heading :deep(.heading-copy) {
    flex: 1 1 auto;
}
/* 标题只占实际宽度，把剩余空间留给同一行的归档、视图切换和新增按钮。 */
.todo-heading :deep(.heading-copy) {
    flex: 1 1 auto;
}
/* 标题只占实际宽度，把剩余空间留给同一行的归档、视图切换和新增按钮。 */
.todo-heading :deep(.heading-copy) {
    flex: 1 1 auto;
}
/* Reserve the create button's space without changing its padding or width until the board is available. */
.todo-create-action[inert] {
    visibility: hidden;
}
.todo-view-content {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 12px;
    min-block-size: 0;
    min-inline-size: 0;
}
</style>
