<script setup lang="ts">
import { activeLocale, dismissMessageLabel, t } from '../../../localization'
import { Accessibility, PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragOverEvent, DragStartEvent } from '@dnd-kit/vue'
import { reminderKey } from '../../../shared/reminders'
import { AlarmClockIcon, ChevronLeftIcon, ChevronRightIcon, PlusIcon } from '../../../ui/icons'
import { computed, inject, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../../contracts/project-todos'
import { Button, Switch, Dialog, IconButton, MessageHost, SegmentedControl, SurfacePanel } from '../../../ui'
import type { MessageQueue } from '../../../ui'
import { localDate, rescheduleTaskCommand } from '../task-planning'
import CalendarDateDropTarget from './CalendarDateDropTarget.vue'
import CalendarTaskList from './CalendarTaskList.vue'
import { calendarLabels } from './calendar-labels'
import {
    calendarEntries,
    dateFromKey,
    dayLabel,
    daysInView,
    offsetDay,
    offsetMonth,
    weekdayIndex,
    weekdayLabel,
} from './calendar-model'
import type { CalendarEntry, CalendarView } from './calendar-model'

const props = defineProps<{
    projects: readonly TodoProject[]
    busy: boolean
    ready: boolean
    loading: boolean
    messages: MessageQueue
    save: (command: ProjectTodoCommand, successText?: string) => Promise<string>
}>()
const emit = defineEmits<{ add: [date: string]; openTask: [project: TodoProject, task: ProjectTask] }>()
const dragAccessibility = Accessibility.configure({
    screenReaderInstructions: {
        get draggable() {
            return t('calendar.dragInstructions')
        },
    },
    announcements: {
        dragstart: ({ operation: { source } }: DragStartEvent) =>
            source ? t('calendar.dragStart', { title: source.data.taskTitle ?? '' }) : undefined,
        dragover: ({ operation: { target } }: DragOverEvent) =>
            target?.type === 'calendar-date' && typeof target.data.date === 'string'
                ? t('calendar.dragDate', { date: dayLabel(target.data.date) })
                : undefined,
        dragend: ({ canceled }: DragEndEvent) => (canceled ? t('calendar.dragCancel') : t('calendar.dragDrop')),
    },
})
const dragPlugins: DragDropProviderProps['plugins'] = (defaults) => [
    ...defaults.filter((plugin) => plugin !== Accessibility),
    dragAccessibility,
]
const calendarTaskDragDelay = 300
const pointerSensor = PointerSensor.configure({
    activationConstraints: [new PointerActivationConstraints.Delay({ value: calendarTaskDragDelay, tolerance: 8 })],
    preventActivation: (event, source) =>
        event.target instanceof Element &&
        Boolean(source.element?.querySelector('.task-check')?.contains(event.target)),
})
// Keyboard rescheduling works on calendar dates rather than pixel coordinates.
const dragSensors: DragDropProviderProps['sensors'] = [pointerSensor]
const views = computed(() => [
    { value: 'month', label: t('calendar.month') },
    { value: 'week', label: t('calendar.week') },
])

const reminders = inject(reminderKey, undefined)
const showReminders = ref(false)
const reminderDays = computed(
    () =>
        new Map(
            showReminders.value && reminders
                ? dateKeys.value.map((date) => [date, reminders.daily(date)] as const)
                : [],
        ),
)
const today = ref(localDate())
const selected = ref(today.value)
const view = ref<CalendarView>('month')
const root = useTemplateRef<HTMLElement>('root')
const expandedDate = ref('')
const listOpen = ref(false)
const keyboardMove = ref<{ sourceDate: string; targetDate: string; projectId: string; taskId: string }>()
const moveAnnouncement = ref('')
const arrowDays = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as const
let timer: ReturnType<typeof setTimeout>
function updateToday() {
    clearTimeout(timer)
    const now = new Date()
    today.value = localDate(now)
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    timer = setTimeout(updateToday, midnight.getTime() - now.getTime() + 50)
}
onMounted(() => {
    updateToday()
    window.addEventListener('focus', updateToday)
})
onUnmounted(() => {
    clearTimeout(timer)
    window.removeEventListener('focus', updateToday)
})

const dateKeys = computed(() => daysInView(selected.value, view.value))
const entries = computed(() => calendarEntries(props.projects))
const days = computed(() =>
    dateKeys.value.map((date) => {
        const { holiday, term } = calendarLabels(date)
        return {
            date,
            holiday,
            term,
            entries: entries.value.get(date) ?? [],
            outside: view.value === 'month' && date.slice(0, 7) !== selected.value.slice(0, 7),
        }
    }),
)
watch([view, selected], cancelKeyboardMove)
watch([entries, () => props.busy || !props.ready], () => {
    const move = keyboardMove.value
    if (!move) return
    const source = entries.value
        .get(move.sourceDate)
        ?.find((entry) => entry.project.id === move.projectId && entry.task.id === move.taskId)
    if (!source || props.busy || !props.ready) cancelKeyboardMove()
})
const expandedEntries = computed(() => entries.value.get(expandedDate.value) ?? [])
const periodKey = computed(() => `${view.value}:${dateKeys.value[0]}:${dateKeys.value.at(-1)}`)
const monthFormat = computed(() => new Intl.DateTimeFormat(activeLocale.value, { year: 'numeric', month: 'long' }))
const weekFormat = computed(
    () => new Intl.DateTimeFormat(activeLocale.value, { year: 'numeric', month: 'short', day: 'numeric' }),
)
const periodLabel = computed(() => {
    if (activeLocale.value !== 'zh-CN')
        return view.value === 'month'
            ? monthFormat.value.format(dateFromKey(selected.value))
            : weekFormat.value.formatRange(dateFromKey(dateKeys.value[0]), dateFromKey(dateKeys.value[6]))
    const [year, month] = selected.value.split('-').map(Number)
    if (view.value === 'month') return `${year}年${month}月`
    const [firstYear, firstMonth, firstDay] = dateKeys.value[0].split('-').map(Number)
    const [lastYear, lastMonth, lastDay] = dateKeys.value[6].split('-').map(Number)
    const endYear = firstYear === lastYear ? '' : `${lastYear}年`
    return `${firstYear}年${firstMonth}月${firstDay}日 – ${endYear}${lastMonth}月${lastDay}日`
})

function setView(value: string) {
    if (value === 'month' || value === 'week') view.value = value
}
function shiftPeriod(offset: number) {
    selected.value =
        view.value === 'month' ? offsetMonth(selected.value, offset) : offsetDay(selected.value, 7 * offset)
}
function selectToday() {
    updateToday()
    selected.value = today.value
}
function add(date: string) {
    if (props.busy) return
    selected.value = date
    // The inline button can become hidden or be replaced while the dialog is open.
    void nextTick(() => {
        focusSelectedDay()
        emit('add', date)
    })
}
function focusSelectedDay() {
    root.value?.querySelector<HTMLButtonElement>(`[data-day="${selected.value}"]`)?.focus()
}
function focusTask(projectId: string, taskId: string) {
    const key = CSS.escape(`${projectId}:${taskId}`)
    const task = root.value?.querySelector<HTMLButtonElement>(`[data-entry="${key}"]`)
    if (task?.getClientRects().length) task.focus()
    else focusSelectedDay()
}
function showDayList(date: string) {
    expandedDate.value = date
    listOpen.value = true
}
async function dismissDayList(open: boolean) {
    listOpen.value = open
    if (open) return
    await nextTick()
    // The browser may focus a different control if the original trigger disappeared.
    const trigger = root.value?.querySelector<HTMLButtonElement>(`[data-day-list="${expandedDate.value}"]`)
    if (trigger?.getClientRects().length) return
    selected.value = expandedDate.value
    await nextTick()
    focusSelectedDay()
}
async function openTask(entry: CalendarEntry) {
    if (listOpen.value) {
        listOpen.value = false
        selected.value = expandedDate.value
        await nextTick()
        focusTask(entry.project.id, entry.task.id)
    }
    emit('openTask', entry.project, entry.task)
}
function onDayKey(event: KeyboardEvent, date: string) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
    const deltas: Record<string, number> = { ...arrowDays, Home: -weekdayIndex(date), End: 6 - weekdayIndex(date) }
    if (Object.hasOwn(deltas, event.key)) selected.value = offsetDay(date, deltas[event.key])
    else if (event.key === 'PageUp' || event.key === 'PageDown') shiftPeriod(event.key === 'PageUp' ? -1 : 1)
    else return
    event.preventDefault()
    void nextTick(focusSelectedDay)
}
function selectDay(date: string) {
    if (selected.value === date) return
    selected.value = date
    void nextTick(focusSelectedDay)
}
function cancelKeyboardMove() {
    if (!keyboardMove.value) return
    keyboardMove.value = undefined
    moveAnnouncement.value = t('calendar.dragCancel')
}

