<script setup lang="ts">
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable'
import { useSortable } from '@dnd-kit/vue/sortable'
import { useTemplateRef } from 'vue'

const props = defineProps<{ id: string; index: number; disabled: boolean }>()
const row = useTemplateRef<HTMLElement>('row')
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const { isDragging, isDropTarget } = useSortable({
  id: () => props.id, index: () => props.index, type: 'bookmark', accept: 'bookmark',
  element: row,
  handle: () => row.value?.querySelector<HTMLElement>('[data-bookmark-handle]'),
  disabled: () => props.disabled,
  transition: reduceMotion ? undefined : { duration: 300, easing: 'cubic-bezier(0.25, 1, 0.5, 1)' },
  plugins: [SortableKeyboardPlugin],
})
</script>

<template>
  <li ref="row" :data-bookmark-id="id" :class="{ 'is-dragging': isDragging, 'is-drop-target': isDropTarget }">
    <slot />
  </li>
</template>
