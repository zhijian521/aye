<script setup lang="ts">
import { Accessibility } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { Plus, X } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from 'vue'

import type { ProjectBoard, ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, ConfirmDialog, Dialog, EmptyState, IconButton, InlineNotice, LoadingState, MessageHost, PageHeading, SearchField, SegmentedControl } from '../../ui'
import { applyProjectTodoCommand, localProjectTodos } from './local-project-todos'
import HabitPlanner from './habits/HabitPlanner.vue'
import ProjectColumn from './ProjectColumn.vue'
import { conflictNotice, isTodoReorder, projectCapacityNotice } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import TaskAgenda from './TaskAgenda.vue'
import TaskCaptureDialog from './TaskCaptureDialog.vue'
import TodoEditorDialog from './TodoEditorDialog.vue'
import { inboxProjectId, inboxLabel, localDate, taskCaptureTitles } from './task-planning'

const views = [
  { value: 'today', label: '今天' }, { value: 'upcoming', label: '未来 7 天' }, { value: 'inbox', label: inboxLabel },
  { value: 'projects', label: '项目' }, { value: 'habits', label: '习惯' },
] as const
const viewKey = 'aye.project-todos.view'
function readView() {
  try { return views.find(item => item.value === localStorage.getItem(viewKey))?.value ?? 'today' }
  catch { return 'today' }
}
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
const props = defineProps<{ title: string; sync: ProjectTodosSync; openExternal?: (url: string) => Promise<void> }>()
const emit = defineEmits<{ syncSettings: [] }>()
const syncState = computed(() => props.sync.state.value)
const isLocal = computed(() => {
  const { kind } = syncState.value
  return kind === 'local' || kind === 'offline' || kind === 'capacity'
})
const api = computed(() => {
  if (isLocal.value) return localProjectTodos
  if (syncState.value.kind === 'ready') return props.sync.accountApi
})
const localBoard = shallowRef<ProjectBoard>()
const cloudPreview = props.sync.writePreview
const board = computed(() => {
  if (isLocal.value) return localBoard.value
  const state = syncState.value
  if (state.kind === 'ready' || state.kind === 'checking') return state.cloud
})
const messages = props.sync.messages
const localPreview = shallowRef<{ base: ProjectBoard; projects: TodoProject[] }>()
const visibleProjects = computed(() => {
  const pending = isLocal.value ? localPreview.value : cloudPreview.value
  return pending && pending.base === board.value ? pending.projects : board.value?.projects ?? []
})
const view = ref(readView())
watch(view, value => { try { localStorage.setItem(viewKey, value) } catch { /* Session state is still available. */ } })
const search = ref('')
const searching = computed(() => !!search.value.trim())
const content = useTemplateRef<HTMLElement>('content')
const contentView = computed(() => searching.value ? 'search' : view.value)
const habitView = computed(() => {
  const target = contentView.value
  return target === 'habits' || target === 'today' || target === 'upcoming' ? target : null
})
const hasOpenedHabits = ref(habitView.value !== null)
watch(habitView, target => { if (target) hasOpenedHabits.value = true })
watch(contentView, (_current, _previous, cleanup) => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const animation = content.value?.animate([{ opacity: .84 }, { opacity: 1 }], {
    duration: 150, easing: 'ease-out',
  })
  if (animation) cleanup(() => animation.cancel())
}, { flush: 'post' })
function selectView(value: string) {
  const selected = views.find(item => item.value === value)
  if (!selected) return
  view.value = selected.value
  search.value = ''
}
function reselectView(event: Event) {
  const option = event.target
  if (searching.value && option instanceof HTMLInputElement && option.type === 'radio' && option.value === view.value) search.value = ''
}
const captureDialog = useTemplateRef('captureDialog')
const editorDialog = useTemplateRef('editorDialog')
const habitPlanner = useTemplateRef('habitPlanner')
const createLabels = { ...taskCaptureTitles, projects: '新建项目', habits: '新建习惯' }
const showCreate = computed(() => !searching.value && (view.value === 'habits' || (!!api.value && !!board.value)))
const createDisabled = computed(() => view.value === 'habits' ? !habitPlanner.value?.canCreate : busy.value)

