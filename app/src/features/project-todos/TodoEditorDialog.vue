<script setup lang="ts">
import { reminderKey } from '../../shared/reminders'
import ReminderField from '../../shared/ReminderField.vue'
import { activeLocale, formatDateKey, t } from '../../localization'
import { CloseIcon, ExternalLinkIcon } from '../../ui/icons'
import { computed, inject, nextTick, onUnmounted, reactive, ref, useId, useTemplateRef, watch } from 'vue'

import type {
    MoveOffset,
    ProjectBoard,
    ProjectTask,
    ProjectTodoCommand,
    TodoProject,
} from '../../contracts/project-todos'
import {
    Button,
    Checkbox,
    DateTimeField,
    Dialog,
    Disclosure,
    IconButton,
    InlineNotice,
    SelectField,
    TextareaField,
    TextField,
} from '../../ui'
import { createProjectTodoId } from './local-project-todos'
import type { MessageKey } from '../../localization'
import { datePickerLabels } from '../../localization/date-picker'
import { displayTodoError } from './todo-copy'
import { conflictNotice, previewsCloudWrite } from './project-todos-sync'
import type { ProjectTodosSync } from './project-todos-sync'
import { editableProjectFields, editableTaskFields, mergeProjectFields, mergeTaskFields } from './task-editor'
import {
    checklistLimit,
    editTaskCommand,
    inboxProjectId,
    localDate,
    localDateAfter,
    taskCaptureTitleKeys,
    taskLink,
    taskLinkLimit,
    taskPlan,
} from './task-planning'

type ProjectFields = ReturnType<typeof editableProjectFields>
type TaskFields = ReturnType<typeof editableTaskFields>
const reminders = inject(reminderKey, undefined)
/** 新增待办：每个入口（今天、未来 7 天、待办、项目、日历的某一天）各保留一份草稿。 */
type CaptureDraft = {
    type: 'capture'
    view: keyof typeof taskCaptureTitleKeys | 'project' | 'calendar'
    title: string
    reminder?: string
    /** 单独设置的提醒日期；为空表示跟随待办日期。 */
    reminderDate?: string
    date?: string
    projectId: string
    description: string
    link: string
    checklist: TaskFields['checklist']
    attempt?: { id: string; key: string }
}
type TaskDraft = {
    reminder?: string
    prior?: string
    reminderDate: string
    priorDate: string
    type: 'task'
    id: string
    projectId: string
    destinationProjectId: string
    baseline: TaskFields
} & TaskFields
type ProjectDraft = { type: 'project'; id: string; baseline: ProjectFields } & ProjectFields
type Editor = ({ type: 'new'; id: string } & ProjectFields) | ProjectDraft | TaskDraft | CaptureDraft
type TaskForm = CaptureDraft | TaskDraft

const props = withDefaults(
    defineProps<{
        board?: ProjectBoard
        session?: ProjectTodosSync['session']['value']
        destinations: { value: string; label: string }[]
        isLocal?: boolean
        busy: boolean
        saving?: boolean
        save: (command: ProjectTodoCommand) => Promise<string>
        openExternal?: (url: string) => Promise<void>
    }>(),
    { isLocal: true, saving: false },
)
const emit = defineEmits<{
    deleteTask: [project: TodoProject, task: ProjectTask]
    revealProject: [id: string]
    restoreTaskFocus: [projectId: string, taskId: string]
    restoreViewFocus: []
    archived: []
    saveFailure: [error: string, retry: () => void]
}>()

