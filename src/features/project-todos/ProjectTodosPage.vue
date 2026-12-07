<script setup lang="ts">
import { RestrictToHorizontalAxis } from '@dnd-kit/abstract/modifiers'
import { Accessibility } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragOverEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { ExternalLink, Plus, X } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'

import type { MoveOffset, ProjectBoard, ProjectTask, ProjectTodoCommand, ProjectTodosApi, TaskChecklistItem, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, DateTimeField, Dialog, EmptyState, IconButton, InlineNotice, LoadingState, PageHeading, SearchField, SegmentedControl, SelectField, TextareaField, TextField } from '../../ui'
import { createProjectTodoId, localProjectTodos } from './local-project-todos'
import HabitPlanner from './habits/HabitPlanner.vue'
import ProjectColumn from './ProjectColumn.vue'
import { projectCapacityNotice } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import { editableTaskFields, mergeTaskFields } from './task-editor'
import TaskAgenda from './TaskAgenda.vue'
import TaskCaptureDialog from './TaskCaptureDialog.vue'
import { checklistLimit, inboxProjectId, inboxLabel, taskCaptureTitles, taskLink, taskLinkLimit, taskPlan, taskPlanContent } from './task-planning'

type Editor =
  | { type: 'new' | 'project'; id: string; title: string }
  | { type: 'task'; projectId: string; destinationProjectId: string; id: string; title: string; description: string;
      dueDate: string; plannedDate: string; checklist: TaskChecklistItem[]; link: string }