function onTaskKey(event: KeyboardEvent, entry: CalendarEntry, date: string) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing || props.busy || !props.ready) return
    const move = keyboardMove.value
    if (!move) {
        if (event.key !== ' ' || !event.shiftKey) return
        event.preventDefault()
        if (event.repeat) return
        keyboardMove.value = { sourceDate: date, targetDate: date, projectId: entry.project.id, taskId: entry.task.id }
        moveAnnouncement.value = t('calendar.keyboardStart', { title: entry.task.title })
        return
    }
    if (event.key === 'Escape') {
        event.preventDefault()
        cancelKeyboardMove()
    } else if (event.key === 'Tab') {
        cancelKeyboardMove()
    } else if (!event.shiftKey && Object.hasOwn(arrowDays, event.key)) {
        event.preventDefault()
        const target = offsetDay(move.targetDate, arrowDays[event.key as keyof typeof arrowDays])
        if (!dateKeys.value.includes(target)) return
        move.targetDate = target
        moveAnnouncement.value = t('calendar.dragDate', { date: dayLabel(target) })
    } else if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault()
        if (event.repeat || event.shiftKey) return
        keyboardMove.value = undefined
        moveAnnouncement.value = move.sourceDate === move.targetDate ? t('calendar.unchanged') : t('calendar.dragDrop')
        if (move.sourceDate !== move.targetDate) {
            void rescheduleTask(move.projectId, move.taskId, move.targetDate, {
                origin: event.currentTarget as HTMLElement,
                selectSavedDate: true,
            })
        }
    }
}

