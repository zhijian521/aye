<script setup lang="ts" generic="T extends Bookmark | ShortcutItem">
import { Accessibility } from '@dnd-kit/dom'
import { DragDropProvider } from '@dnd-kit/vue'
import type { DragDropProviderProps, DragEndEvent, DragStartEvent } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { computed, nextTick, ref, shallowRef } from 'vue'

import { t } from '../../localization'
import { gridSensors } from '../../shared/sortable-grid'
import type { Bookmark } from '../../contracts/bookmarks'
import type { ShortcutItem } from '../../ui'
import SortableHomeTile from './SortableHomeTile.vue'

const props = defineProps<{
    items: readonly T[]
    kind: 'bookmark' | 'shortcut'
    disabled?: boolean
    move: (id: string, beforeId: string | null) => Promise<void> | void
}>()
const sorting = ref(false)
const optimistic = shallowRef<readonly T[]>()
const displayed = computed(() => optimistic.value ?? props.items)
const accessibility = Accessibility.configure({
    screenReaderInstructions: {
        get draggable() {
            return t('home.tileKeyboard')
        },
    },
    announcements: {
        dragstart: ({ operation }: DragStartEvent) => {
            const item = displayed.value.find((tile) => tile.id === operation.source?.id)
            return item ? t('home.tileDragStart', { title: 'title' in item ? item.title : item.label }) : undefined
        },
        dragend: ({ canceled }: DragEndEvent) => t(canceled ? 'home.tileDragCancel' : 'home.tileDragDrop'),
    },
})
const plugins: DragDropProviderProps['plugins'] = (defaults) => [
    ...defaults.filter((plugin) => plugin !== Accessibility),
    accessibility,
]

async function drop(event: DragEndEvent) {
    sorting.value = false
    const { source, target } = event.operation
    if (event.canceled || props.disabled || !isSortable(source) || !isSortable(target) || source.index === target.index)
        return
    const id = source.id
    if (typeof id !== 'string') return
    const handle = source.handle
    const focused = document.activeElement === handle
    const current = displayed.value
    const sourceIndex = current.findIndex((item) => item.id === id)
    const targetId = target.id
    if (sourceIndex < 0 || typeof targetId !== 'string') return
    const targetIndex = current.findIndex((item) => item.id === targetId)
    if (targetIndex < 0 || sourceIndex === targetIndex) return
    const beforeId = current[targetIndex + (targetIndex > sourceIndex ? 1 : 0)]?.id ?? null
    const reordered = current.slice()
    const [tile] = reordered.splice(sourceIndex, 1)
    if (!tile) return
    reordered.splice(targetIndex, 0, tile)
    optimistic.value = reordered
    try {
        await props.move(id, beforeId)
        await nextTick()
    } catch {
        // Parent reports the save error; dropping the override restores its canonical order.
    } finally {
        optimistic.value = undefined
    }
    await nextTick()
    if (focused && handle instanceof HTMLElement && handle.isConnected && document.activeElement === document.body)
        handle.focus()
}
</script>

<template>
    <ul class="home-tiles" :class="{ 'is-sorting': sorting }" :data-count="items.length">
        <DragDropProvider :plugins="plugins" :sensors="gridSensors" @drag-start="sorting = true" @drag-end="drop">
            <SortableHomeTile
                v-for="(item, index) in displayed"
                :id="item.id"
                :key="item.id"
                :index="index"
                :kind="kind"
                :disabled="!!disabled || displayed.length < 2"
            >
                <slot :item="item" :sorting="sorting" />
            </SortableHomeTile>
        </DragDropProvider>
    </ul>
</template>

<style scoped>
.home-tiles {
    display: grid;
    gap: var(--home-tile-gap, 5px);
    min-block-size: 0;
    margin: 0;
    padding: 3px;
    list-style: none;
}
.bookmark-list {
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
    align-content: start;
    contain: size;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--home-bookmark-row)), 1fr));
    grid-auto-rows: var(--home-bookmark-row);
    flex: none;
    block-size: calc(var(--home-shelf-height) + 6px);
    margin-block: auto;
}
.bookmark-list::-webkit-scrollbar {
    display: none;
}
</style>