const editor = ref<Editor>()
/** 正在填写的新增或修改表单；新建项目和项目设置没有待办字段。 */
const taskForm = computed<TaskForm | undefined>(() =>
    editor.value?.type === 'capture' || editor.value?.type === 'task' ? editor.value : undefined,
)
const conflictingFields = ref<MessageKey[]>([])
const reviewedChange = ref('')
const showMore = ref(false)
const editorOpen = ref(false)
const editorError = ref('')
const linkError = ref('')
const stepTitle = ref('')
const formId = useId()
const editorForm = useTemplateRef<HTMLFormElement>('editorForm')
const destinations = computed(() =>
    editProject.value?.archived
        ? [...props.destinations, { value: editProject.value.id, label: editProject.value.title }]
        : props.destinations,
)
const editProject = computed(() => {
    const draft = editor.value
    const id =
        draft?.type === 'capture' || draft?.type === 'task'
            ? draft.projectId
            : draft?.type === 'project'
              ? draft.id
              : undefined
    return props.board?.projects.find((project) => project.id === id)
})
const archivedEditor = computed(() => editProject.value?.archived ?? false)
const editTask = computed(() => {
    const draft = editor.value
    const id = draft?.type === 'task' ? draft.id : undefined
    return editProject.value?.tasks.find((task) => task.id === id)
})
const latestDate = computed(() => editTask.value?.dueDate)
const editableTasks = computed(
    () => editProject.value?.tasks.filter((task) => task.completed === editTask.value?.completed) ?? [],
)
const taskPosition = computed(() => {
    const form = taskForm.value
    const id = form?.type === 'task' ? form.id : undefined
    return editableTasks.value.findIndex((task) => task.id === id)
})
const editorTitle = computed(() =>
    editor.value?.type === 'task'
        ? t('todos.editTask')
        : editor.value?.type === 'capture'
          ? t('todos.addTask')
          : editor.value?.type === 'project'
            ? t('todos.projectSettings')
            : t('todos.addProject'),
)
const editorDescription = computed(() =>
    editor.value?.type === 'capture' && editor.value.view === 'project'
        ? props.destinations.find((option) => option.value === taskForm.value?.projectId)?.label
        : undefined,
)
const hasProjectSelect = computed(() => {
    const form = taskForm.value
    if (!form) return false
    // 从项目栏新增时项目已经确定，没有其他去处就不显示选择框。
    return (
        form.type === 'task' ||
        (form.view !== 'project' && (props.destinations.length > 1 || form.projectId !== inboxProjectId))
    )
})
const projectField = computed({
    get: () => {
        const form = taskForm.value
        return form?.type === 'task' ? form.destinationProjectId : (form?.projectId ?? '')
    },
    set: (id: string) => {
        const form = taskForm.value
        if (form?.type === 'task') form.destinationProjectId = id
        else if (form) form.projectId = id
    },
})
const today = ref('')
const firstDay = ref('')
const lastDay = ref('')
const calendarDate = ref('')
const limitedWeek = computed(() => {
    const form = taskForm.value
    return form?.type === 'capture' && form.view === 'upcoming'
})
const dateField = computed({
    get: () => {
        const form = taskForm.value
        if (!form) return ''
        if (form.type === 'task') return form.date
        if (form.date !== undefined) return form.date
        // 新增时先给出建议日期：未来 7 天从明天开始，日历取点中的那一天，其余是今天。
        if (form.view === 'upcoming') return firstDay.value
        if (form.view === 'calendar') return calendarDate.value
        return today.value
    },
    set: (date = '') => {
        if (taskForm.value) taskForm.value.date = date
    },
})
const dateRequired = computed(() => {
    const form = taskForm.value
    return form?.type === 'capture' && (form.view === 'upcoming' || form.view === 'calendar')
})
const reminderDateField = computed({
    get: () => taskForm.value?.reminderDate || dateField.value,
    // 与待办日期相同就回到跟随待办日期，之后待办改期时提醒跟着走。
    set: (date: string) => {
        const form = taskForm.value
        if (form) form.reminderDate = !date || date === dateField.value ? '' : date
    },
})
const taskLinkInput = computed({
    get: () => taskForm.value?.link ?? '',
    set: (link: string) => {
        const form = taskForm.value
        if (form) form.link = link
        linkError.value = ''
    },
})
const savedLink = computed(() => {
    const link = taskLink(editTask.value?.plan?.link)
    if (taskForm.value?.link === link) return link
})
const checklistProgress = computed(() => taskForm.value?.checklist.filter((item) => item.completed).length ?? 0)

function setDateRange(now: Date) {
    firstDay.value = localDateAfter(1, now)
    lastDay.value = localDateAfter(7, now)
}

async function openEditor(draft: Editor) {
    editor.value = draft
    conflictingFields.value = []
    reviewedChange.value = ''
    // 已有提醒、说明、清单或链接时展开「更多设置」，其余情况收起。
    showMore.value =
        draft.type === 'capture' || draft.type === 'task'
            ? !!(draft.reminder || draft.description || draft.link || draft.checklist.length)
            : false
    editorError.value = ''
    linkError.value = ''
    stepTitle.value = ''
    editorOpen.value = true
    await nextTick()
    editorForm.value?.querySelector<HTMLElement>('.zj-field-control:not(:disabled)')?.focus()
}

