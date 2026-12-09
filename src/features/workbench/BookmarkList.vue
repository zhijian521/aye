<script setup lang="ts">
import { Accessibility, KeyboardSensor } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { nextTick } from 'vue'

import type { Bookmark } from '../../contracts/bookmarks'
import SortableBookmark from './SortableBookmark.vue'

const props = defineProps<{
  bookmarks: readonly Bookmark[]
  disabled?: boolean
  compact?: boolean
  move: (id: string, beforeId: string | null) => Promise<void>
}>()
const accessibility = Accessibility.configure({
  screenReaderInstructions: { draggable: '按空格拾取书签，用方向键移动，再按空格放下，按 Esc 取消。' },
})
const plugins: DragDropProviderProps['plugins'] = defaults => [...defaults.filter(plugin => plugin !== Accessibility), accessibility]
const keyboard = KeyboardSensor.configure({
  keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Tab'], up: ['ArrowUp'],
    down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'] },
})
const sensors: DragDropProviderProps['sensors'] = defaults => [...defaults.filter(sensor => sensor !== KeyboardSensor), keyboard]

async function drop(event: DragEndEvent) {
  const { source, target } = event.operation
  if (event.canceled || props.disabled || !isSortable(source) || !isSortable(target) || source.index === target.index) return
  const id = source.id
  if (typeof id !== 'string') return
  const handle = source.handle
  const focused = document.activeElement === handle
  await props.move(id, props.bookmarks[target.index + (target.index > source.index ? 1 : 0)]?.id ?? null)
  await nextTick()
  if (focused && handle instanceof HTMLElement && handle.isConnected && document.activeElement === document.body) handle.focus()
}
</script>

<template>
  <DragDropProvider :plugins="plugins" :sensors="sensors" @drag-end="drop">
    <ul class="bookmark-list" :class="{ 'is-compact': compact }" aria-label="书签列表">
      <SortableBookmark v-for="(item, index) in bookmarks" :id="item.id" :key="item.id" :index="index"
        :disabled="!!disabled || bookmarks.length < 2">
        <slot :bookmark="item" :index="index" />
      </SortableBookmark>
    </ul>
  </DragDropProvider>
</template>

<style scoped>
.bookmark-list {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 14.5rem), 15rem));
  align-content: start;
  gap: 5px;
  min-block-size: 0;
  margin: 0;
  padding: 3px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  list-style: none;
}
.bookmark-list.is-compact {
  contain: size;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 58px), 1fr));
  grid-auto-rows: 57px;
}
.bookmark-list::-webkit-scrollbar { display: none; }
.bookmark-list > li { min-inline-size: 0; border-radius: var(--zj-control-radius-inner); }
.bookmark-list > li.is-dragging { opacity: .55; }
.bookmark-list > li.is-drop-target { box-shadow: inset 0 0 0 1px var(--zj-focus); }
</style>
