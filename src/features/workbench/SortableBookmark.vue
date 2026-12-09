<script setup lang="ts">
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable'
import { useSortable } from '@dnd-kit/vue/sortable'
import { useTemplateRef } from 'vue'

const props = defineProps<{ id: string; index: number; disabled: boolean }>()
const row = useTemplateRef<HTMLElement>('row')
const { isDragging, isDropTarget } = useSortable({
  id: () => props.id, index: () => props.index, type: 'bookmark', accept: 'bookmark',
  element: row,
  handle: () => row.value?.querySelector<HTMLElement>('[data-bookmark-handle]'),
  disabled: () => props.disabled,
  plugins: [SortableKeyboardPlugin],
})
</script>

<template>
  <li ref="row" :data-bookmark-id="id" :class="{ 'is-dragging': isDragging, 'is-drop-target': isDropTarget }">
    <slot />
  </li>
</template>