function reschedule(event: DragEndEvent) {
    const { source, target } = event.operation
    if (event.canceled || !source || props.busy || !props.ready || !target || target.type !== 'calendar-date') return
    const { projectId, taskId } = source.data
    const date = target.data.date
    if (typeof projectId !== 'string' || typeof taskId !== 'string' || typeof date !== 'string') return
    const origin = document.activeElement
    void rescheduleTask(projectId, taskId, date, {
        origin: origin instanceof HTMLElement && source.element?.contains(origin) ? origin : undefined,
    })
}

async function rescheduleTask(
    projectId: string,
    taskId: string,
    date: string,
    { origin, selectSavedDate = false }: { origin?: HTMLElement; selectSavedDate?: boolean },
) {
    const project = props.projects.find((item) => item.id === projectId)
    const task = project?.tasks.find((item) => item.id === taskId)
    if (!project || !task || task.dueDate === date) return

    let ownedFocus: Element | null = origin ?? null
    function ownsFocus() {
        const active = document.activeElement
        return (
            ownedFocus && root.value && (active === ownedFocus || (active === document.body && !ownedFocus.isConnected))
        )
    }
    function restoreFocus() {
        if (!ownsFocus()) return
        focusTask(projectId, taskId)
        ownedFocus = document.activeElement
    }
    const saving = props.save(rescheduleTaskCommand(projectId, task, date), t('calendar.rescheduled'))
    await nextTick()
    restoreFocus()
    const error = await saving
    await nextTick()
    if (selectSavedDate && !error && ownsFocus() && selected.value !== date && dateKeys.value.includes(date)) {
        selected.value = date
        await nextTick()
    }
    restoreFocus()
}

async function complete(entry: CalendarEntry, completed: boolean, date: string) {
    if (props.busy) return
    const hadFocus =
        root.value?.contains(document.activeElement) && document.activeElement?.matches('.task-check input')
    const operation = props.save({ type: 'task.complete', projectId: entry.project.id, id: entry.task.id, completed })
    function restoreFocus() {
        if (!hadFocus) return
        const dialog = root.value?.querySelector('dialog[open]')
        const active = document.activeElement
        if (dialog && (!dialog.contains(active) || active === dialog)) dialog.querySelector('button')?.focus()
        else if (active === document.body) {
            selected.value = date
            void nextTick(focusSelectedDay)
        }
    }
    await nextTick()
    restoreFocus()
    await operation
    await nextTick()
    restoreFocus()
}

