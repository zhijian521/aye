<script setup lang="ts">
import { Check, ChevronLeft, ChevronRight, Plus, SlidersHorizontal } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../../contracts/project-todos'
import { ActionMenu, Button, Dialog, IconButton, MessageHost, SegmentedControl, SurfacePanel } from '../../../ui'
import type { MessageQueue } from '../../../ui'
import { localDate } from '../task-planning'
import CalendarTaskList from './CalendarTaskList.vue'
import { calendarLabels } from './calendar-labels'
import { calendarEntries, dayLabel, daysInView, offsetDay, offsetMonth, weekdayIndex, weekdays } from './calendar-model'
import type { CalendarEntry, CalendarView } from './calendar-model'

const props = defineProps<{
  projects: readonly TodoProject[]
  busy: boolean
  ready: boolean
  loading: boolean
  messages: MessageQueue
  supportsPlanning: boolean
  save: (command: ProjectTodoCommand) => Promise<string>
}>()
const emit = defineEmits<{ add: [date: string]; openTask: [project: TodoProject, task: ProjectTask] }>()
const views = [{ value: 'month', label: '月' }, { value: 'week', label: '周' }] as const
const labels = { holidays: '节假日与调休', terms: '二十四节气', weekends: '周末底色', completed: '已完成待办' }
const layers = ref({ holidays: true, terms: true, weekends: true, completed: false })
const layerItems = computed(() => (Object.keys(labels) as (keyof typeof labels)[]).map(id => ({
  id, label: `${layers.value[id] ? '隐藏' : '显示'}${labels[id]}`, icon: layers.value[id] ? Check : undefined,
})))
function toggleLayer(id: string) {
  if (Object.hasOwn(labels, id)) {
    const layer = id as keyof typeof labels
    layers.value[layer] = !layers.value[layer]
  }
}

const today = ref(localDate())
const selected = ref(today.value)
const view = ref<CalendarView>('month')
const root = useTemplateRef<HTMLElement>('root')
const expandedDate = ref('')
const listOpen = ref(false)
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
const entries = computed(() => calendarEntries(props.projects, layers.value.completed))
const dayInfo = (date: string) => calendarLabels(date, layers.value.holidays, layers.value.terms)
const days = computed(() => dateKeys.value.map(date => {
  const { holiday, term } = dayInfo(date)
  return { date, holiday, term, entries: entries.value.get(date) ?? [], outside: view.value === 'month' && date.slice(0, 7) !== selected.value.slice(0, 7) }
}))
const expandedEntries = computed(() => entries.value.get(expandedDate.value) ?? [])
const periodKey = computed(() => `${view.value}:${dateKeys.value[0]}:${dateKeys.value.at(-1)}`)
const periodLabel = computed(() => {
  const [year, month] = selected.value.split('-').map(Number)
  if (view.value === 'month') return `${year}年${month}月`
  const [firstYear, firstMonth, firstDay] = dateKeys.value[0].split('-').map(Number)
  const [lastYear, lastMonth, lastDay] = dateKeys.value[6].split('-').map(Number)
  const endYear = firstYear === lastYear ? '' : `${lastYear}年`
  return `${firstYear}年${firstMonth}月${firstDay}日 – ${endYear}${lastMonth}月${lastDay}日`
})
const createDisabled = computed(() => props.busy || !props.supportsPlanning)

