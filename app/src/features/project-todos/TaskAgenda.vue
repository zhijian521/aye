<script setup lang="ts">
import ReminderTime from '../../shared/ReminderTime.vue'
import { activeLocale, formatDateKey, t } from '../../localization'
import { daysBetween } from '../../shared/calendar-date'
import {
    CalendarIcon,
    CalendarPlusIcon,
    CalendarScheduleIcon,
    CheckIcon,
    ChecklistIcon,
    ChevronDownIcon,
    PlusIcon,
    WarningIcon,
} from '../../ui/icons'
import { computed, nextTick, reactive, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, EmptyState, IconButton, SurfacePanel, vTooltip } from '../../ui'
import TaskDeleteButton from './TaskDeleteButton.vue'
import AgendaSectionIcon from './AgendaSectionIcon.vue'
import TodoCardGrid from './TodoCardGrid.vue'
import {
    inboxProjectId,
    localDate,
    localDateAfter,
    planProgress,
    projectDisplayName,
    rescheduleTaskCommand,
    useTaskClock,
} from './task-planning'

const props = defineProps<{
    projects: TodoProject[]
    busy: boolean
    save: (command: ProjectTodoCommand, successText?: string) => Promise<string>
}>()
const emit = defineEmits<{
    openTask: [project: TodoProject, task: ProjectTask]
    deleteTask: [project: TodoProject, task: ProjectTask]
    returnFocus: []
    create: []
}>()
const agenda = useTemplateRef<HTMLElement>('agenda')
const now = useTaskClock()
const today = computed(() => localDate(now.value))

const collapsed = reactive(new Set<string>())
function toggleSection(id: string) {
    if (!collapsed.delete(id)) collapsed.add(id)
}

