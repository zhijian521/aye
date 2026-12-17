<script setup lang="ts">
import { t } from '../../../localization'
import { AlarmClockIcon } from '../../../ui/icons'

import { Checkbox } from '../../../ui'
import { projectDisplayName } from '../task-planning'
import CalendarDraggableTask from './CalendarDraggableTask.vue'
import type { CalendarEntry } from './calendar-model'

const props = defineProps<{
  entries: readonly CalendarEntry[]
  date: string
  busy: boolean
  compact?: boolean
  skipTab?: boolean
  draggable?: boolean
  supportsPlanning?: boolean
}>()
const emit = defineEmits<{
  openTask: [entry: CalendarEntry]
  complete: [entry: CalendarEntry, completed: boolean]
  taskKey: [event: KeyboardEvent, entry: CalendarEntry]
  taskBlur: []
}>()
const key = (entry: CalendarEntry) => `${entry.project.id}:${entry.task.id}`
const isDeadline = (entry: CalendarEntry) => entry.task.dueDate === props.date
const canDrag = (entry: CalendarEntry) => entry.kind === 'task' && props.draggable
  && (!entry.task.plan?.date || props.supportsPlanning)
function openTask(entry: CalendarEntry) {
  if (!props.busy) emit('openTask', entry)
}
</script>

<template>
  <ul class="calendar-tasks" :class="{ compact }" :aria-label="t('calendar.dayTasks')">
    <template v-for="entry in entries" :key="key(entry)">
      <component :is="canDrag(entry) ? CalendarDraggableTask : 'li'"
        v-bind="canDrag(entry) ? { id: `calendar-task:${key(entry)}`, projectId: entry.project.id,
          taskId: entry.task.id, taskTitle: entry.task.title, disabled: busy } : {}"
        class="calendar-task" :class="{ done: entry.kind === 'task' && entry.task.completed,
          deadline: entry.kind === 'deadline' || isDeadline(entry) }">
        <template v-if="entry.kind === 'task'">
          <div class="task-check">
            <Checkbox label="" size="sm" :model-value="entry.task.completed" :tabindex="skipTab ? -1 : undefined"
              :aria-label="t('calendar.completionLabel', { title: entry.task.title })" :title="entry.task.completed ? t('calendar.reopen') : t('calendar.complete')" :aria-disabled="busy"
              @click="busy && $event.preventDefault()" @update:model-value="emit('complete', entry, $event)" />
          </div>
          <div class="task-copy">
            <button type="button" class="task-title" :data-entry="key(entry)" :title="entry.task.title" :aria-disabled="busy"
              :tabindex="skipTab ? -1 : undefined" aria-haspopup="dialog" :aria-keyshortcuts="canDrag(entry) && !busy ? 'Shift+Space' : undefined"
              @keydown="canDrag(entry) && emit('taskKey', $event, entry)" @blur="emit('taskBlur')"
              @click="openTask(entry)">{{ entry.task.title }}</button>
            <p v-if="!compact" class="task-meta">
              <span v-if="isDeadline(entry)" class="deadline-icon">{{ t('calendar.due') }}</span>
              <span>{{ projectDisplayName(entry.project) }}</span>
              <time v-if="entry.task.completedOn" :datetime="entry.task.completedOn">{{ t('todos.completedOn', { date: entry.task.completedOn }) }}</time>
            </p>
          </div>
        </template>
        <template v-else>
          <AlarmClockIcon class="zj-icon deadline-icon" aria-hidden="true" />
          <div class="task-copy">
            <span class="task-title" :title="t('calendar.dueTitle', { title: entry.task.title })">
              <span class="sr-only">{{ t('calendar.duePrefix') }}</span>{{ entry.task.title }}
            </span>
            <p v-if="!compact" class="task-meta">
              <span class="deadline-icon">{{ t('calendar.due') }}</span>
              <span>{{ projectDisplayName(entry.project) }}</span>
              <time v-if="entry.task.completedOn" :datetime="entry.task.completedOn">{{ t('todos.completedOn', { date: entry.task.completedOn }) }}</time>
            </p>
          </div>
        </template>
      </component>
    </template>
  </ul>
</template>

<style scoped>
.calendar-tasks { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; min-inline-size: 0; }
.calendar-task {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: 5px;
  min-inline-size: 0;
  padding: 5px 6px;
  border-radius: 5px;
  background-color: var(--zj-control-track);
  transition: background-color var(--zj-motion-fast) ease-out, opacity var(--zj-motion-fast) ease-out;
}
.calendar-task.deadline { background-color: color-mix(in srgb, var(--zj-status-warning-ink) 13%, transparent); }
.calendar-task:has(button.task-title:not([aria-disabled='true']):hover) { background-color: var(--calendar-hover); }
.calendar-task:has(button.task-title:not([aria-disabled='true']):active) { background-color: var(--calendar-pressed); }
.calendar-task.is-dragging { opacity: .45; }
.task-check { inline-size: 20px; block-size: 21px; }
.task-check :deep(.checkbox-field) {
  display: grid;
  grid-template-columns: 1fr;
  justify-items: center;
  gap: 0;
  inline-size: 100%;
  block-size: 100%;
}
.task-check :deep(.zj-choice-input) { pointer-events: none; }
.task-check :deep(span:last-child) { display: none; }
.task-check :deep(.checkbox-field:has(input[aria-disabled='true'])) { cursor: not-allowed; }
.sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.task-copy { min-inline-size: 0; }
.task-title {
  display: block;
  min-inline-size: 0;
  max-inline-size: 100%;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--zj-text-control, 13px);
  line-height: 21px;
  text-align: start;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
button.task-title { cursor: pointer; }
button.task-title:hover { text-decoration: underline; }
.done .task-title { text-decoration: line-through; }
.task-meta { display: flex; flex-wrap: wrap; gap: 2px 6px; margin: 0; color: var(--zj-ui-muted); font-size: var(--zj-text-fine, 11px); }
.deadline-icon { --zj-icon-accent: initial; color: var(--zj-status-warning-ink); }
.calendar-task > .deadline-icon { inline-size: 14px; block-size: 14px; margin: 3px 0 0; }
.calendar-task.is-draggable { cursor: grab; user-select: none; }
.calendar-task.is-draggable:active { cursor: grabbing; }
.calendar-task.is-draggable:focus-visible { outline: 2px solid var(--zj-button-primary-surface); outline-offset: 1px; }
.compact { align-content: start; gap: 2px; }
.compact .calendar-task { grid-template-columns: 18px minmax(0, 1fr); gap: 2px; padding: 1px 3px 1px 1px; }
.compact .task-check { inline-size: 18px; block-size: 18px; }
.compact .calendar-task > .deadline-icon { inline-size: 13px; block-size: 13px; justify-self: center; margin: 2px 0 0; }
.compact .task-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  inline-size: 100%;
  overflow: hidden;
  font-size: var(--zj-text-control, 13px);
  line-height: 18px;
}
.compact .task-title:focus-visible { outline-offset: -2px; }
@media (prefers-reduced-motion: reduce) { .calendar-task { transition: none; } }
</style>