const drafts = new Map<string, CaptureDraft>()

function newProject() {
    void openEditor({ type: 'new', id: createProjectTodoId(), title: '', description: '', dueDate: localDate() })
}

function openProject(project: TodoProject) {
    const baseline = editableProjectFields(project)
    void openEditor({ type: 'project', id: project.id, baseline, ...baseline })
}

function openTask(project: TodoProject, task: ProjectTask) {
    if (!props.board) return
    const baseline = editableTaskFields(task)
    const reminder = reminders?.time('task', task.id)
    const reminderDate = reminders?.date('task', task.id) ?? ''
    void openEditor({
        ...editableTaskFields(task),
        reminder,
        prior: reminder,
        reminderDate,
        priorDate: reminderDate,
        type: 'task',
        projectId: project.id,
        destinationProjectId: project.id,
        id: task.id,
        baseline,
    })
}

function openCapture(view: CaptureDraft['view'], projectId = inboxProjectId, date = '', initialTitle?: string) {
    if (props.busy) return
    const key = initialTitle
        ? 'import'
        : view === 'project'
          ? `project:${projectId}`
          : view === 'calendar'
            ? `calendar:${date}`
            : view
    calendarDate.value = date
    const saved = initialTitle ? undefined : drafts.get(key)
    setDateRange(new Date())
    today.value = localDate()
    const draft =
        saved ??
        reactive({
            type: 'capture' as const,
            view,
            title: initialTitle ?? '',
            reminderDate: '',
            projectId,
            description: '',
            link: '',
            checklist: [],
        })
    if (!saved) drafts.set(key, draft)
    void openEditor(draft)
}

function show(view: keyof typeof taskCaptureTitleKeys, initialTitle?: string) {
    openCapture(view, inboxProjectId, '', initialTitle)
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
    editor.value = undefined
    editorOpen.value = false
}

defineExpose({
    newProject,
    openProject,
    openTask,
    show,
    showCalendarDay,
    showProject,
    discardProject,
    reset,
    close,
    isOpen: editorOpen,
})

function addChecklistItem() {
    const draft = taskForm.value
    const title = stepTitle.value.trim()
    if (!draft || !title || props.busy || archivedEditor.value || draft.checklist.length >= checklistLimit) return
    draft.checklist.push({ id: createProjectTodoId(), title, completed: false })
    stepTitle.value = ''
}

function removeChecklistItem(index: number) {
    if (taskForm.value && !props.busy && !archivedEditor.value) taskForm.value.checklist.splice(index, 1)
}

async function openSavedLink() {
    if (!savedLink.value || !props.openExternal) return
    linkError.value = ''
    try {
        await props.openExternal(savedLink.value)
    } catch {
        linkError.value = t('todos.browserError')
    }
}

