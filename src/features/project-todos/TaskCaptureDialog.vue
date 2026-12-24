<script setup lang="ts">
import { reminderKey } from '../../shared/reminders'
import ReminderField from '../../shared/ReminderField.vue'
import { activeLocale, t } from '../../localization'
import { computed, inject, reactive, ref } from 'vue'

import type { ProjectTodoCommand } from '../../contracts/project-todos'
import { Button, DateTimeField, Dialog, InlineNotice, SelectField, TextareaField, TextField } from '../../ui'
import { datePickerLabels } from '../../localization/date-picker'
import { displayTodoError } from './todo-copy'
import { createProjectTodoId } from './local-project-todos'
import {
    inboxProjectId,
    localDate,
    localDateAfter,
    taskCaptureTitleKeys,
    taskLink,
    taskLinkLimit,
    taskPlan,
} from './task-planning'

const reminders = inject(reminderKey, undefined)
const props = defineProps<{
    busy: boolean
    destinations: { value: string; label: string }[]
    save: (command: ProjectTodoCommand) => Promise<string>
}>()
type CaptureView = keyof typeof taskCaptureTitleKeys
type Draft = {
    title: string
    reminder?: string
    date?: string
    projectId: string
    description: string
    link: string
    attempt?: { id: string; key: string }
}
type CaptureTarget = CaptureView | 'project' | 'calendar'
const titleLabelKeys = {
    today: 'todos.todayTitle',
    upcoming: 'todos.planTitle',
    inbox: 'todos.taskTitle',
    calendar: 'todos.taskTitle',
} as const
const drafts = new Map<string, Draft>()
const draftKey = ref('')
const draft = ref<Draft>()
const view = ref<CaptureTarget>('today')
const calendarDate = ref('')
const title = computed(() =>
    view.value === 'project'
        ? t('todos.addProjectTask')
        : view.value === 'calendar'
          ? t('todos.addTask')
          : t(taskCaptureTitleKeys[view.value]),
)
const today = ref('')
const captureDate = computed({
    get: () => {
        if (draft.value?.date !== undefined) return draft.value.date
        if (view.value === 'upcoming') return firstDay.value
        if (view.value === 'calendar') return calendarDate.value
        return today.value
    },
    set: (date) => {
        if (draft.value) draft.value.date = date
    },
})
const projectName = computed(() => props.destinations.find((option) => option.value === draft.value?.projectId)?.label)
const firstDay = ref('')
const lastDay = ref('')
const open = ref(false)
const error = ref('')
const linkError = ref('')

function setDateRange(now: Date) {
    firstDay.value = localDateAfter(1, now)
    lastDay.value = localDateAfter(7, now)
}

function openCapture(target: CaptureTarget, projectId = inboxProjectId, date = '', initialTitle?: string) {
    if (props.busy) return
    const key = initialTitle
        ? 'import'
        : target === 'project'
          ? `project:${projectId}`
          : target === 'calendar'
            ? `calendar:${date}`
            : target
    calendarDate.value = date
    const saved = initialTitle ? undefined : drafts.get(key)
    draftKey.value = key
    view.value = target
    error.value = ''
    linkError.value = ''
    const now = new Date()
    setDateRange(now)
    today.value = localDate(now)
    draft.value = saved ?? reactive({ title: initialTitle ?? '', projectId, description: '', link: '' })
    if (!saved) drafts.set(key, draft.value)
    open.value = true
}