const shortDate = computed(
    () => new Intl.DateTimeFormat(activeLocale.value, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
)
function dueLabel(date: string) {
    // 用日历日的 UTC 零点计算间隔，避免本地夏令时影响天数。
    if (date < today.value) {
        const count = daysBetween(date, today.value)
        return t('todos.agendaOverdueDays', { count }, count)
    }
    if (date === today.value) return t('todos.today')
    if (date === localDateAfter(1, now.value)) return t('todos.agendaTomorrow')
    return date.slice(0, 4) === today.value.slice(0, 4) ? shortDate.value.format(Date.parse(date)) : formatDateKey(date)
}

type AgendaRow = {
    project: TodoProject
    tone: string
    task: ProjectTask
    progress: string | undefined
    action: ReturnType<typeof quickPlanAction>
}
const recentEnd = computed(() => localDateAfter(7, now.value))
const sections = computed(() => {
    const overdue: AgendaRow[] = []
    const soon: AgendaRow[] = []
    const later: AgendaRow[] = []
    const unscheduled: AgendaRow[] = []
    const completed: AgendaRow[] = []
    for (const project of props.projects) {
        if (project.archived) continue
        const tone = ['success', 'warning', 'neutral', 'pending'][parseInt(project.id.slice(-2), 16) % 4] ?? 'neutral'
        for (const task of project.tasks) {
            const row: AgendaRow = { project, tone, task, progress: planProgress(task), action: quickPlanAction(task) }
            const date = task.dueDate
            if (task.completed) completed.push(row)
            else if (!date) unscheduled.push(row)
            else if (date < today.value) overdue.push(row)
            else if (date <= recentEnd.value) soon.push(row)
            else later.push(row)
        }
    }
    const byDate = (a: AgendaRow, b: AgendaRow) => (a.task.dueDate ?? '').localeCompare(b.task.dueDate ?? '')
    return [
        { id: 'overdue', label: t('todos.overdue'), rows: overdue.sort(byDate) },
        { id: 'soon', label: t('todos.agendaSoon'), rows: soon.sort(byDate) },
        { id: 'later', label: t('todos.agendaLater'), rows: later.sort(byDate) },
        { id: 'unscheduled', label: t('todos.agendaUnscheduled'), rows: unscheduled },
        {
            id: 'completed',
            label: t('todos.completed'),
            rows: completed.sort((a, b) => (b.task.completedOn ?? '').localeCompare(a.task.completedOn ?? '')),
        },
    ].filter((section) => section.rows.length)
})

function taskKey(project: TodoProject, task: ProjectTask) {
    return `${project.id}:${task.id}`
}

async function runCardAction(
    trigger: EventTarget | null,
    key: string,
    command: ProjectTodoCommand,
    confirmation?: string,
) {
    if (props.busy) return
    const wasFocused = trigger === document.activeElement
    const cards = Array.from(agenda.value?.querySelectorAll<HTMLElement>('[data-task-key]') ?? [])
    const index = cards.findIndex((card) => card.dataset.taskKey === key)
    function restoreFocus() {
        // The card can leave immediately or on rollback. Don't override a new user focus target.
        if (
            !wasFocused ||
            !(trigger instanceof HTMLElement) ||
            document.activeElement !== document.body ||
            !agenda.value
        )
            return
        const updated = agenda.value.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"]`)
        const next = cards.slice(index + 1).find((card) => card.isConnected && !card.closest('.is-completed'))
        const closest =
            (command.type === 'task.complete' && command.completed ? next : undefined) ??
            updated ??
            next ??
            cards
                .slice(0, index)
                .reverse()
                .find((card) => card.isConnected)
        const selector = command.type === 'task.complete' ? 'input[type="checkbox"], .agenda-title' : '.agenda-title'
        const target = closest?.querySelector<HTMLElement>(selector)
        if (target) target.focus()
        else emit('returnFocus')
    }
    const saving = props.save(command, confirmation)
    await nextTick()
    restoreFocus()
    await saving
    await nextTick()
    restoreFocus()
}

function complete(project: TodoProject, task: ProjectTask, event: MouseEvent) {
    return runCardAction(event.currentTarget, taskKey(project, task), {
        type: 'task.complete',
        projectId: project.id,
        id: task.id,
        completed: !task.completed,
    })
}

function quickPlanAction(task: ProjectTask) {
    if (task.completed) return
    return task.dueDate === today.value ? 'tomorrow' : 'today'
}

function quickPlan(project: TodoProject, task: ProjectTask, event: MouseEvent) {
    now.value = new Date()
    const action = quickPlanAction(task)
    if (!action || props.busy) return
    const tomorrow = action === 'tomorrow'
    const date = tomorrow ? localDateAfter(1, now.value) : today.value
    return runCardAction(
        event.currentTarget,
        taskKey(project, task),
        rescheduleTaskCommand(project.id, task, date),
        t(tomorrow ? 'todos.plannedTomorrow' : 'todos.plannedToday', { title: task.title }),
    )
}

/** 聚焦指定待办的标题按钮；待办不在当前视图或不可见时返回 false，由调用方决定退回位置。 */
function focusTask(projectId: string, taskId: string) {
    const key = CSS.escape(`${projectId}:${taskId}`)
    const title = agenda.value?.querySelector<HTMLButtonElement>(`[data-task-key="${key}"] .agenda-title`)
    if (!title?.getClientRects().length) return false
    title.focus()
    return true
}

defineExpose({ focusTask })
</script>

<template>
    <div ref="agenda" class="task-agenda">
        <SurfacePanel v-if="!sections.length" class="agenda-empty" variant="raised">
            <EmptyState variant="page" :icon="ChecklistIcon" :title="t('todos.empty')">
                <template #actions>
                    <Button size="sm" variant="primary" :disabled="busy" @click="emit('create')">{{
                        t('todos.addTask')
                    }}</Button>
                </template>
            </EmptyState>
        </SurfacePanel>
        <section
            v-for="section in sections"
            :key="section.id"
            class="agenda-section"
            :class="'is-' + section.id"
            :aria-label="section.label"
        >
            <h2>
                <button
                    class="agenda-section-header"
                    type="button"
                    :aria-expanded="!collapsed.has(section.id)"
                    @click="toggleSection(section.id)"
                >
                    <AgendaSectionIcon :section="section.id" />
                    <span class="agenda-section-label">{{ section.label }}</span>
                    <span class="agenda-count">{{ section.rows.length }}</span>
                    <ChevronDownIcon class="zj-icon agenda-chevron" aria-hidden="true" />
                </button>
            </h2>
            <TodoCardGrid v-if="!collapsed.has(section.id)" as="ul" role="list">
                <SurfacePanel
                    v-for="{ project, task, progress, action, tone } in section.rows"
                    :key="taskKey(project, task)"
                    as="li"
                    class="agenda-card"
                    :data-task-key="taskKey(project, task)"
                >
                    <Checkbox
                        label=""
                        :model-value="task.completed"
                        :aria-disabled="busy"
                        :aria-label="
                            t(task.completed ? 'todos.reopenLabel' : 'todos.completeLabel', { title: task.title })
                        "
                        @click.prevent="complete(project, task, $event)"
                    />

                    <button
                        class="agenda-title"
                        type="button"
                        aria-haspopup="dialog"
                        :aria-disabled="busy"
                        @click="!busy && emit('openTask', project, task)"
                    >
                        {{ task.title }}
                    </button>

                    <span class="agenda-actions">
                        <IconButton
                            v-if="action"
                            :key="action"
                            v-tooltip="t(action === 'tomorrow' ? 'todos.planTomorrow' : 'todos.planToday')"
                            class="agenda-plan-action"
                            size="sm"
                            variant="ghost"
                            :aria-disabled="busy"
                            :icon="action === 'tomorrow' ? CalendarScheduleIcon : CalendarPlusIcon"
                            :label="
                                t(action === 'tomorrow' ? 'todos.planTomorrowLabel' : 'todos.planTodayLabel', {
                                    title: task.title,
                                })
                            "
                            @click="quickPlan(project, task, $event)"
                        />
                        <TaskDeleteButton
                            :title="task.title"
                            :busy="busy"
                            @request="emit('deleteTask', project, task)"
                        />
                    </span>

                    <div class="agenda-meta">
                        <template v-if="task.completed">
                            <span class="agenda-finished">
                                <CheckIcon class="zj-icon" aria-hidden="true" />
                                <time v-if="task.completedOn" :datetime="task.completedOn">{{
                                    t('todos.completedOn', { date: formatDateKey(task.completedOn) })
                                }}</time>
                                <template v-else>{{ t('todos.completed') }}</template>
                            </span>
                        </template>
                        <template v-else>
                            <span class="agenda-detail" :class="{ 'is-today': task.dueDate === today }">
                                <template v-if="task.dueDate">
                                    <component
                                        :is="section.id === 'overdue' ? WarningIcon : CalendarIcon"
                                        class="zj-icon"
                                        aria-hidden="true"
                                    />
                                    <time :datetime="task.dueDate" :title="formatDateKey(task.dueDate)">{{
                                        dueLabel(task.dueDate)
                                    }}</time>
                                </template>
                                <button
                                    v-else
                                    type="button"
                                    class="agenda-schedule"
                                    aria-haspopup="dialog"
                                    :aria-disabled="busy"
                                    @click="!busy && emit('openTask', project, task)"
                                >
                                    <PlusIcon class="zj-icon" aria-hidden="true" />{{ t('todos.agendaSchedule') }}
                                </button>
                                <ReminderTime :id="task.id" :due-date="task.dueDate" />
                            </span>
                        </template>
                        <span
                            v-if="progress"
                            class="agenda-progress"
                            :aria-label="t('todos.checklistProgress', { progress })"
                        >
                            <ChecklistIcon class="zj-icon" aria-hidden="true" />{{ progress }}
                        </span>
                        <span
                            v-if="project.id !== inboxProjectId"
                            class="agenda-project"
                            :style="{ color: `var(--zj-status-${tone}-ink)` }"
                            :title="projectDisplayName(project)"
                            >{{ projectDisplayName(project) }}</span
                        >
                    </div>
                </SurfacePanel>
            </TodoCardGrid>
        </section>
    </div>
</template>

<style scoped>
.task-agenda,
.agenda-section {
    display: grid;
    align-content: start;
    gap: 9px;
    min-inline-size: 0;
}
.task-agenda {
    --todo-card-min: 17rem;
    gap: 18px;
}
.task-agenda:has(.agenda-empty) {
    align-content: stretch;
}
.agenda-empty {
    display: grid;
    align-content: center;
}
.agenda-section h2 {
    margin: 0;
    font-size: var(--zj-text-section, 15px);
    font-weight: 400;
}
.agenda-section-header,
.agenda-title,
.agenda-schedule {
    padding: 0;
    border: 0;
    background: transparent;
    border-radius: 6px;
    color: inherit;
    font: inherit;
    text-align: start;
}
.agenda-section-header {
    display: flex;
    align-items: center;
    gap: 7px;
}
.agenda-count,
.agenda-project {
    background: color-mix(in srgb, currentColor 9%, transparent);
    border-radius: 6px;
    font-size: var(--zj-text-caption, 12px);
    font-variant-numeric: tabular-nums;
}
.agenda-count {
    padding-inline: 5px;
    min-inline-size: 19px;
    line-height: 19px;
    text-align: center;
    color: var(--zj-muted);
}
.agenda-chevron {
    --zj-icon-size: 14px;
    color: var(--zj-muted);
}
@media (prefers-reduced-motion: no-preference) {
    .agenda-chevron {
        transition: transform 150ms ease;
    }
}
.agenda-section-header[aria-expanded='false'] .agenda-chevron {
    transform: rotate(-90deg);
}
.agenda-section-header:hover .agenda-chevron {
    color: inherit;
}
.is-overdue .agenda-section-header,
.is-overdue .agenda-count,
.is-overdue .agenda-detail {
    color: var(--zj-status-danger-ink);
}
.is-soon .agenda-count,
.agenda-detail.is-today {
    color: var(--zj-status-success-ink);
}
.is-completed .agenda-title {
    color: var(--zj-muted);
    text-decoration: line-through;
}
.agenda-card {
    --zj-panel-padding: 13px 14px 11px;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-rows: 1fr auto;
    align-items: start;
    gap: 12px 10px;
    min-block-size: 83px;
    min-inline-size: 0;
}
.agenda-card > label {
    gap: 0;
    margin-block-start: 2px;
}
.agenda-title {
    justify-self: start;
    min-inline-size: 0;
    max-inline-size: 100%;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    text-wrap: pretty;
    line-height: 22px;
}
.agenda-title:hover,
.agenda-schedule:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
}
.agenda-actions {
    display: flex;
    margin: -4px -6px -4px 0;
}
@media (hover: hover) and (pointer: fine) {
    .agenda-card:not(:hover, :focus-within) .agenda-actions {
        opacity: 0;
    }
}
.agenda-plan-action {
    --zj-icon-size: 15px;
    color: var(--zj-muted);
}
.agenda-plan-action:is(:hover, :focus-visible) {
    color: var(--zj-ink);
}
.agenda-meta {
    --zj-icon-size: 14px;
    display: flex;
    grid-column: 2 / -1;
    gap: 4px 10px;
    min-block-size: 21px;
    align-items: center;
    flex-wrap: wrap;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
    font-variant-numeric: tabular-nums;
}
.agenda-detail,
.agenda-schedule,
.agenda-progress,
.agenda-finished {
    display: inline-flex;
    align-items: center;
    gap: 4px;
}
.agenda-detail {
    flex-wrap: wrap;
}
.agenda-detail :deep(.reminder-time.is-tag) {
    --reminder-tag-offset: 2px;
    background: transparent;
    padding: 0;
    color: inherit;
}
.agenda-project {
    margin-inline-start: auto;
    padding: 2px 7px;
    line-height: 17px;
    white-space: nowrap;
    max-inline-size: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
}
</style>