function reviewChanges(conflicts: MessageKey[], fields: unknown[], overwrite: boolean) {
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

function validReminder(day: string, time?: string) {
    if (!time || (day && Date.parse(day + 'T' + time) > Date.now())) return true
    showMore.value = true
    editorError.value = t(day ? 'reminders.invalidDate' : 'reminders.pickDate')
    return false
}

async function submitCapture(draft: CaptureDraft, title: string) {
    const { projectId } = draft
    const date = dateField.value
    if (limitedWeek.value) {
        setDateRange(new Date())
        if (!date || date < firstDay.value || date > lastDay.value) {
            editorError.value = t('todos.outsideWeek')
            return
        }
    }
    if (draft.view === 'calendar' && !date) return
    if (!props.destinations.some((option) => option.value === projectId)) {
        editorError.value = t('todos.invalidProject')
        return
    }
    if (!validReminder(draft.reminderDate || date, draft.reminder)) return
    const link = draft.link.trim()
    if (link && !taskLink(link)) {
        showMore.value = true
        linkError.value = t('todos.invalidLink')
        return
    }
    if (stepTitle.value.trim()) addChecklistItem()
    const description = draft.description.trim()
    const plan = taskPlan(draft.checklist, link || null)
    const key = JSON.stringify([title, projectId, plan, date, description])
    const id = draft.attempt?.key === key ? draft.attempt.id : createProjectTodoId()
    draft.date = date
    draft.attempt = { id, key }
    editorError.value = ''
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
    if (![...drafts.values()].includes(draft)) return
    if (result) {
        editorError.value = result
        return
    }
    if (draft.reminder && reminders) {
        try {
            await reminders.link('task', id, draft.reminder, undefined, draft.reminderDate)
        } catch {
            reminders.reportFailure()
        }
    }
    for (const [key, saved] of drafts) if (saved === draft) drafts.delete(key)
    editorOpen.value = false
}

function prepareTask(draft: TaskDraft, title: string, overwrite: boolean): ProjectTodoCommand | undefined {
    const latest = editTask.value
    if (!latest) {
        editorError.value = t('todos.taskMoved')
        return
    }
    const link = draft.link.trim()
    if (link && !taskLink(link)) {
        showMore.value = true
        linkError.value = t('todos.invalidLink')
        return
    }
    if (stepTitle.value.trim()) addChecklistItem()
    const { description, date, checklist } = draft
    const fields = { title, description, date, checklist, link }
    const { merged, conflicts } = mergeTaskFields(draft.baseline, fields, editableTaskFields(latest))
    if (!reviewChanges(conflicts, [merged, draft.destinationProjectId], overwrite)) return
    if (reminders && draft.reminder && (draft.reminder !== draft.prior || draft.reminderDate !== draft.priorDate)) {
        // 用最新日期和时间校验。已删除或停用的提醒交给保存时的冲突处理。
        const currentTime = reminders.time('task', draft.id)
        if (!draft.prior || currentTime) {
            const day = draft.reminderDate === draft.priorDate ? reminders.date('task', draft.id) : draft.reminderDate
            const time = draft.reminder === draft.prior ? currentTime : draft.reminder
            if (!validReminder(day || merged.date, time)) return
        }
    }
    return {
        ...editTaskCommand(draft.projectId, latest, merged.date || null, merged.checklist, merged.link || null),
        title: merged.title,
        description: merged.description,
        ...(draft.destinationProjectId !== draft.projectId && { destinationProjectId: draft.destinationProjectId }),
    }
}

function prepareProject(
    draft: Exclude<Editor, CaptureDraft | TaskDraft>,
    title: string,
    overwrite: boolean,
): ProjectTodoCommand | undefined {
    const description = draft.description.trim()
    if (draft.type === 'new') {
        return {
            type: 'project.create',
            id: draft.id,
            title,
            ...(description && { description }),
            ...(draft.dueDate && { dueDate: draft.dueDate }),
        }
    }
    const project = editProject.value
    if (!project) {
        editorError.value = t('todos.projectGone')
        return
    }
    const latest = editableProjectFields(project)
    const { merged, conflicts } = mergeProjectFields(
        draft.baseline,
        { title, description, dueDate: draft.dueDate },
        latest,
    )
    if (!reviewChanges(conflicts, [merged], overwrite)) return
    const details = {
        ...(merged.description !== latest.description && { description: merged.description }),
        ...(merged.dueDate !== latest.dueDate && { dueDate: merged.dueDate || null }),
    }
    return { type: 'project.edit', id: draft.id, title: merged.title, ...details }
}

async function submitEditor(overwrite = false) {
    const draft = editor.value
    if (!draft || props.busy || archivedEditor.value) return
    const title = draft.title.trim()
    if (!title) return
    if (draft.type === 'capture') {
        await submitCapture(draft, title)
        return
    }
    const command =
        draft.type === 'task' ? prepareTask(draft, title, overwrite) : prepareProject(draft, title, overwrite)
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
        else
            emit('saveFailure', error, () => {
                void openEditor(draft)
                editorError.value = error
            })
        return
    }
    if (
        draft.type === 'task' &&
        reminders &&
        (draft.reminder !== draft.prior || draft.reminderDate !== draft.priorDate)
    ) {
        try {
            await reminders.link(
                'task',
                draft.id,
                draft.reminder || '',
                draft.prior,
                draft.reminderDate,
                draft.priorDate,
            )
        } catch {
            reminders.reportFailure()
        }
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

watch(
    () => props.session,
    () => {
        close()
        editor.value = undefined
    },
)
let active = true
onUnmounted(() => {
    active = false
})

async function moveTask(offset: MoveOffset) {
    const draft = taskForm.value
    const index = taskPosition.value + offset
    if (
        draft?.type !== 'task' ||
        props.busy ||
        archivedEditor.value ||
        index < 0 ||
        index >= editableTasks.value.length
    )
        return
    editorError.value = await props.save({ type: 'task.move', projectId: draft.projectId, id: draft.id, offset })
}
</script>

<template>
    <Dialog
        :close-label="t('common.closeDialog')"
        v-if="editor"
        v-model:open="editorOpen"
        :title="editorTitle"
        :description="editorDescription"
        :dismissible="!busy && !saving"
    >
        <form
            :id="formId"
            ref="editorForm"
            class="editor-form"
            @invalid.capture="revealInvalidField"
            @submit.prevent="submitEditor()"
            @keydown.ctrl.enter.prevent="submitEditor()"
            @keydown.meta.enter.prevent="submitEditor()"
        >
            <!-- 待办的标题固定两行，不可拖动；其余入口是单行的项目名称。 -->
            <TextareaField
                v-if="taskForm"
                v-model="taskForm.title"
                class="task-title-input"
                :label="t('todos.editorTitle')"
                :rows="2"
                maxlength="80"
                required
                :readonly="busy || archivedEditor"
            />
            <TextField
                v-else-if="editor"
                v-model="editor.title"
                :label="t('todos.projectName')"
                maxlength="80"
                required
                :readonly="busy || archivedEditor"
            />
            <template v-if="taskForm">
                <p v-if="editTask?.completedOn" class="task-completed-date">
                    <time :datetime="editTask.completedOn">{{
                        t('todos.completedOn', { date: formatDateKey(editTask.completedOn) })
                    }}</time>
                </p>
                <div class="task-field-pair">
                    <SelectField
                        v-if="hasProjectSelect"
                        v-model="projectField"
                        :label="t('todos.projectField')"
                        :options="destinations"
                        :disabled="busy || archivedEditor"
                        truncate
                    />
                    <DateTimeField
                        v-model="dateField"
                        :label="t('todos.taskDate')"
                        :picker-locale="activeLocale"
                        :picker-labels="datePickerLabels"
                        :picker-label="t('datePicker.choose', { label: t('todos.taskDate') })"
                        :min="limitedWeek ? firstDay : '0001-01-01'"
                        :max="limitedWeek ? lastDay : '9999-12-31'"
                        :readonly="busy || archivedEditor"
                        :required="dateRequired"
                    />
                </div>
                <Disclosure v-model:open="showMore" class="task-more" :summary="t('todos.moreSettings')">
                    <div class="task-more-fields">
                        <ReminderField
                            v-if="reminders && !archivedEditor"
                            v-model="taskForm.reminder"
                            v-model:date="reminderDateField"
                            :disabled="busy"
                        />
                        <TextareaField
                            v-model="taskForm.description"
                            :label="t('todos.description')"
                            :placeholder="t('todos.descriptionPlaceholder')"
                            maxlength="1500"
                            :readonly="busy || archivedEditor"
                        />
                        <fieldset class="task-checklist">
                            <legend>
                                {{ t('todos.checklist') }}
                                <span v-if="taskForm.checklist.length"
                                    >{{ checklistProgress }}/{{ taskForm.checklist.length }}</span
                                >
                            </legend>
                            <ul v-if="taskForm.checklist.length">
                                <li v-for="(item, index) in taskForm?.checklist ?? []" :key="item.id">
                                    <Checkbox
                                        v-model="item.completed"
                                        :label="item.title"
                                        :disabled="busy || archivedEditor"
                                    />
                                    <IconButton
                                        v-if="!archivedEditor"
                                        :icon="CloseIcon"
                                        size="sm"
                                        :label="t('todos.removeCheck', { title: item.title })"
                                        :disabled="busy"
                                        @click="removeChecklistItem(index)"
                                    />
                                </li>
                            </ul>
                            <div
                                v-if="!archivedEditor && taskForm.checklist.length < checklistLimit"
                                class="checklist-entry"
                            >
                                <input
                                    v-model="stepTitle"
                                    class="zj-field-control"
                                    :placeholder="t('todos.addStep')"
                                    :aria-label="t('todos.newCheck')"
                                    maxlength="80"
                                    :readonly="busy"
                                    @keydown.enter.prevent="addChecklistItem"
                                />
                                <Button size="sm" :disabled="busy || !stepTitle.trim()" @click="addChecklistItem">{{
                                    t('todos.addCheck')
                                }}</Button>
                            </div>
                        </fieldset>
                        <div class="task-link">
                            <TextField
                                v-model="taskLinkInput"
                                type="url"
                                :label="t('todos.link')"
                                placeholder="https://…"
                                autocomplete="off"
                                :maxlength="taskLinkLimit"
                                :readonly="busy || archivedEditor"
                                :error="linkError"
                            />
                            <template v-if="savedLink">
                                <Button v-if="openExternal" size="sm" variant="ghost" @click="openSavedLink">
                                    <template #icon><ExternalLinkIcon class="zj-icon" aria-hidden="true" /></template
                                    >{{ t('todos.openLink') }}
                                </Button>
                                <a v-else :href="savedLink" target="_blank" rel="noopener noreferrer">{{
                                    t('todos.openLink')
                                }}</a>
                            </template>
                        </div>
                        <div
                            v-if="taskForm?.type === 'task' && !archivedEditor && editProject?.id !== inboxProjectId"
                            class="editor-order"
                            role="group"
                            :aria-label="t('todos.order')"
                        >
                            <Button size="sm" :aria-disabled="busy || taskPosition < 1" @click="moveTask(-1)">{{
                                t('todos.moveUp')
                            }}</Button>
                            <Button
                                size="sm"
                                :aria-disabled="busy || taskPosition >= editableTasks.length - 1"
                                @click="moveTask(1)"
                                >{{ t('todos.moveDown') }}</Button
                            >
                        </div>
                    </div>
                </Disclosure>
            </template>
            <template v-if="editor && editor.type !== 'task' && editor.type !== 'capture'">
                <TextareaField
                    v-model="editor.description"
                    :label="t('todos.projectDescriptionOptional')"
                    :placeholder="t('todos.projectDescriptionPlaceholder')"
                    maxlength="1500"
                    :readonly="busy"
                />
                <DateTimeField
                    v-model="editor.dueDate"
                    :label="t('todos.projectDueOptional')"
                    :picker-locale="activeLocale"
                    :picker-labels="datePickerLabels"
                    :picker-label="t('datePicker.choose', { label: t('todos.projectDueOptional') })"
                    min="0001-01-01"
                    max="9999-12-31"
                    :readonly="busy"
                />
            </template>
            <InlineNotice v-if="conflictingFields.length" role="alert" tone="warning">
                {{
                    t('todos.fieldsChanged', {
                        fields: conflictingFields.map((key) => t(key)).join(t('common.listSeparator')),
                    })
                }}
                <template #actions
                    ><Button size="sm" :disabled="busy" @click="submitEditor(true)">{{
                        t('todos.useMyChanges')
                    }}</Button></template
                >
            </InlineNotice>
            <InlineNotice v-if="editorError" role="alert" tone="warning">{{
                t('common.notSavedDetail', { error: displayTodoError(editorError) })
            }}</InlineNotice>
            <details
                v-if="editorError === conflictNotice && editProject"
                class="latest-version"
                :open="conflictingFields.length > 0"
            >
                <summary>{{ isLocal ? t('todos.viewLatestLocal') : t('todos.viewLatestCloud') }}</summary>
                <dl v-if="editor?.type === 'task' && editTask">
                    <dt>{{ t('todos.fieldTitle') }}</dt>
                    <dd>{{ editTask.title }}</dd>
                    <dt>{{ t('todos.fieldDescription') }}</dt>
                    <dd>{{ editTask.description || t('common.none') }}</dd>
                    <dt>{{ t('todos.taskDate') }}</dt>
                    <dd>{{ latestDate ? formatDateKey(latestDate) : t('common.none') }}</dd>
                    <dt v-if="editTask.plan?.checklist.length">{{ t('todos.checklist') }}</dt>
                    <dd v-if="editTask.plan?.checklist.length">
                        <ul>
                            <li v-for="item in editTask.plan.checklist" :key="item.id">
                                {{ item.title }} · {{ item.completed ? t('todos.completed') : t('todos.pending') }}
                            </li>
                        </ul>
                    </dd>
                    <dt v-if="editTask.plan?.link">{{ t('todos.link') }}</dt>
                    <dd v-if="editTask.plan?.link">{{ editTask.plan.link }}</dd>
                    <dt>{{ t('todos.currentOrder') }}</dt>
                    <dd>
                        {{
                            t('todos.position', {
                                position: taskPosition + 1,
                                status: t(editTask.completed ? 'todos.completed' : 'todos.pending'),
                            })
                        }}
                    </dd>
                </dl>
                <dl v-else-if="editProject">
                    <dt>{{ t('todos.projectName') }}</dt>
                    <dd>{{ editProject.title }}</dd>
                    <dt>{{ t('todos.fieldDescription') }}</dt>
                    <dd>{{ editProject.description || t('common.none') }}</dd>
                    <dt>{{ t('todos.dueDate') }}</dt>
                    <dd>{{ editProject.dueDate || t('common.none') }}</dd>
                    <dt>{{ t('todos.status') }}</dt>
                    <dd>{{ editProject.archived ? t('todos.archived') : t('todos.active') }}</dd>
                </dl>
            </details>
        </form>
        <template #footer>
            <div v-if="editor" class="editor-actions">
                <Button
                    v-if="editor.type === 'task' && editProject && !archivedEditor && editTask"
                    size="sm"
                    variant="ghost"
                    :disabled="busy"
                    @click="emit('deleteTask', editProject, editTask)"
                    >{{ t('todos.delete') }}</Button
                >
                <Button
                    v-if="editor.type === 'project' && !archivedEditor"
                    variant="ghost"
                    :aria-disabled="busy"
                    @click="archiveProject"
                    >{{ t('todos.archiveProject') }}</Button
                >
                <Button
                    class="editor-cancel"
                    :aria-disabled="busy || saving"
                    @click="!busy && !saving && (editorOpen = false)"
                    >{{ archivedEditor ? t('common.close') : t('common.cancel') }}</Button
                >
                <Button
                    v-if="!archivedEditor"
                    type="submit"
                    variant="primary"
                    :form="formId"
                    :disabled="!editor.title.trim()"
                    :aria-disabled="busy"
                    >{{ t('common.save') }}</Button
                >
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
/* 「更多设置」的入口单独一行靠右。 */
.task-more :deep(summary) {
    margin-inline-start: auto;
}
.editor-form {
    display: grid;
    gap: 12px;
    /* 表单比弹窗标题和按钮多留一段左右边距，输入框因此更窄、居中。其他弹窗可以沿用同一个变量。 */
    padding-inline: var(--zj-dialog-form-inset, 24px);
}
.editor-form :deep(textarea.task-title-input) {
    resize: none;
    min-block-size: 0;
}
.task-completed-date {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.task-more {
    font-size: var(--zj-text-control, 13px);
}
.task-more-fields {
    display: grid;
    gap: 12px;
}
.task-checklist {
    display: grid;
    gap: 8px;
    min-inline-size: 0;
    margin: 0;
    padding: 8px 10px 10px;
    border: 1px solid var(--zj-border);
    border-radius: 8px;
}
.task-checklist legend {
    font-size: var(--zj-text-control, 13px);
    padding-inline: 3px;
}
.task-checklist legend span {
    margin-inline-start: 5px;
    color: var(--zj-muted);
}
.task-checklist ul,
.latest-version ul {
    list-style: none;
    margin: 0;
    padding: 0;
}
.task-checklist li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-block-size: 28px;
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
.checklist-entry {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
}
.checklist-entry input {
    flex: 1 1 8rem;
    min-inline-size: 0;
}
.task-link {
    display: grid;
    gap: 4px;
}
.task-link > :is(a, button) {
    justify-self: start;
}
.task-link a {
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-ink);
}
.editor-order,
.editor-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
}
.editor-cancel {
    margin-inline-start: auto;
}
.latest-version {
    padding: 8px 10px;
    border: 1px solid var(--zj-border);
    border-radius: 7px;
    font-size: var(--zj-text-caption, 12px);
}
.latest-version summary {
    cursor: pointer;
}
.latest-version dl {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 5px 10px;
    margin: 8px 0 0;
}
.latest-version dd {
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
.editor-form :deep(button[aria-disabled='true']),
.editor-actions :deep(button[aria-disabled='true']) {
    opacity: 0.5;
}
</style>
