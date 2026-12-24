<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { gridHoldDelay, useSortableGridItem } from '../../shared/sortable-grid'

const props = defineProps<{ id: string; index: number; kind: 'bookmark' | 'shortcut'; disabled: boolean }>()
const row = useTemplateRef<HTMLElement>('row')
const { isDragging, isDropping, isDropTarget } = useSortableGridItem({
    id: () => props.id,
    index: () => props.index,
    type: props.kind,
    accept: props.kind,
    element: row,
    handle: () => row.value?.querySelector('button'),
    disabled: () => props.disabled,
})

// 快速划过、长按后原地松开和取消拖动都不应触发跳转。保留键盘和辅助技术的点击。
let press: { x: number; y: number; start: number } | undefined
function begin(event: PointerEvent) {
    if (event.isPrimary && event.button === 0) press = { x: event.clientX, y: event.clientY, start: event.timeStamp }
}
function track(event: PointerEvent) {
    if (press && event.isPrimary && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) press = undefined
}
function guardClick(event: MouseEvent) {
    if (
        isDragging.value ||
        isDropping.value ||
        (event.detail > 0 && (!press || event.timeStamp - press.start >= gridHoldDelay))
    ) {
        event.preventDefault()
        event.stopPropagation()
    }
    press = undefined
}
</script>

<template>
    <li
        ref="row"
        class="home-tile"
        :data-bookmark-id="kind === 'bookmark' ? id : undefined"
        :class="{ 'is-dragging': isDragging, 'is-drop-target': isDropTarget && !isDragging }"
        @pointerdown.capture="begin"
        @pointermove.capture="track"
        @pointercancel="press = undefined"
        @pointerleave="press = undefined"
        @click.capture="guardClick"
    >
        <slot />
    </li>
</template>

<style scoped>
.home-tile {
    min-inline-size: 0;
}
.home-tile :deep(button) {
    cursor: pointer;
    touch-action: pan-y;
    user-select: none;
}
.home-tile :deep(.tile-face) {
    border-radius: calc(var(--zj-radius) + 2px);
    background: color-mix(in srgb, var(--zj-surface) 50%, var(--zj-select-menu));
    box-shadow: var(--zj-button-secondary-shadow);
    transition:
        transform var(--zj-motion-fast) ease-out,
        box-shadow var(--zj-motion-fast) ease-out,
        background-color var(--zj-motion-fast) ease-out;
}
.home-tiles:not(.is-sorting) .home-tile :deep(button:is(:hover, :focus-visible) .tile-face) {
    --tile-motion: translateY(-2px);
    background: var(--zj-select-menu);
    box-shadow: var(--zj-compact-shadow);
}
.home-tiles:not(.is-sorting) .home-tile :deep(button:active .tile-face) {
    --tile-motion: scale(0.94);
    background: var(--zj-surface);
    box-shadow: var(--zj-inset-shadow);
}
.home-tile.is-dragging :deep(.item-label) {
    visibility: hidden;
}
.home-tile.is-dragging :deep(.tile-face) {
    --tile-motion: translateY(-4px) scale(1.05);
    background: var(--zj-drag-item-surface);
    box-shadow: var(--zj-drag-shadow);
    outline: 1px solid var(--zj-outline-edge);
}
.home-tile.is-drop-target :deep(.tile-face) {
    background: var(--zj-control-track);
    box-shadow: var(--zj-drop-shadow);
    outline: 2px solid var(--zj-focus);
    outline-offset: 1px;
}
.home-tile[data-dnd-placeholder] :deep(.tile-face) {
    visibility: visible;
    transform: none;
    background: var(--zj-control-track);
    box-shadow: none;
    outline: 1px dashed var(--zj-outline-edge);
    outline-offset: -1px;
}
.home-tile[data-dnd-placeholder] :deep(.tile-face > *) {
    visibility: hidden;
}
@media (prefers-reduced-motion: no-preference) {
    .home-tile :deep(.tile-face) {
        transform: var(--tile-motion, none);
    }
}
@media (prefers-reduced-motion: reduce) {
    .home-tile :deep(.tile-face) {
        transition: none;
    }
}
</style>