function show(target: CaptureView, initialTitle?: string) {
    openCapture(target, inboxProjectId, '', initialTitle)
}
function showCalendarDay(date: string) {
    openCapture('calendar', inboxProjectId, date)
}
function showProject(projectId: string) {
    openCapture('project', projectId)
}
function discardProject(projectId: string) {
    drafts.delete(`project:${projectId}`)
}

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
    const date = captureDate.value
    if (target === 'calendar' && !date) return
    if (target === 'upcoming') {
        setDateRange(new Date())
        if (!date || date < firstDay.value || date > lastDay.value) {
            error.value = t('todos.outsideWeek')
            return
        }
    }
    if (!props.destinations.some((option) => option.value === projectId)) {
        error.value = t('todos.invalidProject')
        return
    }
    if (current.reminder && (!date || Date.parse(date + 'T' + current.reminder) <= Date.now())) {
        error.value = t(date ? 'reminders.invalidDate' : 'reminders.pickDate')
        return
    }
    const link = current.link.trim()
    if (link && !taskLink(link)) {
        linkError.value = t('todos.invalidLink')
        return
    }
    const description = current.description.trim()
    const plan = taskPlan([], link || null)
    const key = JSON.stringify([title, projectId, plan, date, description])
    const id = current.attempt?.key === key ? current.attempt.id : createProjectTodoId()
    current.date = date
    current.attempt = { id, key }
    error.value = ''
    linkError.value = ''
    const result = await props.save({
        type: 'task.create',
        projectId,
        id,
        title,
        ...(description && { description }),
        ...(date && { dueDate: date }),
        ...(plan && { plan }),
    })
    if (drafts.get(captureKey) !== current) return
    if (result) {
        error.value = result
        return
    }
    if (current.reminder && reminders) {
        try {
            await reminders.link('task', id, current.reminder)
        } catch {
            reminders.reportFailure()
        }
    }
    drafts.delete(captureKey)
    open.value = false
}
</script>

<template>
    <Dialog
        :close-label="t('common.closeDialog')"
        v-if="draft"
        v-model:open="open"
        :title="title"
        :description="view === 'project' ? projectName : undefined"
        :dismissible="!busy"
    >
        <form v-if="draft" class="capture-form" @submit.prevent="submit">
            <TextareaField
                v-if="view === 'project'"
                v-model="draft.title"
                :label="t('todos.taskTitle')"
                :rows="3"
                maxlength="80"
                :readonly="busy"
                autofocus
                required
            />
            <TextField
                v-else
                v-model="draft.title"
                :label="t(titleLabelKeys[view])"
                maxlength="80"
                :readonly="busy"
                autofocus
                required
            />
            <div class="task-field-pair">
                <SelectField
                    v-if="view !== 'project' && (destinations.length > 1 || draft.projectId !== inboxProjectId)"
                    v-model="draft.projectId"
                    :label="t('todos.projectField')"
                    :options="destinations"
                    :disabled="busy"
                    required
                    truncate
                />
                <DateTimeField
                    v-model="captureDate"
                    :label="t('todos.taskDate')"
                    :picker-locale="activeLocale"
                    :picker-labels="datePickerLabels"
                    :picker-label="t('datePicker.choose', { label: t('todos.taskDate') })"
                    :min="view === 'upcoming' ? firstDay : '0001-01-01'"
                    :max="view === 'upcoming' ? lastDay : '9999-12-31'"
                    :readonly="busy"
                    :required="view === 'upcoming' || view === 'calendar'"
                />
            </div>
            <ReminderField
                v-if="reminders"
                v-model="draft.reminder"
                :date="captureDate"
                :disabled="busy"
                @date="captureDate = $event"
            />
            <TextareaField
                v-model="draft.description"
                :label="t('todos.description')"
                :rows="3"
                maxlength="1500"
                :placeholder="t('todos.descriptionPlaceholder')"
                :readonly="busy"
            />
            <TextField
                v-model="draft.link"
                type="url"
                :label="t('todos.linkOptional')"
                placeholder="https://…"
                :maxlength="taskLinkLimit"
                :readonly="busy"
                :error="linkError"
                @update:model-value="linkError = ''"
            />
            <InlineNotice v-if="error" role="alert" tone="warning">{{
                t('common.notSavedDetail', { error: displayTodoError(error) })
            }}</InlineNotice>
            <div class="capture-actions">
                <Button size="sm" :disabled="busy" @click="open = false">{{ t('common.cancel') }}</Button>
                <Button size="sm" variant="primary" type="submit" :aria-disabled="busy || !draft.title.trim()">{{
                    t('todos.saveTask')
                }}</Button>
            </div>
        </form>
    </Dialog>
</template>

<style scoped>
.capture-form {
    display: grid;
    gap: 12px;
}
.task-field-pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
    gap: 10px;
    align-items: start;
}
.task-field-pair > * {
    min-inline-size: 0;
}
.capture-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
}
</style>
