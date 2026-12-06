<script setup lang="ts">
import { RestrictToHorizontalAxis } from '@dnd-kit/abstract/modifiers'
import { Accessibility } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragOverEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { ExternalLink, Plus, X } from '@lucide/vue'
import { computed, nextTick, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'

import type { MoveOffset, ProjectBoard, ProjectTask, ProjectTodoCommand, ProjectTodosApi, TaskChecklistItem, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, DateTimeField, Dialog, EmptyState, IconButton, InlineNotice, LoadingState, PageHeading, SelectField, Tabs, TextareaField, TextField } from '../../ui'
import { createProjectTodoId, localProjectTodos } from './local-project-todos'
import ProjectColumn from './ProjectColumn.vue'
import { projectCapacityNotice } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import TaskAgenda from './TaskAgenda.vue'
import { checklistLimit, inboxProjectId, inboxTitle, taskLink, taskLinkLimit, taskPlan, taskPlanContent } from './task-planning'

type Editor =
  | { type: 'new' | 'project'; id: string; title: string }
  | { type: 'task'; projectId: string; destinationProjectId: string; id: string; title: string; description: string;
      dueDate: string; plannedDate: string; checklist: TaskChecklistItem[]; link: string }

const conflictNotice = '项目板已更新。请核对最新内容后重试。'
const views = [{ id: 'today', label: '今天' }, { id: 'inbox', label: inboxTitle }, { id: 'projects', label: '项目' }]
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
const view = ref('projects')
const loadedApi = shallowRef<ProjectTodosApi>()
let loadId = 0
const archiveOpen = ref(false)
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')
const reorderError = ref('')
const editor = ref<Editor>()
const editorOpen = ref(false)
const editorError = ref('')
const linkError = ref('')
const stepTitle = ref('')
const formId = useId()
const page = useTemplateRef<HTMLElement>('page')
const track = useTemplateRef<HTMLElement>('track')
const archiveList = useTemplateRef<HTMLElement>('archiveList')
const editorForm = useTemplateRef<HTMLFormElement>('editorForm')
const projects = computed(() => board.value?.projects.filter(project => !project.archived && project.id !== inboxProjectId) ?? [])
const archives = computed(() => board.value?.projects.filter(project => project.archived) ?? [])
const destinations = computed(() => {
  const options = [{ value: inboxProjectId, label: inboxTitle }, ...projects.value.map(({ id, title }) => ({ value: id, label: title }))]
  if (editProject.value?.archived) options.push({ value: editProject.value.id, label: editProject.value.title })
  return options
})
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

watch(api, available => { if (available) void load() }, { immediate: true })
onMounted(() => { if (syncState.value.kind === 'ready') void props.sync.refresh() })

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
  saving.value = true
  try {
    const result = await current.save(board.value.revision, command)
    if (current === api.value && current === loadedApi.value) board.value = result.board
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
  const { id, title, description, dueDate, plan } = task
  void openEditor({ type: 'task', projectId: project.id, destinationProjectId: project.id, id, title, description,
    dueDate: dueDate ?? '', plannedDate: plan?.date ?? '', checklist: plan?.checklist.map(item => ({ ...item })) ?? [], link: plan?.link ?? '' })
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

async function submitEditor() {
  const draft = editor.value
  if (!draft || busy.value || archivedEditor.value) return
  const title = draft.title.trim()
  if (!title) return
  if (draft.type === 'task') {
    const link = draft.link.trim()
    if (link && !taskLink(link)) {
      linkError.value = '请输入完整的 HTTP 或 HTTPS 链接。'
      return
    }
    if (stepTitle.value.trim()) addChecklistItem()
    const plan = taskPlan(draft.plannedDate || null, draft.checklist, link || null)
    const planChanged = JSON.stringify(taskPlanContent(plan ?? undefined)) !== JSON.stringify(taskPlanContent(editTask.value?.plan))
    editorError.value = await save({ type: 'task.edit', projectId: draft.projectId, id: draft.id, title,
      description: draft.description, dueDate: draft.dueDate || null, ...(planChanged && { plan }),
      ...(draft.destinationProjectId !== draft.projectId && { destinationProjectId: draft.destinationProjectId }) })
  } else {
    editorError.value = await save({ type: draft.type === 'new' ? 'project.create' : 'project.rename', id: draft.id, title })
  }
  if (editorError.value) return
  editorOpen.value = false
  if (draft.type === 'task' && draft.destinationProjectId !== draft.projectId) {
    await nextTick()
    if (document.activeElement === document.body) page.value?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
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
      <template v-if="api && board && view === 'projects'" #actions>
        <Button variant="primary" size="sm" aria-haspopup="dialog" :disabled="busy" @click="newProject">
          <template #icon><Plus class="zj-icon" aria-hidden="true" /></template>
          新增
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
    <LoadingState v-if="loading && !board && api" label="正在读取代办清单…" />
    <InlineNotice v-else-if="loadError" role="alert" tone="warning">
      {{ loadError }}
      <template #actions><Button size="sm" @click="load">重新读取</Button></template>
    </InlineNotice>

    <Tabs v-if="board" v-model="view" :items="views" :focus-panel="false" class="todo-views" label="清单视图">
      <TaskAgenda v-if="view === 'today' || view === 'inbox'" :view="view" :projects="board.projects" :busy="busy" :save="save"
        @open-task="openTask" />
      <DragDropProvider v-else :modifiers="dragModifiers" :plugins="dragPlugins" @dragEnd="reorderProjects">
        <InlineNotice v-if="reorderError" role="alert" tone="warning">顺序未保存 · {{ reorderError }}</InlineNotice>
        <EmptyState v-if="!projects.length" title="暂无项目" description="新增一个项目，即可在项目列中添加任务。" />
        <div v-else ref="track" class="project-track" role="region" aria-label="项目列表" tabindex="0">
          <ProjectColumn v-for="(project, index) in projects" :key="project.id" :project="project" :busy="busy"
            :sort-index="index" :can-reorder="projects.length > 1" :save="save"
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
    </Tabs>

    <Dialog v-if="editor" v-model:open="editorOpen" :title="editorTitle" :size="editor.type === 'task' ? 'lg' : undefined" :dismissible="!saving">
      <form :id="formId" ref="editorForm" class="editor-form" @submit.prevent="submitEditor">
        <TextField v-model="editor.title" :label="editor.type === 'task' ? '任务标题' : '项目名称'"
          maxlength="80" required :readonly="busy || archivedEditor" />
        <template v-if="editor.type === 'task'">
          <TextareaField v-model="editor.description" label="任务说明" maxlength="1500" :readonly="busy || archivedEditor" />
          <div class="task-dates">
            <DateTimeField v-model="editor.plannedDate" label="计划处理日" min="0001-01-01" max="9999-12-31" :readonly="busy || archivedEditor" />
            <DateTimeField v-model="editor.dueDate" label="截止日期（可选）" min="0001-01-01" max="9999-12-31" :readonly="busy || archivedEditor" />
          </div>
          <SelectField v-model="editor.destinationProjectId" label="所属项目" :options="destinations" :disabled="busy || archivedEditor" />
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
        </template>
        <InlineNotice v-if="editorError" role="alert" tone="warning">未保存 · {{ editorError }}</InlineNotice>
        <details v-if="editorError === conflictNotice && editProject" class="latest-version">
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
.todo-views, .todo-views :deep([role='tabpanel']) { display: flex; flex: 1; flex-direction: column; gap: 12px; min-block-size: 0; min-inline-size: 0; }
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
.task-dates { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: 10px; }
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