function setView(value: string) { if (value === 'month' || value === 'week') view.value = value }
function shiftPeriod(offset: number) {
  selected.value = view.value === 'month' ? offsetMonth(selected.value, offset) : offsetDay(selected.value, 7 * offset)
}
function selectToday() {
  updateToday()
  selected.value = today.value
}
function add(date: string) {
  if (createDisabled.value) return
  const previous = selected.value
  selected.value = date
  if (view.value === 'month' && previous.slice(0, 7) !== date.slice(0, 7)) {
    // A new month replaces the trigger; give the shared dialog a valid focus return target.
    void nextTick(() => { focusSelectedDay(); emit('add', date) })
  } else emit('add', date)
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
  const deltas: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekdayIndex(date), End: 6 - weekdayIndex(date) }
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
async function complete(entry: CalendarEntry, completed: boolean, date: string) {
  if (props.busy) return
  const hadFocus = root.value?.contains(document.activeElement) && document.activeElement?.matches('.task-check input')
  const operation = props.save({ type: 'task.complete', projectId: entry.project.id, id: entry.task.id, completed })
  function restoreFocus() {
    if (!hadFocus) return
    const dialog = root.value?.querySelector('dialog[open]')
    const active = document.activeElement
    if (dialog && (!dialog.contains(active) || active === dialog)) dialog.querySelector('button')?.focus()
    else if (active === document.body) { selected.value = date; void nextTick(focusSelectedDay) }
  }
  await nextTick()
  restoreFocus()
  await operation
  await nextTick()
  restoreFocus()
}

defineExpose({ focusSelectedDay, focusTask, listOpen })
</script>

