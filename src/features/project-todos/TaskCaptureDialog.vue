<script setup lang="ts">
import { activeLocale, t } from '../../localization'
import { computed, reactive, ref } from 'vue'

import type { ProjectTodoCommand } from '../../contracts/project-todos'
import { Button, DateTimeField, Dialog, InlineNotice, SelectField, TextareaField, TextField } from '../../ui'
import { datePickerLabels } from '../../localization/date-picker'
import { displayTodoError } from './todo-copy'
import { dayLabel } from './calendar/calendar-model'
import { createProjectTodoId } from './local-project-todos'
import { inboxProjectId, localDate, localDateAfter, taskCaptureTitleKeys, taskLink, taskLinkLimit, taskPlan } from './task-planning'

const props = defineProps<{
  busy: boolean
  supportsPlanning: boolean
  destinations: { value: string; label: string }[]
  save: (command: ProjectTodoCommand) => Promise<string>
}>()
type CaptureView = keyof typeof taskCaptureTitleKeys
type Draft = {
  title: string; date?: string; dueDate?: string; projectId: string; description: string; link: string
  attempt?: { id: string; key: string }
}
type CaptureTarget = CaptureView | 'project' | 'calendar'
const titleLabelKeys = { today: 'todos.todayTitle', upcoming: 'todos.planTitle', inbox: 'todos.taskTitle', calendar: 'todos.taskTitle' } as const
const drafts = new Map<string, Draft>()
const draftKey = ref('')
const draft = ref<Draft>()
const view = ref<CaptureTarget>('today')
const calendarDate = ref('')
const title = computed(() => view.value === 'project' ? t('todos.addProjectTask') : view.value === 'calendar' ? t('todos.addTask') : t(taskCaptureTitleKeys[view.value]))
const subtitle = computed(() => view.value === 'project' ? projectName.value : view.value === 'calendar' ? dayLabel(calendarDate.value) : undefined)
const today = ref('')
const plannedDate = computed({
  get: () => {
    if (draft.value?.date !== undefined) return draft.value.date
    if (view.value === 'upcoming') return firstDay.value
    if (view.value === 'calendar') return calendarDate.value
    // 老服务仍可向已有项目添加普通待办。
    if (view.value === 'project' && !props.supportsPlanning) return ''
    return today.value
  },
  set: date => { if (draft.value) draft.value.date = date },
})
const dueDate = computed({
  get: () => draft.value?.dueDate ?? (view.value === 'upcoming' || view.value === 'calendar' ? '' : today.value),
  set: date => { if (draft.value) draft.value.dueDate = date },
})
const projectName = computed(() => props.destinations.find(option => option.value === draft.value?.projectId)?.label)
const firstDay = ref('')
const lastDay = ref('')
const open = ref(false)
const error = ref('')
const linkError = ref('')

function setDateRange(now: Date) {
  firstDay.value = localDateAfter(1, now)
  lastDay.value = localDateAfter(7, now)
}

function openCapture(target: CaptureTarget, projectId = inboxProjectId, date = '') {
  if (props.busy) return
  const key = target === 'project' ? `project:${projectId}` : target === 'calendar' ? `calendar:${date}` : target
  calendarDate.value = date
  const saved = drafts.get(key)
  draftKey.value = key
  view.value = target
  error.value = ''
  linkError.value = ''
  const now = new Date()
  setDateRange(now)
  today.value = localDate(now)
  draft.value = saved ?? reactive({ title: '', projectId, description: '', link: '' })
  if (!saved) drafts.set(key, draft.value)
  open.value = true
}

function show(target: CaptureView) { openCapture(target) }
function showCalendarDay(date: string) { if (props.supportsPlanning) openCapture('calendar', inboxProjectId, date) }
function showProject(projectId: string) { openCapture('project', projectId) }
function discardProject(projectId: string) { drafts.delete(`project:${projectId}`) }

function reset() {
  drafts.clear()
  draft.value = undefined
  open.value = false
}

defineExpose({ show, showCalendarDay, showProject, discardProject, reset, isOpen: open })