defineExpose({ focusSelectedDay, focusTask, listOpen })

function manageReminder(id: string) {
    listOpen.value = false
    reminders?.manage(id)
}
</script>

<template>
    <DragDropProvider :plugins="dragPlugins" :sensors="dragSensors" @dragEnd="reschedule">
        <section
            ref="root"
            class="todo-calendar"
            :aria-label="t('calendar.name')"
            @pointerdown.capture="cancelKeyboardMove"
        >
            <span class="calendar-announcement" role="status">{{ moveAnnouncement }}</span>
            <header class="calendar-toolbar">
                <div class="period-controls">
                    <SegmentedControl
                        class="calendar-views"
                        :model-value="view"
                        :options="views"
                        :label="t('calendar.view')"
                        @update:model-value="setView"
                    />
                    <div class="period-summary">
                        <h2 aria-live="polite" class="calendar-period" :title="periodLabel">{{ periodLabel }}</h2>
                        <Button size="sm" variant="ghost" @click="selectToday">{{ t('todos.today') }}</Button>
                    </div>
                </div>
                <div class="period-stepper">
                    <Switch v-if="reminders" v-model="showReminders" :label="t('reminders.show')" />
                    <IconButton
                        v-if="reminders"
                        size="sm"
                        :icon="AlarmClockIcon"
                        :disabled="selected < today"
                        :label="t('fantasy.alarms.add')"
                        :title="t('fantasy.alarms.add')"
                        @click="reminders.create(selected)"
                    />
                    <IconButton
                        size="sm"
                        variant="secondary"
                        :icon="ChevronLeftIcon"
                        :label="view === 'month' ? t('calendar.prevMonth') : t('calendar.prevWeek')"
                        @click="shiftPeriod(-1)"
                    />
                    <IconButton
                        size="sm"
                        variant="secondary"
                        :icon="ChevronRightIcon"
                        :label="view === 'month' ? t('calendar.nextMonth') : t('calendar.nextWeek')"
                        @click="shiftPeriod(1)"
                    />
                </div>
            </header>

            <SurfacePanel
                variant="raised"
                corners="all"
                class="calendar-board"
                :class="`view-${view}`"
                :aria-busy="loading || undefined"
            >
                <div class="weekday-strip" aria-hidden="true">
                    <span v-for="(date, index) in dateKeys.slice(0, 7)" :key="index" :class="{ weekend: index >= 5 }">{{
                        weekdayLabel(date)
                    }}</span>
                </div>
                <div
                    :key="periodKey"
                    class="calendar-days"
                    role="group"
                    :aria-label="t(view === 'month' ? 'calendar.monthDates' : 'calendar.weekDates')"
                >
                    <CalendarDateDropTarget
                        v-for="(day, index) in days"
                        :key="day.date"
                        :date="day.date"
                        :disabled="busy || !ready"
                        :class="{
                            'is-drop-target': keyboardMove?.targetDate === day.date,
                            selected: selected === day.date,
                            outside: day.outside,
                            today: today === day.date,
                            weekend: index % 7 >= 5,
                        }"
                    >
                        <button
                            type="button"
                            class="date-hit"
                            :data-day="day.date"
                            :tabindex="selected === day.date ? 0 : -1"
                            :aria-current="today === day.date ? 'date' : undefined"
                            :aria-pressed="selected === day.date"
                            :aria-label="
                                [
                                    dayLabel(day.date),
                                    day.holiday &&
                                        t(day.holiday.kind === 'off' ? 'calendar.holidayOff' : 'calendar.holidayWork', {
                                            name: day.holiday.name,
                                        }),
                                    day.term,
                                    day.entries.length
                                        ? t('calendar.agendaCount', { count: day.entries.length }, day.entries.length)
                                        : undefined,
                                ]
                                    .filter(Boolean)
                                    .join(t('calendar.readoutSeparator'))
                            "
                            @click="selectDay(day.date)"
                            @keydown="onDayKey($event, day.date)"
                        />
                        <div class="cell-date" aria-hidden="true">
                            <time :datetime="day.date">{{ Number(day.date.slice(-2)) }}</time>
                            <span v-if="day.holiday" class="holiday-mark" :class="`mark-${day.holiday.kind}`">{{
                                day.holiday.kind === 'off' ? t('calendar.restMark') : t('calendar.workMark')
                            }}</span>
                        </div>
                        <button
                            v-if="ready"
                            type="button"
                            class="cell-add"
                            :tabindex="selected === day.date ? 0 : -1"
                            :aria-disabled="busy"
                            aria-haspopup="dialog"
                            :aria-label="t('calendar.addOn', { date: dayLabel(day.date) })"
                            @click="add(day.date)"
                        >
                            <PlusIcon aria-hidden="true" />
                        </button>
                        <div class="cell-caption" aria-hidden="true">
                            <span v-if="day.holiday">{{ day.holiday.name }}</span>
                            <span v-if="day.term" class="cell-term">{{ day.term }}</span>
                        </div>
                        <button
                            v-if="reminderDays.get(day.date)?.length"
                            type="button"
                            class="cell-reminder"
                            :tabindex="selected === day.date ? 0 : -1"
                            :aria-label="t('reminders.title') + ' · ' + dayLabel(day.date)"
                            @click="showDayList(day.date)"
                        >
                            <AlarmClockIcon class="zj-icon" /> {{ reminderDays.get(day.date)?.[0].time }}
                            <span v-if="(reminderDays.get(day.date)?.length || 0) > 1">
                                +{{ reminderDays.get(day.date)!.length - 1 }}</span
                            >
                        </button>
                        <CalendarTaskList
                            v-if="day.entries.length"
                            class="cell-tasks"
                            compact
                            :date="day.date"
                            :entries="day.entries"
                            :busy="busy"
                            :skip-tab="selected !== day.date"
                            :draggable="ready"
                            @complete="(entry, completed) => complete(entry, completed, day.date)"
                            @open-task="openTask"
                            @task-key="(event, entry) => onTaskKey(event, entry, day.date)"
                            @task-blur="cancelKeyboardMove"
                        />
                        <button
                            v-if="day.entries.length"
                            type="button"
                            class="cell-count"
                            :data-day-list="day.date"
                            :tabindex="selected === day.date ? 0 : -1"
                            :aria-label="t('calendar.showDay', { date: dayLabel(day.date) })"
                            aria-haspopup="dialog"
                            @click="showDayList(day.date)"
                        >
                            {{ t('calendar.count', { count: day.entries.length }, day.entries.length) }}
                        </button>
                    </CalendarDateDropTarget>
                </div>
            </SurfacePanel>
            <p v-if="loading && !ready" class="calendar-status" role="status">{{ t('calendar.loading') }}</p>
            <Dialog
                :close-label="t('common.closeDialog')"
                v-if="expandedDate"
                :open="listOpen"
                :title="dayLabel(expandedDate)"
                @update:open="dismissDayList"
            >
                <MessageHost v-if="listOpen" :queue="messages" :dismiss-label="dismissMessageLabel" />
                <CalendarTaskList
                    v-if="expandedEntries.length"
                    :entries="expandedEntries"
                    :date="expandedDate"
                    :busy="busy"
                    @complete="(entry, completed) => complete(entry, completed, expandedDate)"
                    @open-task="openTask"
                />
                <p v-else-if="!reminderDays.get(expandedDate)?.length" class="calendar-status">
                    {{ t('todos.empty') }}
                </p>
                <Button
                    v-for="item in reminderDays.get(expandedDate)"
                    :key="item.id"
                    variant="ghost"
                    @click="manageReminder(item.id)"
                >
                    {{ item.time }} · {{ item.name }}
                </Button>
            </Dialog>
        </section>
    </DragDropProvider>