function createForView() {
  if (!showCreate.value || createDisabled.value) return
  if (view.value === 'projects') editorDialog.value?.newProject()
  else if (view.value === 'habits') habitPlanner.value?.createGoal()
  else captureDialog.value?.show(view.value)
}
let undoMessageId: number | undefined
const messageHost = useTemplateRef('messageHost')
let loadId = 0
const archiveOpen = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const removalTarget = shallowRef<{ projectId: string; id: string; title: string }>()
const removalOpen = ref(false)
const confirmRemovalError = ref('')
const projectRemovalId = ref<string>()
const projectRemovalOpen = ref(false)
const projectRemovalError = ref('')
const projectRemovalTarget = computed(() => board.value?.projects.find(project => project.id === projectRemovalId.value))
const projectRemovalDescription = computed(() => {
  const target = projectRemovalTarget.value
  if (!target) return '此项目已不存在。'
  const count = target.tasks.length
  return `删除「${target.title}」${count ? `及其中的 ${count} 条待办` : ''}？此操作不可撤销。`
})
const page = useTemplateRef<HTMLElement>('page')
const track = useTemplateRef<HTMLElement>('track')
const archiveList = useTemplateRef<HTMLElement>('archiveList')
const toolbar = useTemplateRef<HTMLElement>('toolbar')
const searchBar = useTemplateRef<HTMLElement>('searchBar')

function focusSearch() {
  searchBar.value?.querySelector<HTMLInputElement>('input')?.focus()
}

function clearSearch() {
  search.value = ''
  focusSearch()
}
const projects = computed(() => visibleProjects.value.filter(project => !project.archived && project.id !== inboxProjectId))
const archives = computed(() => board.value?.projects.filter(project => project.archived) ?? [])
const activeDestinations = computed(() => [{ value: inboxProjectId, label: inboxLabel }, ...projects.value.map(({ id, title }) => ({ value: id, label: title }))])
const busy = computed(() => loading.value || saving.value || props.sync.writing.value || !api.value || !board.value)

watch(props.sync.session, () => {
  localPreview.value = undefined
  captureDialog.value?.reset()
  projectRemovalId.value = undefined
  projectRemovalOpen.value = false
  removalOpen.value = false
  removalTarget.value = undefined
  undoMessageId = undefined
})
watch([isLocal, props.sync.session], ([local]) => {
  ++loadId
  localBoard.value = undefined
  loading.value = false
  loadError.value = ''
  if (local) void load()
}, { immediate: true })
let lastFocusRefresh = 0
function refreshOnFocus() {
  if (syncState.value.kind !== 'ready' || props.sync.writing.value || editorDialog.value?.isOpen || captureDialog.value?.isOpen || archiveOpen.value || removalOpen.value
    || projectRemovalOpen.value || saving.value || Date.now() - lastFocusRefresh < 15_000) return
  lastFocusRefresh = Date.now()
  void props.sync.refresh()
}
onMounted(() => {
  refreshOnFocus()
  window.addEventListener('focus', refreshOnFocus)
})
let active = true
onUnmounted(() => {
  active = false
  window.removeEventListener('focus', refreshOnFocus)
  // Retry and undo actions refer to the dialogs or focus targets of this page instance.
  for (const item of messages.items.value) {
    if (item.action) messages.dismiss(item.id)
    else messages.resume(item.id)
  }
})

function notifySaved(text: string, acrossNavigation = false) {
  const session = props.sync.session.value
  // Let the caller close its native dialog before updating the live region.
  void nextTick().then(() => nextTick()).then(() => {
    if ((active || acrossNavigation) && session === props.sync.session.value) messages.success(text)
  })
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试。'
}

async function load() {
  if (!isLocal.value) return
  const request = ++loadId
  const session = props.sync.session.value
  loading.value = true
  loadError.value = ''
  try {
    const next = await localProjectTodos.load()
    if (request !== loadId || !isLocal.value || props.sync.session.value !== session) return
    localBoard.value = next
  } catch (error) {
    if (request === loadId && isLocal.value && props.sync.session.value === session) loadError.value = message(error)
  } finally {
    if (request === loadId) loading.value = false
  }
}

function confirmation(command: ProjectTodoCommand, dated: boolean) {
  switch (command.type) {
    case 'task.create': return '已新增待办'
    case 'task.edit': return '已保存待办'
    case 'task.complete': return command.completed
      ? (dated ? '已完成待办' : '已完成待办 · 当前云端未记录完成日期') : '已恢复待办'
    case 'project.create': return '已新增项目'
    case 'project.edit':
    case 'project.rename': return '已保存项目'
    case 'project.archive': return command.archived ? '已归档项目' : '已恢复项目'
    case 'project.reorder': return '已更新项目顺序'
    case 'project.delete': return '已删除项目'
    case 'task.reorder': return '已更新待办顺序'
  }
}

