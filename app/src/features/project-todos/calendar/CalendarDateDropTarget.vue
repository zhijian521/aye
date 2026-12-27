<script setup lang="ts">
import { useDroppable } from '@dnd-kit/vue'
import { useTemplateRef } from 'vue'

const props = defineProps<{ date: string; disabled: boolean }>()
const target = useTemplateRef<HTMLElement>('target')
const { isDropTarget } = useDroppable({
    id: () => `calendar-date:${props.date}`,
    element: target,
    type: 'calendar-date',
    accept: 'calendar-task',
    data: () => ({ date: props.date }),
    disabled: () => props.disabled,
})
</script>

<template>
    <div ref="target" :data-drop-date="date" class="calendar-cell" :class="{ 'is-drop-target': isDropTarget }">
        <slot />
    </div>
</template>