<template>
  <section ref="root" class="todo-calendar" aria-label="个人日历">
    <header class="calendar-toolbar">
      <div class="period-controls">
        <SegmentedControl class="calendar-views" :model-value="view" :options="views" label="日历视图" @update:model-value="setView" />
        <h2 aria-live="polite" class="calendar-period" :title="periodLabel">{{ periodLabel }}</h2>
        <Button size="sm" variant="ghost" @click="selectToday">今天</Button>
      </div>
      <div class="calendar-controls">
        <IconButton v-if="ready && supportsPlanning" :icon="Plus" size="sm" variant="secondary" label="新增待办" title="为选中日期新增待办"
          aria-haspopup="dialog" :aria-disabled="createDisabled" @click="add(selected)" />
        <ActionMenu label="日历显示选项" :items="layerItems" @select="toggleLayer">
          <template #default="{ triggerAttrs, openMenu }">
            <IconButton v-bind="triggerAttrs" size="sm" variant="secondary" :icon="SlidersHorizontal" label="显示选项" @click="openMenu" />
          </template>
        </ActionMenu>
        <div class="period-stepper">
          <IconButton size="sm" variant="secondary" :icon="ChevronLeft" :label="view === 'month' ? '上个月' : '上一周'" @click="shiftPeriod(-1)" />
          <IconButton size="sm" variant="secondary" :icon="ChevronRight" :label="view === 'month' ? '下个月' : '下一周'" @click="shiftPeriod(1)" />
        </div>
      </div>
    </header>

    <SurfacePanel variant="raised" corners="all" class="calendar-board" :class="`view-${view}`" :aria-busy="loading || undefined">
      <div class="weekday-strip" aria-hidden="true">
        <span v-for="(day, index) in weekdays" :key="day" :class="{ weekend: layers.weekends && index >= 5 }">{{ day }}</span>
      </div>
      <div :key="periodKey" class="calendar-days" role="group" :aria-label="`${view === 'month' ? '月历' : '周历'}日期`">
        <div v-for="(day, index) in days" :key="day.date" class="calendar-cell" :class="{
          selected: selected === day.date, outside: day.outside, today: today === day.date, weekend: layers.weekends && index % 7 >= 5,
        }">
          <button type="button" class="date-hit" :data-day="day.date" :tabindex="selected === day.date ? 0 : -1"
            :aria-current="today === day.date ? 'date' : undefined" :aria-pressed="selected === day.date"
            :aria-label="[dayLabel(day.date), day.holiday && `${day.holiday.name}${day.holiday.kind === 'off' ? '放假' : '调休上班'}`,
              day.term, day.entries.length ? `${day.entries.length} 项安排` : undefined].filter(Boolean).join('，')"
            @click="selectDay(day.date)" @keydown="onDayKey($event, day.date)" />
          <div class="cell-date" aria-hidden="true">
            <time :datetime="day.date">{{ Number(day.date.slice(-2)) }}</time>
            <span v-if="day.holiday" class="holiday-mark" :class="`mark-${day.holiday.kind}`">{{ day.holiday.kind === 'off' ? '休' : '班' }}</span>
          </div>
          <button v-if="ready && supportsPlanning" type="button" class="cell-add" :tabindex="selected === day.date ? 0 : -1"
            :aria-disabled="createDisabled" aria-haspopup="dialog" :aria-label="`${dayLabel(day.date)}新增待办`" @click="add(day.date)">
            <Plus aria-hidden="true" />
          </button>
          <div class="cell-caption" aria-hidden="true">
            <span v-if="day.holiday">{{ day.holiday.name }}</span>
            <span v-if="day.term" class="cell-term">{{ day.term }}</span>
          </div>
          <CalendarTaskList v-if="day.entries.length" class="cell-tasks" compact :date="day.date" :entries="day.entries"
            :busy="busy" @complete="(entry, completed) => complete(entry, completed, day.date)" @open-task="openTask" />
          <button v-if="day.entries.length" type="button" class="cell-count" :data-day-list="day.date"
            :aria-label="`查看${dayLabel(day.date)}的全部待办`" aria-haspopup="dialog" @click="showDayList(day.date)">
            {{ day.entries.length }} 项
          </button>
        </div>
      </div>
    </SurfacePanel>
    <p v-if="loading && !ready" class="calendar-status" role="status">正在读取待办…</p>
    <p v-else-if="ready && !supportsPlanning" class="calendar-status">当前服务不支持待办排期</p>
    <Dialog v-if="expandedDate" :open="listOpen" :title="dayLabel(expandedDate)" @update:open="dismissDayList">
      <MessageHost v-if="listOpen" :queue="messages" />
      <CalendarTaskList v-if="expandedEntries.length" :entries="expandedEntries" :date="expandedDate" :busy="busy"
        @complete="(entry, completed) => complete(entry, completed, expandedDate)" @open-task="openTask" />
      <p v-else class="calendar-status">暂无待办</p>
    </Dialog>
  </section>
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
.period-controls, .calendar-controls, .period-stepper { display: flex; align-items: center; gap: 6px; }
.calendar-toolbar { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px 14px; }
.period-controls { min-inline-size: 0; gap: 4px 8px; }
.period-controls > :not(.calendar-period) { flex: none; }
.calendar-views { margin-inline-end: 4px; }
.period-stepper {
  position: relative;
  margin-inline-start: 4px;
  padding-inline-start: 11px;
}
.period-stepper::before {
  content: '';
  position: absolute;
  inset-inline-start: 0;
  block-size: 18px;
  border-inline-start: 1px solid var(--zj-border);
  box-shadow: 1px 0 #ffffff28;
}
.calendar-toolbar :deep(.zj-button.is-ghost) {
  --_button-hover: var(--calendar-hover);
  --_button-press: var(--calendar-pressed);
}
.calendar-toolbar :deep(.zj-button.is-ghost:active:not(:disabled, [aria-disabled])) { translate: none; }
.calendar-controls { justify-self: end; }
.calendar-period { margin: 0; font-weight: 400; font-size: 15px; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.calendar-board {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-inline-size: 0;
}
.weekday-strip, .calendar-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; }
.weekday-strip { margin-block-end: 4px; }
.weekday-strip span { padding-block: 5px; border-radius: 5px; text-align: center; font-size: 11px; color: var(--zj-ui-muted); }
.weekday-strip .weekend { background: var(--zj-control-track); }
.calendar-days { flex: 1; grid-auto-rows: 1fr; }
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
  transition: background-color var(--zj-motion-fast) ease-out, box-shadow var(--zj-motion-fast) ease-out;
}
.view-week .calendar-cell { min-block-size: 140px; }
.calendar-cell.weekend { --day-face: var(--zj-control-track); }
.calendar-cell.outside { --day-face: transparent; color: var(--zj-ui-muted); }
.calendar-cell:not(.selected):hover { --day-face: var(--calendar-hover); }
.calendar-cell:has(.date-hit:active) { --day-face: var(--calendar-pressed); box-shadow: var(--zj-inset-shadow); }
.calendar-cell.selected { --day-face: var(--calendar-selected); color: var(--zj-ink); box-shadow: var(--zj-inset-shadow); }
.date-hit { position: absolute; inset: 0; inline-size: 100%; border: 0; border-radius: inherit; background: transparent; cursor: pointer; }
.date-hit:focus-visible { outline-offset: -2px; }
.cell-date { display: flex; align-items: center; flex: none; gap: 3px; font-size: 12px; font-variant-numeric: tabular-nums; pointer-events: none; }
.cell-date time { display: grid; place-items: center; min-inline-size: 19px; min-block-size: 19px; border-radius: 5px; }
.today .cell-date time { color: var(--zj-button-primary-ink); background: var(--zj-button-primary-surface); }
.holiday-mark {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
}
.holiday-mark::before { content: ''; inline-size: 4px; block-size: 4px; border-radius: 50%; background: currentColor; }
.mark-off { color: color-mix(in srgb, var(--zj-status-danger-ink) 60%, var(--zj-ui-muted)); }
.mark-work { color: color-mix(in srgb, var(--zj-status-warning-ink) 60%, var(--zj-ui-muted)); }
.cell-caption { display: flex; gap: 4px; font-size: 10px; line-height: 13px; color: var(--zj-ui-muted); pointer-events: none; }
.cell-caption span { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cell-caption .cell-term { flex-shrink: 0; max-inline-size: 100%; }
.cell-tasks {
  position: relative;
  flex: 1;
  min-block-size: 0;
  /* Dense lists scroll inside the day instead of setting the height of the whole week. */
  contain: size;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--zj-ui-muted) 42%, transparent) transparent;
}
.cell-count, .cell-add {
  border: 0;
  color: var(--zj-ui-muted);
  background-color: transparent;
  cursor: pointer;
  transition: background-color var(--zj-motion-fast) ease-out, opacity var(--zj-motion-fast) ease-out;
}
.cell-count { display: none; position: relative; align-self: flex-start; padding: 1px 4px; border-radius: 4px; font: inherit; font-size: 10px; line-height: 1.2; }
.cell-count:hover, .cell-add:hover:not([aria-disabled='true']) { color: var(--zj-ink); background-color: var(--calendar-hover); }
.cell-count:active, .cell-add:active:not([aria-disabled='true']) { background-color: var(--calendar-pressed); box-shadow: var(--zj-inset-shadow); }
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
.cell-add svg { inline-size: 13px; block-size: 13px; stroke-width: 1.6; }
.calendar-cell:hover .cell-add, .calendar-cell:focus-within .cell-add { visibility: visible; opacity: 1; }
.cell-add[aria-disabled='true'] { opacity: .55; cursor: not-allowed; }
.calendar-status { margin: 0; font-size: 11px; color: var(--zj-ui-muted); }
@container todo-calendar (max-width: 26rem) {
  .calendar-toolbar { gap: 8px; }
  .period-controls { gap: 4px; }
  .calendar-views { margin-inline-end: 0; }
  .calendar-cell { min-block-size: 56px; padding-inline: 2px; }
  .cell-add { display: none; }
  .cell-tasks { display: none; }
  .cell-count { display: inline-block; }
}
@container todo-calendar (max-width: 22rem) {
  .calendar-toolbar { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: no-preference) {
  .calendar-days { animation: calendar-reveal var(--zj-motion-fast) ease-out; }
}
@keyframes calendar-reveal { from { opacity: .78; } to { opacity: 1; } }
@media (forced-colors: active) {
  .calendar-cell { border: 1px solid ButtonText; }
  .calendar-cell.selected { border-color: Highlight; }
  .today .cell-date time { outline: 1px solid Highlight; }
}
</style>