async function submit() {
  const target = view.value
  const captureKey = draftKey.value
  const current = draft.value
  const title = current?.title.trim()
  if (props.busy || !current || !title) return
  const { projectId } = current
  const date = plannedDate.value
  if (target === 'calendar' && !date) return
  const deadline = dueDate.value
  if (target === 'upcoming') {
    setDateRange(new Date())
    if (!date || date < firstDay.value || date > lastDay.value) {
      error.value = t('todos.outsideWeek')
      return
    }
  }
  if (!props.destinations.some(option => option.value === projectId)) {
    error.value = t('todos.invalidProject')
    return
  }
  const link = current.link.trim()
  if (link && !taskLink(link)) {
    linkError.value = t('todos.invalidLink')
    return
  }
  const description = current.description.trim()
  const plan = taskPlan(date || null, [], link || null)
  const key = JSON.stringify([title, projectId, plan, deadline, description])
  const id = current.attempt?.key === key ? current.attempt.id : createProjectTodoId()
  current.date = date
  current.dueDate = deadline
  current.attempt = { id, key }
  error.value = ''
  linkError.value = ''
  const result = await props.save({ type: 'task.create', projectId, id, title,
    ...(description && { description }), ...(deadline && { dueDate: deadline }), ...(plan && { plan }) })
  if (drafts.get(captureKey) !== current) return
  if (result) {
    error.value = result
    return
  }
  drafts.delete(captureKey)
  open.value = false
}
</script>

<template>
  <Dialog :close-label="t('common.closeDialog')" v-if="draft" v-model:open="open" :title="title" :description="subtitle" :dismissible="!busy">
    <form v-if="draft" class="capture-form" @submit.prevent="submit">
      <TextareaField v-if="view === 'project'" v-model="draft.title" :label="t('todos.taskTitle')" :rows="3" maxlength="80" :readonly="busy" autofocus required />
      <TextField v-else v-model="draft.title" :label="t(titleLabelKeys[view])" maxlength="80" :readonly="busy" autofocus required />
      <SelectField v-if="view !== 'project' && (destinations.length > 1 || draft.projectId !== inboxProjectId)" v-model="draft.projectId" :label="t('todos.projectField')" :options="destinations" :disabled="busy" required />
      <div class="capture-dates">
        <DateTimeField v-model="plannedDate" :label="t('todos.plannedDate')"
            :picker-locale="activeLocale" :picker-labels="datePickerLabels" :picker-label="t('datePicker.choose', { label: t('todos.plannedDate') })" :min="view === 'upcoming' ? firstDay : '0001-01-01'"
          :max="view === 'upcoming' ? lastDay : '9999-12-31'" :readonly="busy" :required="view === 'upcoming' || view === 'calendar'" />
        <DateTimeField v-model="dueDate" :label="t('todos.dueOptional')"
            :picker-locale="activeLocale" :picker-labels="datePickerLabels" :picker-label="t('datePicker.choose', { label: t('todos.dueOptional') })" min="0001-01-01" max="9999-12-31" :readonly="busy" />
      </div>
      <TextareaField v-model="draft.description" :label="t('todos.description')" :rows="3" maxlength="1500" :placeholder="t('todos.descriptionPlaceholder')" :readonly="busy" />
      <TextField v-model="draft.link" type="url" :label="t('todos.linkOptional')" placeholder="https://…" :maxlength="taskLinkLimit"
        :readonly="busy" :error="linkError" @update:model-value="linkError = ''" />
      <InlineNotice v-if="error" role="alert" tone="warning">{{ t('common.notSavedDetail', { error: displayTodoError(error) }) }}</InlineNotice>
      <div class="capture-actions">
        <Button size="sm" :disabled="busy" @click="open = false">{{ t('common.cancel') }}</Button>
        <Button size="sm" variant="primary" type="submit" :aria-disabled="busy || !draft.title.trim()">{{ t('todos.saveTask') }}</Button>
      </div>
    </form>
  </Dialog>
</template>

<style scoped>
.capture-form, .capture-dates { display: grid; gap: 12px; }
.capture-dates { grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); }
.capture-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
</style>
