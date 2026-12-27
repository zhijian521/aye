<script setup lang="ts">
import { formatDateKey, t } from '../../localization'
import type { ProjectTask } from '../../contracts/project-todos'

defineProps<{ task: Pick<ProjectTask, 'dueDate' | 'completedOn'>; overdue?: boolean }>()
</script>

<template>
    <time v-if="task.dueDate" class="agenda-date-due" :datetime="task.dueDate" :class="{ 'is-overdue': overdue }">
        {{ formatDateKey(task.dueDate) }}
    </time>
    <time v-if="task.completedOn" class="agenda-date-completed" :datetime="task.completedOn">
        {{ t('todos.completedOn', { date: formatDateKey(task.completedOn) }) }}
    </time>
</template>

<style scoped>
.is-overdue {
    color: var(--zj-status-danger-ink, #772c31);
}
</style>
