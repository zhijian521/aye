<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useSortableGridItem } from '../../shared/sortable-grid'

const props = defineProps<{ id: string; index: number; disabled: boolean }>()
const row = useTemplateRef<HTMLElement>('row')
const { isDragging, isDropTarget } = useSortableGridItem({
  id: () => props.id, index: () => props.index, type: 'bookmark', accept: 'bookmark',
  element: row,
  handle: () => row.value?.querySelector<HTMLElement>('[data-bookmark-handle]'),
  disabled: () => props.disabled,
})
</script>

<template>
  <li ref="row" :data-bookmark-id="id" :class="{ 'is-dragging': isDragging, 'is-drop-target': isDropTarget }">
    <slot />
  </li>
</template>
