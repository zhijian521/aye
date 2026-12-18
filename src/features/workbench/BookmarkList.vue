<script setup lang="ts">
import { Accessibility, KeyboardSensor, PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragStartEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { computed, nextTick, ref } from 'vue'

import { t } from '../../localization'
import type { Bookmark } from '../../contracts/bookmarks'
import SortableBookmark from './SortableBookmark.vue'

const props = defineProps<{
  bookmarks: readonly Bookmark[]
  disabled?: boolean
  compact?: boolean
  move: (id: string, beforeId: string | null) => Promise<void>
}>()
const optimisticBookmarks = ref<readonly Bookmark[]>()
const displayedBookmarks = computed(() => optimisticBookmarks.value ?? props.bookmarks)
const accessibility = Accessibility.configure({
  screenReaderInstructions: { get draggable() { return t('home.bookmarkKeyboard') } },
  announcements: {
    dragstart: ({ operation }: DragStartEvent) => {
      const item = displayedBookmarks.value.find(bookmark => bookmark.id === operation.source?.id)
      return item ? t('home.bookmarkDragStart', { title: item.title }) : undefined
    },
    dragend: ({ canceled }: DragEndEvent) => t(canceled ? 'home.bookmarkDragCancel' : 'home.bookmarkDragDrop'),
  },
})
const plugins: DragDropProviderProps['plugins'] = defaults => [...defaults.filter(plugin => plugin !== Accessibility), accessibility]
const keyboard = KeyboardSensor.configure({
  keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Tab'], up: ['ArrowUp'],
    down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'] },
})
const bookmarkDragDelay = 300
const pointer = PointerSensor.configure({
  activationConstraints: [new PointerActivationConstraints.Delay({ value: bookmarkDragDelay, tolerance: 8 })],
})
const sensors: DragDropProviderProps['sensors'] = defaults =>
  [...defaults.filter(sensor => sensor !== KeyboardSensor && sensor !== PointerSensor), keyboard, pointer]

async function drop(event: DragEndEvent) {
  const { source, target } = event.operation
  if (event.canceled || props.disabled || !isSortable(source) || !isSortable(target) || source.index === target.index) return
  const id = source.id
  if (typeof id !== 'string') return
  const handle = source.handle
  const focused = document.activeElement === handle
  const current = displayedBookmarks.value
  const sourceIndex = current.findIndex(item => item.id === id)
  const targetId = target.id
  if (sourceIndex < 0 || typeof targetId !== 'string') return
  const targetIndex = current.findIndex(item => item.id === targetId)
  if (targetIndex < 0 || sourceIndex === targetIndex) return
  const beforeId = current[targetIndex + (targetIndex > sourceIndex ? 1 : 0)]?.id ?? null
  const reordered = current.slice()
  const [bookmark] = reordered.splice(sourceIndex, 1)
  if (!bookmark) return
  reordered.splice(targetIndex, 0, bookmark)
  optimisticBookmarks.value = reordered
  try {
    await props.move(id, beforeId)
    await nextTick()
  } catch {
    // Parent reports the save error; dropping the override restores its canonical order.
  } finally {
    optimisticBookmarks.value = undefined
  }
  await nextTick()
  if (focused && handle instanceof HTMLElement && handle.isConnected && document.activeElement === document.body) handle.focus()
}
</script>

<template>
  <DragDropProvider :plugins="plugins" :sensors="sensors" @drag-end="drop">
    <ul class="bookmark-list" :class="{ 'is-compact': compact }" :aria-label="t('home.bookmarkList')">
      <SortableBookmark v-for="(item, index) in displayedBookmarks" :id="item.id" :key="item.id" :index="index"
        :disabled="!!disabled || displayedBookmarks.length < 2">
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
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 84px), 1fr));
  grid-auto-rows: var(--home-row-height);
  min-block-size: calc(var(--home-row-height) + 6px);
}
.bookmark-list::-webkit-scrollbar { display: none; }
.bookmark-list > li { min-inline-size: 0; border-radius: var(--zj-control-radius-inner); transition: background-color 140ms ease-out, box-shadow 140ms ease-out, opacity 140ms ease-out; }
.bookmark-list > li.is-dragging { z-index: 1; background: var(--zj-drag-surface); box-shadow: var(--zj-drag-shadow); }
.bookmark-list > li.is-drop-target { background: var(--zj-control-track); box-shadow: var(--zj-drop-shadow); }
@media (prefers-reduced-motion: reduce) { .bookmark-list > li { transition: none; } }
</style>