function showSaveFailure(error: string, label: string, retry: () => void) {
  const id = messages.show(`未保存 · ${error}`, {
    tone: error === conflictNotice ? 'warning' : 'error', duration: 0,
    action: { label, onClick: () => {
      if (busy.value) return
      if (id !== undefined) messages.dismiss(id)
      retry()
    } },
  })
}

function saveFromList(command: ProjectTodoCommand, successText?: string) {
  return save(command, successText, '未保存')
}

async function save(command: ProjectTodoCommand, successText?: string, failureLabel?: string) {
  const current = api.value
  const base = board.value
  if (!current || busy.value || !base) return '请等待当前操作完成。'
  const session = props.sync.session.value
  const sameSession = () => session === props.sync.session.value
  const local = current === localProjectTodos
  const acrossNavigation = !local && isTodoReorder(command)
  saving.value = true
  if (command.type === 'task.complete') {
    const { projectId, id, completed } = command
    const completedOn = completed && (isLocal.value || base.supportsTaskCompletionDate === true) ? localDate() : undefined
    command = { type: 'task.complete', projectId, id, completed, ...(completedOn && { completedOn }) }
  }
  try {
    if (local && isTodoReorder(command)) {
      const projects = structuredClone(base.projects)
      if (applyProjectTodoCommand(projects, command)) localPreview.value = { base, projects }
    }
    const result = await current.save(base.revision, command)
    if (!sameSession()) return '当前会话已更改，请重试。'
    if (local && isLocal.value) localBoard.value = result.board
    if (result.status === 'conflict') {
      if ((active || acrossNavigation) && failureLabel) messages.warning(`${failureLabel} · ${conflictNotice}`)
      return conflictNotice
    }
    const savedCommand = command
    const dated = savedCommand.type === 'task.complete' && result.board.projects.find(project => project.id === savedCommand.projectId)
      ?.tasks.some(task => task.id === savedCommand.id && !!task.completedOn)
    const text = successText ?? confirmation(savedCommand, !!dated)
    if (text) notifySaved(text, acrossNavigation)
    return ''
  } catch (error) {
    const text = message(error)
    if ((active || acrossNavigation) && sameSession() && failureLabel) messages.error(`${failureLabel} · ${text}`)
    return text
  } finally {
    localPreview.value = undefined
    saving.value = false
  }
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
  if (event.canceled || busy.value || !isSortable(source) || !isSortable(target) || source.type !== target.type) return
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
  const savingOrder = save(command, undefined, '顺序未保存')
  await nextTick()
  restoreFocus()
  if (await savingOrder) {
    await nextTick()
    restoreFocus()
  }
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
    else showSaveFailure(error, '重新确认', () => {
      projectRemovalId.value = id
      projectRemovalError.value = error
      projectRemovalOpen.value = true
    })
    return
  }
  captureDialog.value?.discardProject(id)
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
  const project = board.value?.projects.find(item => item.id === target.projectId)
  const task = project?.tasks.find(item => item.id === target.id)
  if (!project || !task || project.archived) {
    confirmRemovalError.value = '此待办已不在原位置，或项目已归档。请关闭确认框后查看最新清单。'
    return
  }
  if (task.title !== target.title) {
    removalTarget.value = { ...target, title: task.title }
    confirmRemovalError.value = '待办标题已更新，请核对后再确认删除。'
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
      const latest = board.value?.projects.find(item => item.id === target.projectId)?.tasks.find(item => item.id === target.id)
      removalTarget.value = latest ? { ...target, title: latest.title } : target
      confirmRemovalError.value = error
      removalOpen.value = true
    }
    if (!closeEarly) restoreConfirmation()
    else showSaveFailure(error, '重新确认', restoreConfirmation)
    return
  }
  if (!closeEarly) await closeConfirmation()
  if (undoMessageId !== undefined) messages.dismiss(undoMessageId)
  const entry = { projectId: project.id, index, task }
  const id = messages.show(`已删除「${task.title}」`, {
    tone: 'success', duration: 10_000,
    action: { label: '撤销删除', onClick: event => { if (id === undoMessageId) void undoRemoval(entry, event) } },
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
  const error = await save({ type: 'task.restore', ...entry, id: entry.task.id }, undefined, '未恢复')
  if (error) return
  await nextTick()
  if (!active || props.sync.session.value !== session || undoMessageId !== id) return
  if (document.activeElement === trigger) focusRestoredTask(entry.projectId, entry.task.id)
  if (id !== undefined) messages.dismiss(id)
  undoMessageId = undefined
  notifySaved(`已恢复「${entry.task.title}」`)
}

function focusRestoredTask(projectId: string, taskId: string) {
  if (!page.value) return
  const agendaKey = CSS.escape(`${projectId}:${taskId}`)
  const agendaTitle = page.value.querySelector<HTMLButtonElement>(`[data-task-key="${agendaKey}"] .agenda-title`)
  const column = document.getElementById(`project-todos-${projectId}`)
  const projectTitle = page.value.contains(column)
    ? column?.querySelector<HTMLButtonElement>(`[data-task-id="${CSS.escape(taskId)}"] .task-title`)
    : undefined
  const title = agendaTitle ?? projectTitle
  if (title?.getClientRects().length && !title.closest('details:not([open])')) title.focus()
  else if (searching.value) focusSearch()
  else focusSelectedView()
}

function focusCurrentView() {
  if (searching.value) focusSearch()
  else focusSelectedView()
}

function focusSelectedView() {
  toolbar.value?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus()
}

function focusBoard() {
  page.value?.focus({ preventScroll: true })
}

async function focusArchive() {
  await nextTick()
  archiveList.value?.focus({ preventScroll: true })
}

function setArchiveOpen(open: boolean) {
  archiveOpen.value = open
  if (!open && !archives.value.length) void nextTick(focusBoard)
}

</script>

<template>
  <div ref="page" class="project-todos-page" tabindex="-1">
    <MessageHost v-if="!archiveOpen" ref="messageHost" :queue="messages" />
    <PageHeading :title="title" :description="isLocal ? '本机保存' : undefined">
      <template #actions>
        <Button class="todo-create-action" variant="primary" size="sm" aria-haspopup="dialog" :aria-disabled="createDisabled"
          :inert="!showCreate" @click="createForView">
          <template #icon><Plus class="zj-icon" aria-hidden="true" /></template>
          {{ createLabels[view] }}
        </Button>
      </template>
    </PageHeading>

    <LoadingState v-if="syncState.kind === 'checking' && !(sync.writing.value && board)" label="正在核对本机与云端清单…" />
    <InlineNotice v-else-if="syncState.kind === 'conflict'" tone="warning">
      请选择要使用的清单，完成同步后即可继续编辑。
      <template #actions><Button size="sm" @click="emit('syncSettings')">前往设置</Button></template>
    </InlineNotice>
    <InlineNotice v-else-if="syncState.kind === 'capacity'" role="alert" tone="warning">
      {{ projectCapacityNotice }}
      <template #actions><Button size="sm" @click="sync.refresh()">重试同步</Button></template>
    </InlineNotice>
    <InlineNotice v-else-if="syncState.kind === 'offline' || syncState.kind === 'error'" role="alert" tone="warning">
      {{ syncState.message }}
      <template v-if="syncState.kind === 'offline'">可继续在本机编辑，服务恢复后重试同步。</template>
      <template #actions><Button size="sm" @click="sync.refresh()">重试同步</Button></template>
    </InlineNotice>
    <LoadingState v-if="loading && !board && api" label="正在读取待办清单…" />
    <InlineNotice v-else-if="loadError" role="alert" tone="warning">
      {{ loadError }}
      <template #actions><Button size="sm" @click="load">重新读取</Button></template>
    </InlineNotice>

    <div ref="toolbar" class="todo-toolbar">
      <SegmentedControl :model-value="view" :options="views" label="清单视图"
        @update:model-value="selectView" @click="reselectView" @keydown.space="reselectView" />
      <div v-if="board" ref="searchBar" class="todo-search" :class="{ 'has-query': searching }" @keydown.esc.stop="clearSearch">
        <SearchField class="todo-search-field" v-model="search" label="搜索待办" placeholder="搜索标题或说明" :maxlength="100" />
        <IconButton v-if="searching" class="todo-search-clear" size="sm" label="清除搜索" title="清除搜索" :icon="X" @click="clearSearch" />
      </div>
    </div>
    <div ref="content" class="todo-view-content">
      <TaskAgenda v-if="board && searching" key="search" view="search" :query="search" :projects="visibleProjects" :busy="busy" :save="saveFromList"
        @open-task="(project, task) => editorDialog?.openTask(project, task)" @delete-task="requestRemoval" @return-focus="focusSearch" />
      <TaskAgenda v-else-if="board && (view === 'today' || view === 'inbox' || view === 'upcoming')" :key="view" :view="view" :projects="visibleProjects"
        :busy="busy" :save="saveFromList" @open-task="(project, task) => editorDialog?.openTask(project, task)" @delete-task="requestRemoval"
        @return-focus="focusSelectedView" />
      <DragDropProvider v-else-if="board && view === 'projects'" :plugins="dragPlugins" @dragEnd="reorderBoard">
        <EmptyState v-if="!projects.length" title="暂无项目" />
        <div v-else ref="track" class="project-track" role="region" aria-label="项目列表" tabindex="0">
          <ProjectColumn v-for="(project, index) in projects" :key="project.id" :project="project" :busy="busy"
            :sort-index="index" :can-reorder="projects.length > 1" :save="saveFromList"
            @add="captureDialog?.showProject(project.id)" @edit="editorDialog?.openProject(project)" @remove="requestProjectRemoval(project)"
            @open-task="editorDialog?.openTask(project, $event)" />
        </div>
        <Button v-if="archives.length || archiveOpen" class="archive-trigger" size="sm" variant="ghost" aria-haspopup="dialog"
          @click="setArchiveOpen(true)">归档管理</Button>
        <Dialog v-if="archives.length || archiveOpen" :open="archiveOpen" title="归档管理" size="lg" @update:open="setArchiveOpen">
          <MessageHost v-if="archiveOpen" :queue="messages" />
          <div ref="archiveList" tabindex="-1">
            <EmptyState v-if="!archives.length" title="暂无归档项目" />
            <div v-else class="project-track archive-track" role="region" aria-label="归档项目列表" tabindex="0">
              <ProjectColumn v-for="(project, index) in archives" :key="project.id" :project="project" :busy="busy"
                :sort-index="index" :can-reorder="false" :save="saveFromList" @open-task="editorDialog?.openTask(project, $event)" @restored="focusArchive" />
            </div>
          </div>
        </Dialog>
      </DragDropProvider>
      <HabitPlanner v-if="hasOpenedHabits" ref="habitPlanner" :view="habitView" @return-focus="focusSelectedView" @saved="notifySaved" @failed="messages.error($event)" />
    </div>

    <TaskCaptureDialog ref="captureDialog" :busy="busy" :supports-planning="isLocal || board?.supportsPlanning === true"
      :destinations="activeDestinations" :save="save" />
    <TodoEditorDialog ref="editorDialog" :board="board" :session="sync.session.value" :active-destinations="activeDestinations"
      :is-local="isLocal" :busy="busy" :saving="saving" :save="save" :open-external="openExternal"
      @delete-task="requestRemoval" @reveal-project="revealProject" @restore-task-focus="focusRestoredTask"
      @restore-view-focus="focusCurrentView" @archived="focusBoard" @save-failure="(error, retry) => showSaveFailure(error, '继续编辑', retry)" />

    <ConfirmDialog v-if="projectRemovalId" v-model:open="projectRemovalOpen" title="删除项目" :description="projectRemovalDescription"
      confirm-label="确认删除" :error="projectRemovalError" :busy="busy" @confirm="removeProject" />
    <ConfirmDialog v-if="removalTarget" v-model:open="removalOpen" title="删除待办"
      :description="`删除「${removalTarget.title}」？删除后可在浮层提示里撤销。`"
      confirm-label="确认删除" :error="confirmRemovalError" :busy="saving" @confirm="removeTask" />
  </div>
</template>

<style scoped>
.project-todos-page {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-inline-size: 0;
  min-block-size: 0;
}
.project-todos-page:focus { outline: none; }
/* Reserve the standard button's space during search without changing its padding or width. */
.todo-create-action[inert] { visibility: hidden; }
.todo-view-content { display: flex; flex: 1; flex-direction: column; gap: 12px; min-block-size: 0; min-inline-size: 0; }
.todo-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; margin-block-end: 8px; }
.todo-search { position: relative; flex: 0 0 min(100%, 14rem); min-inline-size: 0; }
/* Keep the field width and right edge fixed when the clear affordance appears. */
.todo-search.has-query > .todo-search-field { padding-inline-end: 34px; }
.todo-search > button.todo-search-clear { position: absolute; inset-block-start: 50%; inset-inline-end: 4px; transform: translateY(-50%); }
.todo-search-clear { --zj-icon-size: 13px; }
.todo-search :deep(input::-webkit-search-cancel-button) { appearance: none; }
.project-track {
  display: grid;
  flex: 1;
  grid-auto-flow: column;
  grid-auto-columns: min(100%, 20rem);
  grid-template-rows: minmax(0, 1fr);
  gap: 12px;
  min-block-size: 12rem;
  min-inline-size: 0;
  padding-block: 1px 8px;
  overflow: auto hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}
.archive-track { block-size: min(24rem, 45dvh); }
.archive-trigger { align-self: flex-end; }
</style>