const conflictNotice = '项目板已更新。请核对最新内容后重试。'
const views = [
  { value: 'today', label: '今天' }, { value: 'upcoming', label: '未来 7 天' }, { value: 'inbox', label: inboxLabel },
  { value: 'projects', label: '项目' }, { value: 'habits', label: '习惯' },
] as const
const viewKey = 'aye.project-todos.view'
function readView() {
  try { return views.find(item => item.value === localStorage.getItem(viewKey))?.value ?? 'today' }
  catch { return 'today' }
}
const dragModifiers = [RestrictToHorizontalAxis]
const dragAccessibility = Accessibility.configure({
  screenReaderInstructions: { draggable: '按空格拾取，用左右方向键移动。再次按空格放下，按 Esc 取消。' },
  announcements: {
    dragstart: () => '已拾取项目。',
    dragover: ({ operation: { target } }: DragOverEvent) => isSortable(target) ? `目标位置第 ${target.index + 1} 列。` : undefined,
    dragend: ({ canceled }: DragEndEvent) => canceled ? '已取消排序。' : '已放下项目。',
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
const board = shallowRef<ProjectBoard>()
const view = ref(readView())
watch(view, value => { try { localStorage.setItem(viewKey, value) } catch { /* Session state is still available. */ } })
const search = ref('')
const searching = computed(() => !!search.value.trim())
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
const habitPlanner = useTemplateRef('habitPlanner')
const createLabels = { ...taskCaptureTitles, projects: '新建项目', habits: '新建习惯' }
const showCreate = computed(() => !searching.value && (view.value === 'habits' || (!!api.value && !!board.value)))
const createDisabled = computed(() => view.value === 'habits' ? !habitPlanner.value?.canCreate : busy.value)

function createForView() {
  if (!showCreate.value || createDisabled.value) return
  if (view.value === 'projects') newProject()
  else if (view.value === 'habits') habitPlanner.value?.createGoal()
  else captureDialog.value?.show(view.value)
}
const projectDrafts = reactive(new Map<string, { title: string; attempt?: { id: string; title: string } }>())

function updateProjectDraft(projectId: string, title: string | undefined) {
  if (title === undefined) projectDrafts.delete(projectId)
  else {
    const draft = projectDrafts.get(projectId)
    if (draft) draft.title = title
    else projectDrafts.set(projectId, { title })
  }
}

async function submitProjectDraft(projectId: string) {
  const draft = projectDrafts.get(projectId)
  const title = draft?.title.trim()
  if (!draft || !title || busy.value) return
  // Retrying the same title can recover a write whose response was lost.
  const attempt = draft.attempt?.title === title ? draft.attempt : { id: createProjectTodoId(), title }
  draft.attempt = attempt
  const error = await save({ type: 'task.create', projectId, ...attempt })
  if (projectDrafts.get(projectId) !== draft) return
  if (error) return { error }
  projectDrafts.set(projectId, { title: '' })
  return { id: attempt.id }
}
const removed = shallowRef<{ projectId: string; task: ProjectTask; index: number }>()
const removalError = ref('')
const removalNotice = ref('')
const canRemove = computed(() => isLocal.value || board.value?.supportsTaskRemoval === true)
const loadedApi = shallowRef<ProjectTodosApi>()
let loadId = 0
const archiveOpen = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const reorderError = ref('')
const editor = ref<Editor>()
const taskBaseline = shallowRef<ReturnType<typeof editableTaskFields>>()
const conflictingFields = ref<string[]>([])
const reviewedChange = ref('')
const removeArmed = ref(false)
const showMore = ref(false)
const editorOpen = ref(false)
const editorError = ref('')
const linkError = ref('')
const stepTitle = ref('')
const formId = useId()
const page = useTemplateRef<HTMLElement>('page')
const track = useTemplateRef<HTMLElement>('track')
const archiveList = useTemplateRef<HTMLElement>('archiveList')
const editorForm = useTemplateRef<HTMLFormElement>('editorForm')
const toolbar = useTemplateRef<HTMLElement>('toolbar')
const searchBar = useTemplateRef<HTMLElement>('searchBar')

function focusSearch() {
  searchBar.value?.querySelector<HTMLInputElement>('input')?.focus()
}

function clearSearch() {
  search.value = ''
  focusSearch()
}
const projects = computed(() => board.value?.projects.filter(project => !project.archived && project.id !== inboxProjectId) ?? [])
const archives = computed(() => board.value?.projects.filter(project => project.archived) ?? [])
const activeDestinations = computed(() => [{ value: inboxProjectId, label: inboxLabel }, ...projects.value.map(({ id, title }) => ({ value: id, label: title }))])
const destinations = computed(() => editProject.value?.archived
  ? [...activeDestinations.value, { value: editProject.value.id, label: editProject.value.title }]
  : activeDestinations.value)
const editProject = computed(() => {
  const draft = editor.value
  const id = draft?.type === 'task' ? draft.projectId : draft?.id
  return board.value?.projects.find(project => project.id === id)
})
const archivedEditor = computed(() => editProject.value?.archived ?? false)
const editTask = computed(() => editProject.value?.tasks.find(task => task.id === editor.value?.id))
const editableTasks = computed(() => editProject.value?.tasks.filter(task => task.completed === editTask.value?.completed) ?? [])
const taskPosition = computed(() => editableTasks.value.findIndex(task => task.id === editor.value?.id))
const busy = computed(() => loading.value || saving.value || !api.value || api.value !== loadedApi.value)
const editorTitle = computed(() => editor.value?.type === 'task' ? '任务详情' : editor.value?.type === 'project' ? '项目设置' : '新建项目')
const taskLinkInput = computed({
  get: () => editor.value?.type === 'task' ? editor.value.link : '',
  set: (link: string) => {
    if (editor.value?.type === 'task') editor.value.link = link
    linkError.value = ''
  },
})
const savedLink = computed(() => {
  const link = taskLink(editTask.value?.plan?.link)
  if (editor.value?.type === 'task' && editor.value.link === link) return link
})
const checklistProgress = computed(() => editor.value?.type === 'task'
  ? editor.value.checklist.filter(item => item.completed).length : 0)

watch(props.sync.session, () => {
  captureDialog.value?.reset()
  projectDrafts.clear()
  removed.value = undefined
  removalError.value = ''
  removalNotice.value = ''
  editorOpen.value = false
})
watch(api, available => { if (available) void load() }, { immediate: true })
let lastFocusRefresh = 0
function refreshOnFocus() {
  if (syncState.value.kind !== 'ready' || editorOpen.value || captureDialog.value?.isOpen || archiveOpen.value || saving.value || Date.now() - lastFocusRefresh < 15_000) return
  lastFocusRefresh = Date.now()
  void props.sync.refresh()
}
onMounted(() => {
  refreshOnFocus()
  window.addEventListener('focus', refreshOnFocus)
})
onUnmounted(() => window.removeEventListener('focus', refreshOnFocus))

function message(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试。'
}

async function load() {
  const current = api.value
  if (!current) return
  const request = ++loadId
  loading.value = true
  loadError.value = ''
  try {
    const next = await current.load()
    if (request !== loadId || current !== api.value) return
    board.value = next
    loadedApi.value = current
  } catch (error) {
    if (request === loadId && current === api.value) loadError.value = message(error)
  } finally {
    if (request === loadId) loading.value = false
  }
}

async function save(command: ProjectTodoCommand) {
  const current = api.value
  if (!current || busy.value || !board.value) return '请等待当前操作完成。'
  const session = props.sync.session.value
  saving.value = true
  try {
    const result = await current.save(board.value.revision, command)
    if (session === props.sync.session.value && current === api.value && current === loadedApi.value) board.value = result.board
    return result.status === 'saved' ? '' : conflictNotice
  } catch (error) {
    return message(error)
  } finally {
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

async function reorderProjects(event: DragEndEvent) {
  const { source, target } = event.operation
  if (event.canceled || !isSortable(source) || !isSortable(target)) return
  const { id, handle } = source
  const { index } = target
  if (typeof id !== 'string' || source.index === index) return
  const restoreFocus = document.activeElement === handle
  reorderError.value = await save({ type: 'project.reorder', id, index })
  if (reorderError.value) return
  await nextTick()
  revealProject(id)
  if (restoreFocus && handle instanceof HTMLElement && document.activeElement === document.body) {
    handle.focus({ preventScroll: true })
  }
}

async function openEditor(draft: Editor) {
  editor.value = draft
  conflictingFields.value = []
  reviewedChange.value = ''
  removeArmed.value = false
  showMore.value = draft.type === 'task' && Boolean(draft.description || draft.dueDate || draft.checklist.length || draft.link || archivedEditor.value)
  editorError.value = ''
  linkError.value = ''
  stepTitle.value = ''
  editorOpen.value = true
  await nextTick()
  editorForm.value?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus()
}

function newProject() {
  void openEditor({ type: 'new', id: createProjectTodoId(), title: '' })
}

function openTask(project: TodoProject, task: ProjectTask) {
  const baseline = editableTaskFields(task)
  taskBaseline.value = baseline
  void openEditor({ ...editableTaskFields(task), type: 'task', projectId: project.id, destinationProjectId: project.id, id: task.id })
}

function addChecklistItem() {
  const draft = editor.value
  const title = stepTitle.value.trim()
  if (draft?.type !== 'task' || !title || busy.value || archivedEditor.value || draft.checklist.length >= checklistLimit) return
  draft.checklist.push({ id: createProjectTodoId(), title, completed: false })
  stepTitle.value = ''
}

function removeChecklistItem(index: number) {
  if (editor.value?.type === 'task' && !busy.value && !archivedEditor.value) editor.value.checklist.splice(index, 1)
}

async function openSavedLink() {
  if (!savedLink.value || !props.openExternal) return
  linkError.value = ''
  try { await props.openExternal(savedLink.value) }
  catch { linkError.value = '无法打开系统浏览器。' }
}

async function submitEditor(overwrite = false) {
  const draft = editor.value
  if (!draft || busy.value || archivedEditor.value) return
  const title = draft.title.trim()
  if (!title) return
  if (draft.type === 'task') {
    const latest = editTask.value
    const base = taskBaseline.value
    if (!latest || !base) {
      editorError.value = '此任务已被移动或删除。请关闭详情并在最新清单中确认。'
      return
    }
    const link = draft.link.trim()
    if (link && !taskLink(link)) {
      showMore.value = true
      linkError.value = '请输入完整的 HTTP 或 HTTPS 链接。'
      return
    }
    if (stepTitle.value.trim()) addChecklistItem()
    const { merged, conflicts } = mergeTaskFields(base, { ...draft, title, link }, editableTaskFields(latest))
    conflictingFields.value = conflicts
    const review = JSON.stringify([board.value?.revision, merged, draft.destinationProjectId])
    if (conflicts.length && (!overwrite || reviewedChange.value !== review)) {
      reviewedChange.value = review
      editorError.value = conflictNotice
      return
    }
    conflictingFields.value = []
    reviewedChange.value = ''
    const plan = taskPlan(merged.plannedDate || null, merged.checklist, merged.link || null)
    const planChanged = JSON.stringify(taskPlanContent(plan ?? undefined)) !== JSON.stringify(taskPlanContent(latest.plan))
    editorError.value = await save({ type: 'task.edit', projectId: draft.projectId, id: draft.id, title: merged.title,
      description: merged.description, dueDate: merged.dueDate || null, ...(planChanged && { plan }),
      ...(draft.destinationProjectId !== draft.projectId && { destinationProjectId: draft.destinationProjectId }) })
  } else {
    editorError.value = await save({ type: draft.type === 'new' ? 'project.create' : 'project.rename', id: draft.id, title })
  }
  if (editorError.value) return
  editorOpen.value = false
  if (draft.type === 'task' && draft.destinationProjectId !== draft.projectId) {
    await nextTick()
    if (document.activeElement === document.body) {
      if (searching.value) focusSearch()
      else focusSelectedView()
    }
  }
  if (draft.type === 'new') {
    await nextTick()
    revealProject(draft.id)
  }
}

async function archiveProject() {
  const project = editProject.value
  if (!project || busy.value) return
  editorError.value = await save({ type: 'project.archive', id: project.id, archived: true })
  if (editorError.value) return
  editorOpen.value = false
  await nextTick()
  focusBoard()
}

async function armRemoval(armed: boolean) {
  removeArmed.value = armed
  await nextTick(() => page.value?.querySelector<HTMLElement>(armed ? '.task-delete-confirm' : '.task-delete-trigger')?.focus())
}

async function removeTask() {
  const project = editProject.value
  const task = editTask.value
  if (!project || !task || busy.value || archivedEditor.value || !canRemove.value || !removeArmed.value) return
  const index = project.tasks.indexOf(task)
  const session = props.sync.session.value
  const error = await save({ type: 'task.delete', projectId: project.id, id: task.id })
  if (props.sync.session.value !== session) return
  editorError.value = error
  if (error) {
    if (error === conflictNotice) await armRemoval(false)
    return
  }
  removed.value = { projectId: project.id, index, task }
  removalNotice.value = `已删除「${task.title}」`
  removalError.value = ''
  editorOpen.value = false
  await nextTick(() => page.value?.querySelector<HTMLElement>('.task-undo button')?.focus())
}

async function undoRemoval(event: MouseEvent) {
  const entry = removed.value
  if (!entry || busy.value || !canRemove.value) return
  const session = props.sync.session.value
  const trigger = event.currentTarget
  const error = await save({ type: 'task.restore', ...entry, id: entry.task.id })
  if (props.sync.session.value !== session || removed.value !== entry) return
  removalError.value = error
  if (error) return
  const restoreFocus = document.activeElement === trigger
  removed.value = undefined
  removalNotice.value = `已恢复「${entry.task.title}」`
  await nextTick()
  if (!restoreFocus || props.sync.session.value !== session || document.activeElement !== document.body || !page.value) return
  const agendaKey = CSS.escape(`${entry.projectId}:${entry.task.id}`)
  const agendaTitle = page.value.querySelector<HTMLButtonElement>(`[data-task-key="${agendaKey}"] .agenda-title`)
  const column = document.getElementById(`project-todos-${entry.projectId}`)
  const projectTitle = page.value.contains(column)
    ? column?.querySelector<HTMLButtonElement>(`[data-task-id="${CSS.escape(entry.task.id)}"] .task-title`)
    : undefined
  const title = agendaTitle ?? projectTitle
  if (title?.getClientRects().length && !title.closest('details:not([open])')) title.focus()
  else if (searching.value) focusSearch()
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

async function moveTask(offset: MoveOffset) {
  const draft = editor.value
  const index = taskPosition.value + offset
  if (draft?.type !== 'task' || busy.value || archivedEditor.value || index < 0 || index >= editableTasks.value.length) return
  editorError.value = await save({ type: 'task.move', projectId: draft.projectId, id: draft.id, offset })
}
</script>

<template>
  <div ref="page" class="project-todos-page" tabindex="-1">
    <PageHeading :title="title" :description="isLocal ? '本机保存' : undefined">
      <template #actions>
        <Button class="todo-create-action" variant="primary" size="sm" aria-haspopup="dialog" :aria-disabled="createDisabled"
          :inert="!showCreate" @click="createForView">
          <template #icon><Plus class="zj-icon" aria-hidden="true" /></template>
          {{ createLabels[view] }}
        </Button>
      </template>
    </PageHeading>

    <LoadingState v-if="syncState.kind === 'checking'" label="正在核对本机与云端清单…" />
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
    <InlineNotice v-if="removalNotice" class="task-undo" tone="success">
      <span role="status">{{ removalNotice }}</span>
      <template v-if="removed" #actions><Button size="sm" :aria-disabled="busy || !canRemove" @click="undoRemoval">撤销删除</Button></template>
    </InlineNotice>
    <InlineNotice v-if="removalError" role="alert" tone="warning">未恢复 · {{ removalError }}</InlineNotice>
    <TaskAgenda v-if="board && searching" key="search" view="search" :query="search" :projects="board.projects" :busy="busy" :save="save"
      @open-task="openTask" @return-focus="focusSearch" />
    <div v-else class="todo-view-content">
      <TaskAgenda v-if="board && (view === 'today' || view === 'inbox' || view === 'upcoming')" :key="view" :view="view" :projects="board.projects"
        :busy="busy" :save="save" @open-task="openTask" @return-focus="focusSelectedView" />
      <DragDropProvider v-else-if="board && view === 'projects'" :modifiers="dragModifiers" :plugins="dragPlugins" @dragEnd="reorderProjects">
        <InlineNotice v-if="reorderError" role="alert" tone="warning">顺序未保存 · {{ reorderError }}</InlineNotice>
        <EmptyState v-if="!projects.length" title="暂无项目" description="新增一个项目，即可在项目列中添加任务。" />
        <div v-else ref="track" class="project-track" role="region" aria-label="项目列表" tabindex="0">
          <ProjectColumn v-for="(project, index) in projects" :key="project.id" :project="project" :busy="busy"
            :sort-index="index" :can-reorder="projects.length > 1" :save="save"
            :draft="projectDrafts.get(project.id)?.title" :submit-draft="submitProjectDraft" @update:draft="updateProjectDraft(project.id, $event)"
            @edit="openEditor({ type: 'project', id: project.id, title: project.title })" @open-task="openTask(project, $event)" />
        </div>
        <Button v-if="archives.length || archiveOpen" class="archive-trigger" size="sm" variant="ghost" aria-haspopup="dialog"
          @click="setArchiveOpen(true)">归档管理</Button>
        <Dialog v-if="archives.length || archiveOpen" :open="archiveOpen" title="归档管理" size="lg" @update:open="setArchiveOpen">
          <div ref="archiveList" tabindex="-1">
            <EmptyState v-if="!archives.length" title="暂无归档项目" />
            <div v-else class="project-track archive-track" role="region" aria-label="归档项目列表" tabindex="0">
              <ProjectColumn v-for="(project, index) in archives" :key="project.id" :project="project" :busy="busy"
                :sort-index="index" :can-reorder="false" :save="save" @open-task="openTask(project, $event)" @restored="focusArchive" />
            </div>
          </div>
        </Dialog>
      </DragDropProvider>
      <HabitPlanner v-if="view === 'habits' || view === 'today' || view === 'upcoming'" ref="habitPlanner" :view="view" @return-focus="focusSelectedView" />
    </div>

    <TaskCaptureDialog ref="captureDialog" :busy="busy" :destinations="activeDestinations" :save="save" />
    <Dialog v-if="editor" v-model:open="editorOpen" :title="editorTitle" :size="editor.type === 'task' ? 'lg' : undefined" :dismissible="!saving">
      <form :id="formId" ref="editorForm" class="editor-form" @submit.prevent="submitEditor()">
        <TextField v-model="editor.title" :label="editor.type === 'task' ? '任务标题' : '项目名称'"
          maxlength="80" required :readonly="busy || archivedEditor" />
        <template v-if="editor.type === 'task'">
          <SelectField v-model="editor.destinationProjectId" label="所属项目" :options="destinations" :disabled="busy || archivedEditor" />
          <DateTimeField v-model="editor.plannedDate" label="计划处理日" min="0001-01-01" max="9999-12-31" :readonly="busy || archivedEditor" />
          <details class="task-more" :open="showMore" @toggle="showMore = ($event.currentTarget as HTMLDetailsElement).open">
            <summary>更多任务设置</summary>
            <div class="task-more-fields">
              <DateTimeField v-model="editor.dueDate" label="截止日期（可选）" min="0001-01-01" max="9999-12-31" :readonly="busy || archivedEditor" />
              <TextareaField v-model="editor.description" label="任务说明" maxlength="1500" :readonly="busy || archivedEditor" />
              <fieldset class="task-checklist">
                <legend>检查项 <span v-if="editor.checklist.length">{{ checklistProgress }}/{{ editor.checklist.length }}</span></legend>
                <ul v-if="editor.checklist.length">
                  <li v-for="(item, index) in editor.checklist" :key="item.id">
                    <Checkbox v-model="item.completed" :label="item.title" :disabled="busy || archivedEditor" />
                    <IconButton v-if="!archivedEditor" :icon="X" size="sm" :label="`移除检查项：${item.title}`" :disabled="busy"
                      @click="removeChecklistItem(index)" />
                  </li>
                </ul>
                <div v-if="!archivedEditor && editor.checklist.length < checklistLimit" class="checklist-entry">
                  <input v-model="stepTitle" class="zj-field-control" placeholder="添加一个步骤" aria-label="新检查项" maxlength="80"
                    :readonly="busy" @keydown.enter.prevent="addChecklistItem" />
                  <Button size="sm" :disabled="busy || !stepTitle.trim()" @click="addChecklistItem">添加检查项</Button>
                </div>
              </fieldset>
              <div class="task-link">
                <TextField v-model="taskLinkInput" type="url" label="关联链接" placeholder="https://…" autocomplete="off"
                  :maxlength="taskLinkLimit" :readonly="busy || archivedEditor" :error="linkError" />
                <template v-if="savedLink">
                  <Button v-if="openExternal" size="sm" variant="ghost" @click="openSavedLink">
                    <template #icon><ExternalLink class="zj-icon" aria-hidden="true" /></template>打开链接
                  </Button>
                  <a v-else :href="savedLink" target="_blank" rel="noopener noreferrer">打开链接</a>
                </template>
              </div>
              <div v-if="!archivedEditor && editProject?.id !== inboxProjectId" class="editor-order" role="group" aria-label="任务顺序">
                <Button size="sm" :aria-disabled="busy || taskPosition < 1" @click="moveTask(-1)">上移任务</Button>
                <Button size="sm" :aria-disabled="busy || taskPosition >= editableTasks.length - 1" @click="moveTask(1)">下移任务</Button>
              </div>
            </div>
          </details>
          <InlineNotice v-if="removeArmed" tone="warning">确认删除此任务？关闭当前清单前可以撤销最近一次删除。
            <template #actions>
              <Button size="sm" :disabled="busy" @click="armRemoval(false)">保留任务</Button>
              <Button class="task-delete-confirm" size="sm" variant="primary" :disabled="busy" @click="removeTask">确认删除</Button>
            </template>
          </InlineNotice>
          <InlineNotice v-if="conflictingFields.length" role="alert" tone="warning">
            另一端也修改了：{{ conflictingFields.join('、') }}。其余字段会保留最新内容。
            <template #actions><Button size="sm" :disabled="busy" @click="submitEditor(true)">使用我的修改</Button></template>
          </InlineNotice>
        </template>
        <InlineNotice v-if="editorError" role="alert" tone="warning">未保存 · {{ editorError }}</InlineNotice>
        <details v-if="editorError === conflictNotice && editProject" class="latest-version" :open="conflictingFields.length > 0">
          <summary>{{ isLocal ? '查看本机最新版本' : '查看服务端版本' }}</summary>
          <dl v-if="editor?.type === 'task' && editTask">
            <dt>标题</dt><dd>{{ editTask.title }}</dd>
            <dt>说明</dt><dd>{{ editTask.description || '无' }}</dd>
            <dt>计划处理日</dt><dd>{{ editTask.plan?.date || '无' }}</dd>
            <dt>截止日期</dt><dd>{{ editTask.dueDate || '无' }}</dd>
            <dt v-if="editTask.plan?.checklist.length">检查项</dt>
            <dd v-if="editTask.plan?.checklist.length"><ul><li v-for="item in editTask.plan.checklist" :key="item.id">{{ item.title }} · {{ item.completed ? '已完成' : '待完成' }}</li></ul></dd>
            <dt v-if="editTask.plan?.link">关联链接</dt><dd v-if="editTask.plan?.link">{{ editTask.plan.link }}</dd>
            <dt>当前顺序</dt><dd>第 {{ taskPosition + 1 }} 项 · {{ editTask.completed ? '已完成' : '待完成' }}</dd>
          </dl>
          <dl v-else>
            <dt>项目名称</dt><dd>{{ editProject.title }}</dd>
            <dt>状态</dt><dd>{{ editProject.archived ? '已归档' : '进行中' }}</dd>
          </dl>
        </details>
      </form>
      <template #footer>
        <div v-if="editor" class="editor-actions">
          <Button v-if="editor.type === 'task' && !archivedEditor && canRemove && editTask && !removeArmed" size="sm" variant="ghost"
            class="task-delete-trigger" :disabled="busy" @click="armRemoval(true)">删除任务</Button>
          <Button v-if="editor.type === 'project' && !archivedEditor" variant="ghost" :aria-disabled="busy" @click="archiveProject">归档项目</Button>
          <Button class="editor-cancel" :aria-disabled="saving" @click="!saving && (editorOpen = false)">{{ archivedEditor ? '关闭' : '取消' }}</Button>
          <Button v-if="!archivedEditor" type="submit" variant="primary" :form="formId"
            :disabled="!editor.title.trim()" :aria-disabled="busy">{{ editor.type === 'new' ? '创建项目' : '保存' }}</Button>
        </div>
      </template>
    </Dialog>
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
.todo-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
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
  scrollbar-width: thin;
}
.archive-track { block-size: min(24rem, 45dvh); }
.archive-trigger { align-self: flex-end; }
.editor-form { display: grid; gap: 12px; }
.task-more { padding: 8px 10px; border: 1px solid var(--zj-border); border-radius: 7px; }
.task-more summary { cursor: pointer; font-size: 13px; }
.task-more-fields { display: grid; gap: 12px; margin-block-start: 10px; }
.task-checklist { display: grid; gap: 8px; min-inline-size: 0; margin: 0; padding: 8px 10px 10px; border: 1px solid var(--zj-border); border-radius: 8px; }
.task-checklist legend { font-size: 13px; padding-inline: 3px; }
.task-checklist legend span { margin-inline-start: 5px; color: var(--zj-muted); }
.task-checklist ul, .latest-version ul { list-style: none; margin: 0; padding: 0; }
.task-checklist li { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-block-size: 28px; }
.checklist-entry, .task-link { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; }
.checklist-entry { align-items: center; }
.checklist-entry input { min-inline-size: 0; }
.task-link :deep(.zj-field) { grid-column: 1 / -1; }
.task-link:has(> a, > button) :deep(.zj-field) { grid-column: 1; }
.task-link a { padding-block: 7px; font-size: 12px; color: var(--zj-ink); }
.editor-order, .editor-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.editor-cancel { margin-inline-start: auto; }
.latest-version { padding: 8px 10px; border: 1px solid var(--zj-border); border-radius: 7px; font-size: 12px; }
.latest-version summary { cursor: pointer; }
.latest-version dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 5px 10px; margin: 8px 0 0; }
.latest-version dd { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.editor-form :deep(button[aria-disabled='true']),
.editor-actions :deep(button[aria-disabled='true']) { opacity: .5; }
</style>
