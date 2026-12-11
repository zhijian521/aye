<script setup lang="ts">
import { formatDateKey, t } from '../../localization'
import type { ProjectTask } from '../../contracts/project-todos'

defineProps<{ task: Pick<ProjectTask, 'plan' | 'dueDate' | 'completedOn'>; overdue?: boolean }>()
</script>

<template>
  <time v-if="task.completedOn" :datetime="task.completedOn">{{ t('todos.completedOn', { date: formatDateKey(task.completedOn) }) }}</time>
  <time v-if="task.plan?.date && task.plan.date !== task.dueDate" :datetime="task.plan.date">{{ t('todos.plannedOn', { date: formatDateKey(task.plan.date) }) }}</time>
  <time v-if="task.dueDate" :datetime="task.dueDate" :class="{ 'is-overdue': overdue }">
    {{ t(task.plan?.date === task.dueDate ? 'todos.plannedAndDueOn' : 'todos.dueOn', { date: formatDateKey(task.dueDate) }) }}
  </time>
</template>

<style scoped>
.is-overdue { color: var(--zj-status-danger-ink, #772c31); }
</style>
