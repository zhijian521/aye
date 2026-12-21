<script setup lang="ts">
import { computed } from 'vue'
import { taskDate } from './task-planning'
import { formatDateKey, t } from '../../localization'
import type { ProjectTask } from '../../contracts/project-todos'

const props = defineProps<{ task: Pick<ProjectTask, 'plan' | 'dueDate' | 'completedOn'>; overdue?: boolean }>()
const date = computed(() => taskDate(props.task))
</script>

<template>
  <time v-if="date" class="agenda-date-due" :datetime="date" :class="{ 'is-overdue': overdue }">
    {{ formatDateKey(date) }}
  </time>
  <time v-if="task.completedOn" class="agenda-date-completed" :datetime="task.completedOn">
    {{ t('todos.completedOn', { date: formatDateKey(task.completedOn) }) }}
  </time>
</template>

<style scoped>
.is-overdue { color: var(--zj-status-danger-ink, #772c31); }
</style>
