<script setup lang="ts">
import { t } from '../../../localization'
import { useDraggable } from '@dnd-kit/vue'
import { ref, watch } from 'vue'

const props = defineProps<{ id: string; projectId: string; taskId: string; taskTitle: string; disabled: boolean }>()
const row = ref<HTMLLIElement>()
const suppressClick = ref(false)
const { isDragging } = useDraggable({
    id: () => props.id,
    type: 'calendar-task',
    data: () => ({ projectId: props.projectId, taskId: props.taskId, taskTitle: props.taskTitle }),
    element: row,
    disabled: () => props.disabled,
})

watch(isDragging, (dragging) => {
    if (dragging) suppressClick.value = true
})

function resetClickSuppression() {
    if (!isDragging.value) suppressClick.value = false
}

function suppressPostDragClick(event: MouseEvent) {
    if (!suppressClick.value || event.detail === 0) return
    suppressClick.value = false
    event.preventDefault()
    event.stopImmediatePropagation()
}
</script>

<template>
    <li
        ref="row"
        role="listitem"
        tabindex="-1"
        :aria-label="disabled ? undefined : t('calendar.reschedule', { title: taskTitle })"
        :aria-roledescription="disabled ? t('calendar.task') : t('todos.draggable')"
        :data-calendar-task="taskId"
        :class="{ 'is-dragging': isDragging, 'is-draggable': !disabled }"
        @pointerdown.capture="resetClickSuppression"
        @click.capture="suppressPostDragClick"
    >
        <slot />
    </li>
</template>
