<script setup lang="ts">
import { AlarmClockIcon } from '../../../ui/icons'

import { Checkbox } from '../../../ui'
import { projectDisplayName } from '../task-planning'
import type { CalendarEntry } from './calendar-model'

const props = defineProps<{ entries: readonly CalendarEntry[]; date: string; busy: boolean; compact?: boolean; skipTab?: boolean }>()
const emit = defineEmits<{ openTask: [entry: CalendarEntry]; complete: [entry: CalendarEntry, completed: boolean] }>()
const key = (entry: CalendarEntry) => `${entry.project.id}:${entry.task.id}`
const isDeadline = (entry: CalendarEntry) => entry.task.dueDate === props.date
</script>

<template>
  <ul class="calendar-tasks" :class="{ compact }" aria-label="日期待办">
    <li v-for="entry in entries" :key="key(entry)" class="calendar-task"
      :class="{ done: entry.task.completed, deadline: isDeadline(entry) }">
      <div v-if="entry.kind === 'task'" class="task-check">
        <Checkbox label="" size="sm" :model-value="entry.task.completed" :tabindex="skipTab ? -1 : undefined"
          :aria-label="`待办完成状态：${entry.task.title}`" :title="entry.task.completed ? '恢复待办' : '完成待办'" :aria-disabled="busy"
          @click="busy && $event.preventDefault()" @update:model-value="emit('complete', entry, $event)" />
      </div>
      <AlarmClockIcon v-else class="zj-icon deadline-icon" aria-hidden="true" />
      <div class="task-copy">
        <span v-if="entry.kind === 'deadline'" class="task-title" :title="`截止：${entry.task.title}`">
          <span class="sr-only">截止：</span>{{ entry.task.title }}
        </span>
        <button v-else type="button" class="task-title" :data-entry="key(entry)" :title="entry.task.title" :aria-disabled="busy"
          :tabindex="skipTab ? -1 : undefined" aria-haspopup="dialog" @click="!busy && emit('openTask', entry)">{{ entry.task.title }}</button>
        <p v-if="!compact" class="task-meta">
          <span v-if="isDeadline(entry)" class="deadline-icon">截止</span>
          <span>{{ projectDisplayName(entry.project) }}</span>
          <time v-if="entry.task.completedOn" :datetime="entry.task.completedOn">完成于 {{ entry.task.completedOn }}</time>
        </p>
      </div>
    </li>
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
  transition: background-color var(--zj-motion-fast) ease-out;
}
.calendar-task.deadline { background-color: color-mix(in srgb, var(--zj-status-warning-ink) 13%, transparent); }
.calendar-task:has(button.task-title:not([aria-disabled='true']):hover) { background-color: var(--calendar-hover); }
.calendar-task:has(button.task-title:not([aria-disabled='true']):active) { background-color: var(--calendar-pressed); }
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
  font-size: 13px;
  line-height: 21px;
  text-align: start;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
button.task-title { cursor: pointer; }
button.task-title:hover { text-decoration: underline; }
.done .task-title { text-decoration: line-through; }
.task-meta { display: flex; flex-wrap: wrap; gap: 2px 6px; margin: 0; color: var(--zj-ui-muted); font-size: 11px; }
.deadline-icon { color: var(--zj-status-warning-ink); }
.calendar-task > .deadline-icon { inline-size: 14px; block-size: 14px; margin: 3px 0 0; }
.compact { align-content: start; gap: 2px; }
.compact .calendar-task { grid-template-columns: 18px minmax(0, 1fr); gap: 2px; padding: 1px 3px 1px 1px; }
.compact .task-check { inline-size: 18px; block-size: 18px; }
.compact .calendar-task > .deadline-icon { inline-size: 10px; block-size: 10px; justify-self: center; margin: 4px 0 0; }
.compact .task-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  inline-size: 100%;
  overflow: hidden;
  font-size: 12px;
  line-height: 18px;
}
.compact .task-title:focus-visible { outline-offset: -2px; }
</style>
