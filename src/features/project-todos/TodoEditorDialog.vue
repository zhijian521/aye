<script setup lang="ts">
import { CloseIcon, ExternalLinkIcon } from '../../ui/icons'
import { computed, nextTick, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue'

import type { MoveOffset, ProjectBoard, ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, DateTimeField, Dialog, Disclosure, IconButton, InlineNotice, SelectField, TextareaField, TextField } from '../../ui'
import { createProjectTodoId } from './local-project-todos'
import { conflictNotice, previewsCloudWrite } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import { editableProjectFields, editableTaskFields, mergeProjectFields, mergeTaskFields } from './task-editor'
import { checklistLimit, inboxProjectId, localDate, taskLink, taskLinkLimit, taskPlan, taskPlanContent } from './task-planning'

type ProjectFields = ReturnType<typeof editableProjectFields>
type TaskFields = ReturnType<typeof editableTaskFields>
type TaskDraft = { type: 'task'; id: string; projectId: string; destinationProjectId: string; baseline: TaskFields } & TaskFields
type ProjectDraft = { type: 'project'; id: string; baseline: ProjectFields } & ProjectFields
type Editor = ({ type: 'new'; id: string } & ProjectFields) | ProjectDraft | TaskDraft

const props = defineProps<{
  board: ProjectBoard | undefined
  session: ProjectTodosSync['session']['value']
  activeDestinations: { value: string; label: string }[]
  isLocal: boolean
  busy: boolean
  saving: boolean
  save: (command: ProjectTodoCommand) => Promise<string>
  openExternal?: (url: string) => Promise<void>
}>()
const emit = defineEmits<{
  deleteTask: [project: TodoProject, task: ProjectTask]
  revealProject: [id: string]
  restoreTaskFocus: [projectId: string, taskId: string]
  restoreViewFocus: []
  archived: []
  saveFailure: [error: string, retry: () => void]
}>()

const editor = ref<Editor>()
const conflictingFields = ref<string[]>([])
const reviewedChange = ref('')
const showMore = ref(false)
const editorOpen = ref(false)
const editorError = ref('')
const linkError = ref('')
const stepTitle = ref('')
const formId = useId()
const editorForm = useTemplateRef<HTMLFormElement>('editorForm')
const canEditProjectDetails = computed(() => props.isLocal || props.board?.supportsProjectDetails === true)
const destinations = computed(() => editProject.value?.archived
  ? [...props.activeDestinations, { value: editProject.value.id, label: editProject.value.title }]
  : props.activeDestinations)
const editProject = computed(() => {
  const draft = editor.value
  const id = draft?.type === 'task' ? draft.projectId : draft?.type === 'project' ? draft.id : undefined
  return props.board?.projects.find(project => project.id === id)
})
const archivedEditor = computed(() => editProject.value?.archived ?? false)
const editTask = computed(() => editProject.value?.tasks.find(task => task.id === editor.value?.id))
const editableTasks = computed(() => editProject.value?.tasks.filter(task => task.completed === editTask.value?.completed) ?? [])
const taskPosition = computed(() => editableTasks.value.findIndex(task => task.id === editor.value?.id))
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

async function openEditor(draft: Editor) {
  editor.value = draft
  conflictingFields.value = []
  reviewedChange.value = ''
  showMore.value = false
  editorError.value = ''
  linkError.value = ''
  stepTitle.value = ''
  editorOpen.value = true
  await nextTick()
  editorForm.value?.querySelector<HTMLElement>('.zj-field-control:not(:disabled)')?.focus()
}

function newProject() {
  void openEditor({ type: 'new', id: createProjectTodoId(), title: '', description: '',
    dueDate: canEditProjectDetails.value ? localDate() : '' })
}

function openProject(project: TodoProject) {
  const baseline = editableProjectFields(project)
  void openEditor({ type: 'project', id: project.id, baseline, ...baseline })
}

function openTask(project: TodoProject, task: ProjectTask) {
  const baseline = editableTaskFields(task)
  void openEditor({ ...editableTaskFields(task), type: 'task', projectId: project.id, destinationProjectId: project.id, id: task.id, baseline })
}

function addChecklistItem() {
  const draft = editor.value
  const title = stepTitle.value.trim()
  if (draft?.type !== 'task' || !title || props.busy || archivedEditor.value || draft.checklist.length >= checklistLimit) return
  draft.checklist.push({ id: createProjectTodoId(), title, completed: false })
  stepTitle.value = ''
}

function removeChecklistItem(index: number) {
  if (editor.value?.type === 'task' && !props.busy && !archivedEditor.value) editor.value.checklist.splice(index, 1)
}

async function openSavedLink() {
  if (!savedLink.value || !props.openExternal) return
  linkError.value = ''
  try { await props.openExternal(savedLink.value) }
  catch { linkError.value = '无法打开系统浏览器。' }
}

function reviewChanges(conflicts: string[], fields: unknown[], overwrite: boolean) {
  const review = JSON.stringify([props.board?.revision, ...fields])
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

function revealInvalidField(event: Event) {
  const field = event.target
  if (!(field instanceof HTMLInputElement)) return
  const settings = field.closest<HTMLDetailsElement>('.task-more:not([open])')
  if (!settings) return
  // Native validation focuses the field before Vue can render the open state.
  settings.open = true
  showMore.value = true
}

function prepareTask(draft: TaskDraft, title: string, overwrite: boolean): ProjectTodoCommand | undefined {
  const latest = editTask.value
  if (!latest) {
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
  const { description, dueDate, plannedDate, checklist } = draft
  const fields = { title, description, dueDate, plannedDate, checklist, link }
  const { merged, conflicts } = mergeTaskFields(draft.baseline, fields, editableTaskFields(latest))
  if (!reviewChanges(conflicts, [merged, draft.destinationProjectId], overwrite)) return
  const plan = taskPlan(merged.plannedDate || null, merged.checklist, merged.link || null)
  const planChanged = JSON.stringify(taskPlanContent(plan ?? undefined)) !== JSON.stringify(taskPlanContent(latest.plan))
  return { type: 'task.edit', projectId: draft.projectId, id: draft.id, title: merged.title,
    description: merged.description, dueDate: merged.dueDate || null, ...(planChanged && { plan }),
    ...(draft.destinationProjectId !== draft.projectId && { destinationProjectId: draft.destinationProjectId }) }
}

function prepareProject(draft: Exclude<Editor, TaskDraft>, title: string, overwrite: boolean): ProjectTodoCommand | undefined {
  const description = draft.description.trim()
  if (draft.type === 'new') {
    if (!canEditProjectDetails.value && (description || draft.dueDate)) {
      editorError.value = '当前账号服务不支持项目说明和截止日期。'
      return
    }
    return { type: 'project.create', id: draft.id, title,
      ...(description && { description }), ...(draft.dueDate && { dueDate: draft.dueDate }) }
  }
  const project = editProject.value
  if (!project) {
    editorError.value = '项目不存在，请关闭设置并查看最新清单。'
    return
  }
  const latest = editableProjectFields(project)
  const { merged, conflicts } = mergeProjectFields(draft.baseline, { title, description, dueDate: draft.dueDate }, latest)
  if (!reviewChanges(conflicts, [merged], overwrite)) return
  const details = {
    ...(merged.description !== latest.description && { description: merged.description }),
    ...(merged.dueDate !== latest.dueDate && { dueDate: merged.dueDate || null }),
  }
  if (Object.keys(details).length === 0) return { type: 'project.rename', id: draft.id, title: merged.title }
  if (!canEditProjectDetails.value) {
    editorError.value = '当前账号服务不支持项目说明和截止日期。'
    return
  }
  return { type: 'project.edit', id: draft.id, title: merged.title, ...details }
}

async function submitEditor(overwrite = false) {
  const draft = editor.value
  if (!draft || props.busy || archivedEditor.value) return
  const title = draft.title.trim()
  if (!title) return
  const command = draft.type === 'task' ? prepareTask(draft, title, overwrite) : prepareProject(draft, title, overwrite)
  if (!command) return
  const session = props.session
  const closeEarly = !props.isLocal && previewsCloudWrite(command)
  const operation = props.save(command)
  const closeEditor = async () => {
    close()
    await nextTick()
    if (document.activeElement === document.body) {
      if (draft.type === 'task') emit('restoreTaskFocus', draft.destinationProjectId, draft.id)
      else emit('restoreViewFocus')
    }
  }
  if (closeEarly) await closeEditor()
  const error = await operation
  if (!active || props.session !== session) return
  if (error) {
    if (!closeEarly) editorError.value = error
    else emit('saveFailure', error, () => {
      void openEditor(draft)
      editorError.value = error
    })
    return
  }
  if (!closeEarly) await closeEditor()
  if (draft.type === 'new') {
    await nextTick()
    emit('revealProject', draft.id)
  }
}

async function archiveProject() {
  const project = editProject.value
  if (!project || props.busy) return
  const session = props.session
  const error = await props.save({ type: 'project.archive', id: project.id, archived: true })
  if (!active || props.session !== session) return
  editorError.value = error
  if (error) return
  close()
  await nextTick()
  emit('archived')
}

function close() {
  editorOpen.value = false
}

watch(() => props.session, () => {
  close()
  editor.value = undefined
})
let active = true
onUnmounted(() => { active = false })
defineExpose({ newProject, openProject, openTask, close, isOpen: editorOpen })

async function moveTask(offset: MoveOffset) {
  const draft = editor.value
  const index = taskPosition.value + offset
  if (draft?.type !== 'task' || props.busy || archivedEditor.value || index < 0 || index >= editableTasks.value.length) return
  editorError.value = await props.save({ type: 'task.move', projectId: draft.projectId, id: draft.id, offset })
}
</script>

<template>
  <Dialog v-if="editor" v-model:open="editorOpen" :title="editorTitle" :dismissible="!saving">
    <form :id="formId" ref="editorForm" class="editor-form" @invalid.capture="revealInvalidField" @submit.prevent="submitEditor()">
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
        <Disclosure v-model:open="showMore" class="task-more" summary="更多任务设置">
          <div class="task-more-fields">
            <TextareaField v-model="editor.description" label="任务说明" maxlength="1500" :readonly="busy || archivedEditor" />
            <fieldset class="task-checklist">
              <legend>检查项 <span v-if="editor.checklist.length">{{ checklistProgress }}/{{ editor.checklist.length }}</span></legend>
              <ul v-if="editor.checklist.length">
                <li v-for="(item, index) in editor.checklist" :key="item.id">
                  <Checkbox v-model="item.completed" :label="item.title" :disabled="busy || archivedEditor" />
                  <IconButton v-if="!archivedEditor" :icon="CloseIcon" size="sm" :label="`移除检查项：${item.title}`" :disabled="busy"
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
                    <template #icon><ExternalLinkIcon class="zj-icon" aria-hidden="true" /></template>打开链接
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
        </Disclosure>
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
          :disabled="busy" @click="emit('deleteTask', editProject, editTask)">删除待办</Button>
        <Button v-if="editor.type === 'project' && !archivedEditor" variant="ghost" :aria-disabled="busy" @click="archiveProject">归档项目</Button>
        <Button class="editor-cancel" :aria-disabled="saving" @click="!saving && (editorOpen = false)">{{ archivedEditor ? '关闭' : '取消' }}</Button>
        <Button v-if="!archivedEditor" type="submit" variant="primary" :form="formId"
          :disabled="!editor.title.trim()" :aria-disabled="busy">{{ editor.type === 'new' ? '创建项目' : '保存' }}</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.editor-form { display: grid; gap: 12px; }
.task-completed-date, .project-detail-availability { margin: 0; color: var(--zj-muted); font-size: 12px; }
.task-more { font-size: 13px; }
.task-more-fields { display: grid; gap: 12px; }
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
