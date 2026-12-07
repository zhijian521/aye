<script setup lang="ts">
import { Accessibility } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { ExternalLink, Plus, X } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'

import type { MoveOffset, ProjectBoard, ProjectTask, ProjectTodoCommand, TaskChecklistItem, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, ConfirmDialog, DateTimeField, Dialog, EmptyState, IconButton, InlineNotice, LoadingState, MessageHost, PageHeading, SearchField, SegmentedControl, SelectField, TextareaField, TextField } from '../../ui'
import { applyProjectTodoCommand, createProjectTodoId, localProjectTodos } from './local-project-todos'
import HabitPlanner from './habits/HabitPlanner.vue'
import ProjectColumn from './ProjectColumn.vue'
import { isTodoReorder, previewsCloudWrite, projectCapacityNotice } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import { editableProjectFields, editableTaskFields, mergeProjectFields, mergeTaskFields } from './task-editor'
import TaskAgenda from './TaskAgenda.vue'
import TaskCaptureDialog from './TaskCaptureDialog.vue'
import { checklistLimit, inboxProjectId, inboxLabel, localDate, taskCaptureTitles, taskLink, taskLinkLimit, taskPlan, taskPlanContent } from './task-planning'

type Editor =
  | ({ type: 'new' | 'project'; id: string } & ReturnType<typeof editableProjectFields>)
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
let undoMessageId: number | undefined
const messageHost = useTemplateRef('messageHost')
const canEditProjectDetails = computed(() => isLocal.value || board.value?.supportsProjectDetails === true)
let loadId = 0
const archiveOpen = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const editor = ref<Editor>()
const projectBaseline = shallowRef<ReturnType<typeof editableProjectFields>>()
const taskBaseline = shallowRef<ReturnType<typeof editableTaskFields>>()
const conflictingFields = ref<string[]>([])
const reviewedChange = ref('')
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
const projects = computed(() => visibleProjects.value.filter(project => !project.archived && project.id !== inboxProjectId))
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
const busy = computed(() => loading.value || saving.value || props.sync.writing.value || !api.value || !board.value)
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
  localPreview.value = undefined
  captureDialog.value?.reset()
  projectRemovalId.value = undefined
  projectRemovalOpen.value = false
  removalOpen.value = false
  removalTarget.value = undefined
  undoMessageId = undefined
  editorOpen.value = false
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
  if (syncState.value.kind !== 'ready' || props.sync.writing.value || editorOpen.value || captureDialog.value?.isOpen || archiveOpen.value || removalOpen.value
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

async function openEditor(draft: Editor) {
  editor.value = draft
  conflictingFields.value = []
  reviewedChange.value = ''
  showMore.value = draft.type === 'task' && Boolean(draft.description || draft.dueDate || draft.checklist.length || draft.link || archivedEditor.value)
  editorError.value = ''
  linkError.value = ''
  stepTitle.value = ''
  editorOpen.value = true
  await nextTick()
  editorForm.value?.querySelector<HTMLElement>('.zj-field-control:not(:disabled)')?.focus()
}

function newProject() {
  void openEditor({ type: 'new', id: createProjectTodoId(), title: '', description: '', dueDate: '' })
}

function openProject(project: TodoProject) {
  const baseline = editableProjectFields(project)
  projectBaseline.value = baseline
  void openEditor({ type: 'project', id: project.id, ...baseline })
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

function reviewChanges(conflicts: string[], fields: unknown[], overwrite: boolean) {
  const review = JSON.stringify([board.value?.revision, ...fields])
  if (conflicts.length && (!overwrite || reviewedChange.value !== review)) {
    conflictingFields.value = conflicts
    reviewedChange.value = review
    editorError.value = conflictNotice
    return false
  }
  conflictingFields.value = []
  reviewedChange.value = ''
  return true
}

async function submitEditor(overwrite = false) {
  const draft = editor.value
  if (!draft || busy.value || archivedEditor.value) return
  const title = draft.title.trim()
  if (!title) return
  let command: ProjectTodoCommand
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
    if (!reviewChanges(conflicts, [merged, draft.destinationProjectId], overwrite)) return
    const plan = taskPlan(merged.plannedDate || null, merged.checklist, merged.link || null)
    const planChanged = JSON.stringify(taskPlanContent(plan ?? undefined)) !== JSON.stringify(taskPlanContent(latest.plan))
    command = { type: 'task.edit', projectId: draft.projectId, id: draft.id, title: merged.title,
      description: merged.description, dueDate: merged.dueDate || null, ...(planChanged && { plan }),
      ...(draft.destinationProjectId !== draft.projectId && { destinationProjectId: draft.destinationProjectId }) }
  } else if (draft.type === 'new') {
    const description = draft.description.trim()
    if (!canEditProjectDetails.value && (description || draft.dueDate)) {
      editorError.value = '当前账号服务不支持项目说明和截止日期。'
      return
    }
    command = { type: 'project.create', id: draft.id, title,
      ...(description && { description }), ...(draft.dueDate && { dueDate: draft.dueDate }) }
  } else {
    const project = editProject.value
    const base = projectBaseline.value
    if (!project || !base) {
      editorError.value = '项目不存在，请关闭设置并查看最新清单。'
      return
    }
    const latest = editableProjectFields(project)
    const { merged, conflicts } = mergeProjectFields(base, { title, description: draft.description.trim(), dueDate: draft.dueDate }, latest)
    if (!reviewChanges(conflicts, [merged], overwrite)) return
    const details = {
      ...(merged.description !== latest.description && { description: merged.description }),
      ...(merged.dueDate !== latest.dueDate && { dueDate: merged.dueDate || null }),
    }
    const hasDetails = Object.keys(details).length > 0
    if (hasDetails && !canEditProjectDetails.value) {
      editorError.value = '当前账号服务不支持项目说明和截止日期。'
      return
    }
    command = hasDetails ? { type: 'project.edit', id: draft.id, title: merged.title, ...details }
      : { type: 'project.rename', id: draft.id, title: merged.title }
  }
  const session = props.sync.session.value
  const closeEarly = !isLocal.value && previewsCloudWrite(command)
  const originalProject = projectBaseline.value
  const originalTask = taskBaseline.value
  const operation = save(command)
  const closeEditor = async () => {
    editorOpen.value = false
    await nextTick()
    if (document.activeElement === document.body) {
      if (draft.type === 'task') focusRestoredTask(draft.destinationProjectId, draft.id)
      else focusCurrentView()
    }
  }
  if (closeEarly) await closeEditor()
  const error = await operation
  if (!active || props.sync.session.value !== session) return
  if (error) {
    if (!closeEarly) editorError.value = error
    else showSaveFailure(error, '继续编辑', () => {
      projectBaseline.value = originalProject
      taskBaseline.value = originalTask
      void openEditor(draft)
      editorError.value = error
    })
    return
  }
  if (!closeEarly) await closeEditor()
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
    editorOpen.value = false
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

async function moveTask(offset: MoveOffset) {
  const draft = editor.value
  const index = taskPosition.value + offset
  if (draft?.type !== 'task' || busy.value || archivedEditor.value || index < 0 || index >= editableTasks.value.length) return
  editorError.value = await save({ type: 'task.move', projectId: draft.projectId, id: draft.id, offset })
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
        @open-task="openTask" @delete-task="requestRemoval" @return-focus="focusSearch" />
      <TaskAgenda v-else-if="board && (view === 'today' || view === 'inbox' || view === 'upcoming')" :key="view" :view="view" :projects="visibleProjects"
        :busy="busy" :save="saveFromList" @open-task="openTask" @delete-task="requestRemoval" @return-focus="focusSelectedView" />
      <DragDropProvider v-else-if="board && view === 'projects'" :plugins="dragPlugins" @dragEnd="reorderBoard">
        <EmptyState v-if="!projects.length" title="暂无项目" />
        <div v-else ref="track" class="project-track" role="region" aria-label="项目列表" tabindex="0">
          <ProjectColumn v-for="(project, index) in projects" :key="project.id" :project="project" :busy="busy"
            :sort-index="index" :can-reorder="projects.length > 1" :save="saveFromList"
            @add="captureDialog?.showProject(project.id)" @edit="openProject(project)" @remove="requestProjectRemoval(project)"
            @open-task="openTask(project, $event)" />
        </div>
        <Button v-if="archives.length || archiveOpen" class="archive-trigger" size="sm" variant="ghost" aria-haspopup="dialog"
          @click="setArchiveOpen(true)">归档管理</Button>
        <Dialog v-if="archives.length || archiveOpen" :open="archiveOpen" title="归档管理" size="lg" @update:open="setArchiveOpen">
          <MessageHost v-if="archiveOpen" :queue="messages" />
          <div ref="archiveList" tabindex="-1">
            <EmptyState v-if="!archives.length" title="暂无归档项目" />
            <div v-else class="project-track archive-track" role="region" aria-label="归档项目列表" tabindex="0">
              <ProjectColumn v-for="(project, index) in archives" :key="project.id" :project="project" :busy="busy"
                :sort-index="index" :can-reorder="false" :save="saveFromList" @open-task="openTask(project, $event)" @restored="focusArchive" />
            </div>
          </div>
        </Dialog>
      </DragDropProvider>
      <HabitPlanner v-if="hasOpenedHabits" ref="habitPlanner" :view="habitView" @return-focus="focusSelectedView" @saved="notifySaved" @failed="messages.error($event)" />
    </div>

    <TaskCaptureDialog ref="captureDialog" :busy="busy" :destinations="activeDestinations" :save="save" />
    <Dialog v-if="editor" v-model:open="editorOpen" :title="editorTitle" :dismissible="!saving">
      <form :id="formId" ref="editorForm" class="editor-form" @submit.prevent="submitEditor()">
        <TextareaField v-if="editor.type === 'task'" v-model="editor.title" label="任务标题"
          :rows="3" maxlength="80" required :readonly="busy || archivedEditor" />
        <TextField v-else v-model="editor.title" label="项目名称"
          maxlength="80" required :readonly="busy || archivedEditor" />
        <template v-if="editor.type === 'task'">
          <p v-if="editTask?.completedOn" class="task-completed-date">完成于 <time :datetime="editTask.completedOn">{{ editTask.completedOn }}</time></p>
          <div class="task-field-pair">
            <SelectField v-model="editor.destinationProjectId" label="所属项目" :options="destinations" :disabled="busy || archivedEditor" />
            <DateTimeField v-model="editor.plannedDate" label="计划处理日" min="0001-01-01" max="9999-12-31" :readonly="busy || archivedEditor" />
          </div>
          <details class="task-more" :open="showMore" @toggle="showMore = ($event.currentTarget as HTMLDetailsElement).open">
            <summary>更多任务设置</summary>
            <div class="task-more-fields">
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
              <div class="task-field-pair">
                <DateTimeField v-model="editor.dueDate" label="截止日期（可选）" min="0001-01-01" max="9999-12-31" :readonly="busy || archivedEditor" />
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
              </div>
              <div v-if="!archivedEditor && editProject?.id !== inboxProjectId" class="editor-order" role="group" aria-label="任务顺序">
                <Button size="sm" :aria-disabled="busy || taskPosition < 1" @click="moveTask(-1)">上移任务</Button>
                <Button size="sm" :aria-disabled="busy || taskPosition >= editableTasks.length - 1" @click="moveTask(1)">下移任务</Button>
              </div>
            </div>
          </details>
        </template>
        <template v-if="editor && editor.type !== 'task' && (canEditProjectDetails || editor.description || editor.dueDate)">
          <TextareaField v-model="editor.description" label="项目说明（可选）" placeholder="记录项目目标或背景" maxlength="1500"
            :readonly="busy || !canEditProjectDetails" />
          <DateTimeField v-model="editor.dueDate" label="项目截止日期（可选）" min="0001-01-01" max="9999-12-31"
            :readonly="busy || !canEditProjectDetails" />
        </template>
        <p v-if="editor && editor.type !== 'task' && !canEditProjectDetails" class="project-detail-availability">更新账号服务后，可填写项目说明和截止日期。</p>
        <InlineNotice v-if="conflictingFields.length" role="alert" tone="warning">
          另一端也修改了：{{ conflictingFields.join('、') }}。其余字段会保留最新内容。
          <template #actions><Button size="sm" :disabled="busy" @click="submitEditor(true)">使用我的修改</Button></template>
        </InlineNotice>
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
            <dt>说明</dt><dd>{{ editProject.description || '无' }}</dd>
            <dt>截止日期</dt><dd>{{ editProject.dueDate || '无' }}</dd>
            <dt>状态</dt><dd>{{ editProject.archived ? '已归档' : '进行中' }}</dd>
          </dl>
        </details>
      </form>
      <template #footer>
        <div v-if="editor" class="editor-actions">
          <Button v-if="editor.type === 'task' && editProject && !archivedEditor && editTask" size="sm" variant="ghost"
            :disabled="busy" @click="requestRemoval(editProject, editTask)">删除待办</Button>
          <Button v-if="editor.type === 'project' && !archivedEditor" variant="ghost" :aria-disabled="busy" @click="archiveProject">归档项目</Button>
          <Button class="editor-cancel" :aria-disabled="saving" @click="!saving && (editorOpen = false)">{{ archivedEditor ? '关闭' : '取消' }}</Button>
          <Button v-if="!archivedEditor" type="submit" variant="primary" :form="formId"
            :disabled="!editor.title.trim()" :aria-disabled="busy">{{ editor.type === 'new' ? '创建项目' : '保存' }}</Button>
        </div>
      </template>
    </Dialog>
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
.editor-form { display: grid; gap: 12px; }
.task-completed-date, .project-detail-availability { margin: 0; color: var(--zj-muted); font-size: 12px; }
.task-more { padding: 8px 10px; border: 1px solid var(--zj-border); border-radius: 7px; }
.task-more summary { cursor: pointer; font-size: 13px; }
.task-more-fields { display: grid; gap: 12px; margin-block-start: 10px; }
.task-checklist { display: grid; gap: 8px; min-inline-size: 0; margin: 0; padding: 8px 10px 10px; border: 1px solid var(--zj-border); border-radius: 8px; }
.task-checklist legend { font-size: 13px; padding-inline: 3px; }
.task-checklist legend span { margin-inline-start: 5px; color: var(--zj-muted); }
.task-checklist ul, .latest-version ul { list-style: none; margin: 0; padding: 0; }
.task-checklist li { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-block-size: 28px; }
.task-field-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); gap: 10px; align-items: start; }
.task-field-pair > * { min-inline-size: 0; }
.checklist-entry { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.checklist-entry input { flex: 1 1 8rem; min-inline-size: 0; }
.task-link { display: grid; gap: 4px; }
.task-link > :is(a, button) { justify-self: start; }
.task-link a { font-size: 12px; color: var(--zj-ink); }
.editor-order, .editor-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.editor-cancel { margin-inline-start: auto; }
.latest-version { padding: 8px 10px; border: 1px solid var(--zj-border); border-radius: 7px; font-size: 12px; }
.latest-version summary { cursor: pointer; }
.latest-version dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 5px 10px; margin: 8px 0 0; }
.latest-version dd { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.editor-form :deep(button[aria-disabled='true']),
.editor-actions :deep(button[aria-disabled='true']) { opacity: .5; }
</style>
