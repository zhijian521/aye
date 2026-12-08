<script setup lang="ts">
import type { ProjectTask } from '../../contracts/project-todos'

defineProps<{ task: Pick<ProjectTask, 'plan' | 'dueDate' | 'completedOn'>; overdue?: boolean }>()
</script>

<template>
  <time v-if="task.completedOn" :datetime="task.completedOn">完成于 {{ task.completedOn }}</time>
  <time v-if="task.plan?.date && task.plan.date !== task.dueDate" :datetime="task.plan.date">计划 {{ task.plan.date }}</time>
  <time v-if="task.dueDate" :datetime="task.dueDate" :class="{ 'is-overdue': overdue }">
    {{ task.plan?.date === task.dueDate ? '计划与截止' : '截止' }} {{ task.dueDate }}
  </time>
</template>

<style scoped>
.is-overdue { color: var(--zj-status-danger-ink, #772c31); }
</style>
