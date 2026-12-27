<script setup lang="ts">
import { useTemplateRef } from 'vue'

import CountBadge from './CountBadge.vue'
import { useSelectionIndicator } from './selection-indicator'
import type { NavigationGroup } from './types'

const model = defineModel<string>({ required: true })
withDefaults(
    defineProps<{
        groups: readonly NavigationGroup[]
        label?: string
        itemExpanded?: (id: string) => boolean | undefined
    }>(),
    { label: 'Workspace navigation' },
)
defineSlots<{
    'item-actions'?(props: { id: string }): unknown
    'item-children'?(props: { id: string }): unknown
}>()
const emit = defineEmits<{ prepare: [id: string]; select: [id: string] }>()

const track = useTemplateRef<HTMLElement>('track')
const indicator = useSelectionIndicator(track, '.nav-row, .nav-group', '.nav-row.is-current', model)

function select(id: string) {
    model.value = id
    emit('select', id)
}
</script>

<template>
    <nav ref="track" class="sidebar-nav" :class="{ 'has-indicator': indicator }" :aria-label="label">
        <span
            v-if="indicator"
            class="zj-selection-indicator sidebar-slider"
            :style="indicator"
            aria-hidden="true"
        ></span>
        <div v-for="(group, index) in groups" :key="group.items[0]?.id ?? index" class="nav-group">
            <div v-if="group.label" class="group-label">{{ group.label }}</div>
            <ul :aria-label="group.label">
                <li v-for="item in group.items" :key="item.id">
                    <div class="nav-row" :class="{ 'is-current': model === item.id }">
                        <button
                            type="button"
                            class="nav-item"
                            :aria-current="model === item.id ? 'page' : undefined"
                            :aria-expanded="itemExpanded?.(item.id)"
                            @pointerenter="emit('prepare', item.id)"
                            @focus="emit('prepare', item.id)"
                            @click="select(item.id)"
                        >
                            <component :is="item.icon" class="zj-icon" aria-hidden="true" />
                            <span class="label">{{ item.label }}</span>
                            <CountBadge v-if="item.count !== undefined" :count="item.count" />
                        </button>
                        <slot name="item-actions" :id="item.id" />
                    </div>
                    <slot name="item-children" :id="item.id" />
                </li>
            </ul>
        </div>
    </nav>
</template>

<style scoped>
.sidebar-nav {
    position: relative;
    isolation: isolate;
}
.nav-group + .nav-group {
    border-top: 1px solid var(--zj-border);
    box-shadow: inset var(--zj-rule);
    margin-top: 9px;
    padding-top: 14px;
}
.group-label {
    position: relative;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
    margin: 0 0 6px;
}
ul {
    margin: 0;
    padding: 0;
    list-style: none;
}
.nav-row {
    position: relative;
    display: flex;
    align-items: center;
    min-inline-size: 0;
    border-radius: var(--zj-radius, 10px);
    transition: background-color var(--zj-motion-fast, 140ms) ease-out;
}
.nav-row:not(.is-current):is(
        :hover,
        :has(.nav-item:focus-visible),
        :has([aria-expanded='true'][aria-haspopup='menu'])
    ) {
    background-color: var(--zj-panel-quiet-background, #ffffff19);
}
.nav-item {
    --zj-icon-outline: var(--zj-sidebar-icon-outline, #565656);
    --zj-icon-detail: var(--zj-sidebar-icon-detail, #171717);
    display: flex;
    align-items: center;
    gap: 10.5px;
    width: 100%;
    min-inline-size: 0;
    height: 35.5px;
    padding: 0 9.5px 0 10px;
    position: relative;
    border: 1px solid transparent;
    border-radius: var(--zj-radius, 10px);
    background: none;
    text-align: left;
    font-size: calc(var(--zj-text-control, 13px) + 0.25px);
    letter-spacing: -0.2px;
}
.nav-item .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.nav-item:focus-visible {
    z-index: 1;
}
.nav-item[aria-current] {
    --zj-badge-surface: #ffffff61;
}
.sidebar-slider,
.sidebar-nav:not(.has-indicator) .nav-row.is-current {
    border-radius: var(--zj-radius, 10px);
    border: 1px solid transparent;
    border-color: var(--zj-nav-selected-edge, #eff6f37a #e9f2ed70 #f0f7f478 #ebf3ef55);
    background:
        linear-gradient(180deg, #242a2907, #242a2910 8%, transparent 24%, transparent 90%, #eef8f118),
        var(--zj-glow, linear-gradient(105deg, #a9abaa, #c5ccca));
    box-shadow:
        inset 0 1px 1px #f4f8f536,
        inset 0 3px 3px -2px #222a2917,
        inset 1px 0 2px #242a2924,
        inset -1px -1px 1px #ecf6f036,
        0 -1px 1px #242a2909,
        0 2px 2px #edf5f11a;
}
@media (forced-colors: active) {
    .sidebar-slider {
        visibility: hidden;
    }
    .sidebar-nav .nav-row.is-current {
        outline: 1px solid Highlight;
        outline-offset: -1px;
    }
}
</style>
