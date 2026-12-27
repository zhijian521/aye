<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from 'vue'
import { useSelectionIndicator } from './selection-indicator'
import type { TabItem } from './types'

const model = defineModel<string>({ required: true })
const props = withDefaults(
    defineProps<{
        items: readonly TabItem[]
        label?: string
        focusPanel?: boolean
        variant?: 'default' | 'compact'
    }>(),
    { label: 'Sections', focusPanel: true, variant: 'default' },
)
const prefix = useId()
const track = useTemplateRef<HTMLElement>('track')
const indicator = useSelectionIndicator(track, '[role="tab"]', '[aria-selected="true"]')
const selected = computed(() => props.items.find((item) => item.id === model.value) ?? props.items[0])

watch(
    [track, selected, () => props.variant],
    ([list, , variant]) => {
        if (!list || variant !== 'compact') return
        const tab = list.querySelector<HTMLElement>('[aria-selected="true"]')
        if (!tab) return
        const { left, right } = list.getBoundingClientRect()
        const bounds = tab.getBoundingClientRect()
        if (bounds.left < left) list.scrollLeft += bounds.left - left
        else if (bounds.right > right) list.scrollLeft += bounds.right - right
    },
    { flush: 'post' },
)

function selectByKey(event: KeyboardEvent, index: number) {
    const total = props.items.length
    const indexes: Record<string, number> = {
        ArrowRight: (index + 1) % total,
        ArrowLeft: (index + total - 1) % total,
        Home: 0,
        End: total - 1,
    }
    const next = props.items[indexes[event.key]]
    if (!next) return
    event.preventDefault()
    model.value = next.id
    const list = (event.currentTarget as HTMLButtonElement).parentElement
    list?.querySelectorAll('button')[indexes[event.key]]?.focus()
}
</script>

<template>
    <div class="tabs" :class="{ 'is-compact': variant === 'compact' }">
        <div ref="track" class="tab-list" :class="{ 'has-indicator': indicator }" role="tablist" :aria-label="label">
            <span
                v-if="indicator"
                class="zj-selection-indicator tab-slider"
                :style="indicator"
                aria-hidden="true"
            ></span>
            <button
                v-for="(item, index) in items"
                :id="`${prefix}-${item.id}`"
                :key="item.id"
                type="button"
                role="tab"
                :aria-selected="selected?.id === item.id"
                :aria-controls="`${prefix}-panel`"
                :tabindex="selected?.id === item.id ? 0 : -1"
                @click="model = item.id"
                @keydown="selectByKey($event, index)"
            >
                {{ item.label }}
            </button>
        </div>
        <div
            v-if="selected"
            :id="`${prefix}-panel`"
            role="tabpanel"
            :aria-labelledby="`${prefix}-${selected.id}`"
            :tabindex="focusPanel ? 0 : undefined"
        >
            <slot :active="selected" />
        </div>
    </div>
</template>

<style scoped>
.tab-list {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    gap: 5px 8px;
    border-bottom: 1px solid var(--zj-border);
    box-shadow: var(--zj-rule);
    inline-size: var(--zj-tabs-track-width, auto);
    margin-inline: var(--zj-tabs-track-inset, 0);
}
.tab-list button {
    position: relative;
    padding: 3px 1.125em 9px;
    line-height: 1.2;
    border: 0;
    background: transparent;
    color: var(--zj-muted);
    white-space: nowrap;
    font-size: calc(var(--zj-text-control, 13px) + 0.5px);
    transition: color var(--zj-motion-fast, 140ms) ease-out;
}
.tab-list button:hover,
.tab-list button[aria-selected='true'] {
    color: var(--zj-ink);
}
.tab-slider::after,
.tab-list:not(.has-indicator) button[aria-selected='true']::after {
    content: '';
    position: absolute;
    inset: auto 0 -2px;
    height: 4px;
    border-radius: 4px;
    background: var(--zj-tab-marker, linear-gradient(#d7d7d7, #a5a5a5));
    box-shadow: 0 1px 2px #24242440;
}
.is-compact .tab-list {
    isolation: isolate;
    min-inline-size: 0;
    flex-wrap: nowrap;
    overflow-x: auto;
    overscroll-behavior-inline: contain;
    padding: 3px;
    gap: 2px;
    border: 0;
    border-radius: var(--zj-radius);
    background: var(--zj-control-track);
    box-shadow: var(--zj-inset-shadow);
}
.is-compact .tab-list button {
    isolation: isolate;
    z-index: 1;
    flex: 1 0 auto;
    padding: 5px 6px;
    border-radius: var(--zj-control-radius-inner);
    font-size: var(--zj-text-caption, 12px);
}
.is-compact .tab-list button:focus-visible {
    outline-offset: -2px;
}
.is-compact .tab-list:not(.has-indicator) button[aria-selected='true']::after {
    z-index: -1;
}
.is-compact .tab-slider::after,
.is-compact .tab-list:not(.has-indicator) button[aria-selected='true']::after {
    inset: 0;
    height: auto;
    border-radius: var(--zj-control-radius-inner);
    background: var(--zj-control-selected, var(--zj-button-secondary-surface));
    box-shadow: var(--zj-control-selected-shadow, var(--zj-button-secondary-shadow));
}
@media (forced-colors: active) {
    .tab-slider::after,
    .tab-list:not(.has-indicator) button[aria-selected='true']::after {
        border-bottom: 2px solid Highlight;
    }
}
@media (max-width: 480px) {
    .tab-list {
        column-gap: 4px;
    }
    .tab-list button {
        font-size: var(--zj-text-caption, 12px);
    }
}
</style>