</template>

<style scoped>
.todo-calendar {
    --calendar-hover: color-mix(in srgb, var(--zj-button-primary-surface) 11%, transparent);
    --calendar-pressed: color-mix(in srgb, var(--zj-button-primary-surface) 20%, transparent);
    --calendar-selected: color-mix(in srgb, var(--zj-button-primary-surface) 16%, var(--zj-surface));
    container: todo-calendar / inline-size;
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 12px;
    min-inline-size: 0;
}
.calendar-announcement {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
.period-controls,
.period-stepper {
    display: flex;
    align-items: center;
}
.calendar-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px 14px;
}
.period-controls {
    min-inline-size: 0;
    gap: 4px 8px;
}
.period-controls > :not(.period-summary) {
    flex: none;
}
.period-summary {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-inline-size: 0;
}
.calendar-views {
    margin-inline-end: 4px;
}
.period-stepper {
    justify-self: end;
    gap: 6px;
}
.calendar-toolbar :deep(.zj-button.is-ghost) {
    --_button-hover: var(--calendar-hover);
    --_button-press: var(--calendar-pressed);
}
.calendar-toolbar :deep(.zj-button.is-ghost:active:not(:disabled, [aria-disabled])) {
    translate: none;
}
.calendar-period {
    margin: 0;
    font-weight: 400;
    font-size: var(--zj-text-section, 15px);
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.calendar-board {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-inline-size: 0;
}
.weekday-strip,
.calendar-days {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 3px;
}
.weekday-strip {
    margin-block-end: 4px;
}
.weekday-strip span {
    padding-block: 5px;
    border-radius: 5px;
    text-align: center;
    font-size: var(--zj-text-fine, 11px);
    color: var(--zj-ui-muted);
}
.weekday-strip .weekend {
    background: var(--zj-control-track);
}
.calendar-days {
    flex: 1;
    grid-auto-rows: 1fr;
}
.calendar-cell {
    --day-face: color-mix(in srgb, var(--zj-button-primary-surface) 5%, transparent);
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-inline-size: 0;
    min-block-size: 84px;
    padding: 4px 5px;
    border-radius: 6px;
    background-color: var(--day-face);
    transition:
        background-color var(--zj-motion-fast) ease-out,
        box-shadow var(--zj-motion-fast) ease-out;
}
.view-week .calendar-cell {
    min-block-size: 140px;
}
.calendar-cell.weekend {
    --day-face: var(--zj-control-track);
}
.calendar-cell.outside {
    --day-face: transparent;
    color: var(--zj-ui-muted);
}
.calendar-cell:not(.selected):hover {
    --day-face: var(--calendar-hover);
}
.calendar-cell:has(.date-hit:active) {
    --day-face: var(--calendar-pressed);
    box-shadow: var(--zj-inset-shadow);
}
.calendar-cell.selected {
    --day-face: var(--calendar-selected);
    color: var(--zj-ink);
    box-shadow: var(--zj-inset-shadow);
}
.calendar-cell.is-drop-target {
    outline: 2px solid var(--zj-button-primary-surface);
    outline-offset: -2px;
}
.date-hit {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    border: 0;
    border-radius: inherit;
    background: transparent;
    cursor: pointer;
}
.date-hit:focus-visible {
    outline-offset: -2px;
}
.cell-date {
    display: flex;
    align-items: center;
    flex: none;
    gap: 3px;
    font-size: var(--zj-text-caption, 12px);
    font-variant-numeric: tabular-nums;
    pointer-events: none;
}
.cell-date time {
    display: grid;
    place-items: center;
    min-inline-size: 19px;
    min-block-size: 19px;
    border-radius: 5px;
}
.today .cell-date time {
    color: var(--zj-button-primary-ink);
    background: var(--zj-button-primary-surface);
}
.holiday-mark {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 10px;
    line-height: 1;
    white-space: nowrap;
}
.holiday-mark::before {
    content: '';
    inline-size: 4px;
    block-size: 4px;
    border-radius: 50%;
    background: currentColor;
}
.mark-off {
    color: color-mix(in srgb, var(--zj-status-danger-ink) 60%, var(--zj-ui-muted));
}
.mark-work {
    color: color-mix(in srgb, var(--zj-status-warning-ink) 60%, var(--zj-ui-muted));
}
.cell-caption {
    display: flex;
    gap: 4px;
    font-size: 10px;
    line-height: 13px;
    color: var(--zj-ui-muted);
    pointer-events: none;
}
.cell-caption span {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.cell-caption .cell-term {
    flex-shrink: 0;
    max-inline-size: 100%;
}
.cell-reminder {
    position: relative;
    display: flex;
    align-items: center;
    gap: 3px;
    justify-content: flex-start;
    border: 0;
    padding: 1px 3px;
    border-radius: 4px;
    background: var(--zj-control-track);
    color: var(--zj-ink);
    cursor: pointer;
    font-size: var(--zj-text-caption, 12px);
}
.cell-reminder .zj-icon {
    inline-size: 12px;
    block-size: 12px;
}
.cell-reminder span {
    overflow: hidden;
    text-overflow: ellipsis;
}
@container todo-calendar (max-width: 42rem) {
    .cell-reminder:has(span) .zj-icon {
        display: none;
    }
}
.cell-tasks {
    position: relative;
    flex: 1;
    min-block-size: 0;
    /* Dense lists scroll inside the day instead of setting the height of the whole week. */
    container-type: size;
    overflow: auto;
    scrollbar-width: none;
    -ms-overflow-style: none;
}
.cell-tasks::-webkit-scrollbar {
    display: none;
}
.cell-count,
.cell-add {
    border: 0;
    color: var(--zj-ui-muted);
    background-color: transparent;
    cursor: pointer;
    transition:
        background-color var(--zj-motion-fast) ease-out,
        opacity var(--zj-motion-fast) ease-out;
}
.cell-count {
    display: none;
    position: relative;
    align-self: flex-start;
    padding: 1px 4px;
    border-radius: 4px;
    font: inherit;
    font-size: 10px;
    line-height: 1.2;
}
.cell-count:hover,
.cell-add:hover:not([aria-disabled='true']) {
    color: var(--zj-ink);
    background-color: var(--calendar-hover);
}
.cell-count:active,
.cell-add:active:not([aria-disabled='true']) {
    background-color: var(--calendar-pressed);
    box-shadow: var(--zj-inset-shadow);
}
.cell-add {
    position: absolute;
    inset-block-start: 3px;
    inset-inline-end: 3px;
    display: grid;
    place-items: center;
    inline-size: 22px;
    block-size: 22px;
    padding: 0;
    border-radius: var(--zj-control-radius-inner);
    visibility: hidden;
    opacity: 0;
}
.cell-add svg {
    inline-size: 13px;
    block-size: 13px;
    --zj-icon-stroke-width: 1.6;
}
.calendar-cell:is(:hover, :focus-within) .cell-add {
    visibility: visible;
    opacity: var(--calendar-add-opacity, 1);
}
@media (hover: none) {
    .calendar-cell.selected .cell-add {
        visibility: visible;
        opacity: var(--calendar-add-opacity, 1);
    }
}
.cell-add[aria-disabled='true'] {
    --calendar-add-opacity: 0.55;
    cursor: not-allowed;
}
.calendar-status {
    margin: 0;
    font-size: var(--zj-text-fine, 11px);
    color: var(--zj-ui-muted);
}
@container todo-calendar (max-width: 26rem) {
    .calendar-toolbar {
        gap: 8px;
    }
    .period-controls {
        gap: 4px;
    }
    .calendar-views {
        margin-inline-end: 0;
    }
    .calendar-cell {
        min-block-size: 56px;
        padding-inline: 2px;
    }
    .cell-add {
        inset-block: auto 2px;
        inset-inline-end: 2px;
        inline-size: 18px;
        block-size: 18px;
    }
    .cell-tasks {
        display: none;
    }
    .cell-count {
        display: inline-block;
        max-inline-size: 100%;
        margin-block-start: auto;
        overflow: hidden;
        padding-inline: 2px;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .cell-add ~ .cell-count {
        max-inline-size: calc(100% - 18px);
    }
}
@container todo-calendar (max-width: 22rem) {
    .calendar-toolbar {
        grid-template-columns: minmax(0, 1fr);
    }
}
@media (prefers-reduced-motion: no-preference) {
    .calendar-days {
        animation: calendar-reveal var(--zj-motion-fast) ease-out;
    }
}
@media (prefers-reduced-motion: reduce) {
    .calendar-cell {
        transition: none;
    }
}
@keyframes calendar-reveal {
    from {
        opacity: 0.78;
    }
    to {
        opacity: 1;
    }
}
@media (forced-colors: active) {
    .calendar-cell {
        border: 1px solid ButtonText;
    }
    .calendar-cell.selected {
        border-color: Highlight;
    }
    .today .cell-date time {
        outline: 1px solid Highlight;
    }
}
</style>
