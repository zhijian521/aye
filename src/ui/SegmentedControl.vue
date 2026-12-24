<script setup lang="ts">
import { useId, useTemplateRef } from 'vue'

import { useSelectionIndicator } from './selection-indicator'
import type { SegmentOption } from './types'

withDefaults(
    defineProps<{
        label: string
        options: readonly SegmentOption[]
        presentation?: 'text' | 'icon'
        variant?: 'light' | 'dark'
        name?: string
        disabled?: boolean
    }>(),
    { presentation: 'text', variant: 'light' },
)

const model = defineModel<string>({ required: true })
const id = useId()
const track = useTemplateRef<HTMLElement>('track')
const indicator = useSelectionIndicator(track, '.segment-option', '.segment-option.is-selected')
</script>

<template>
    <div
        ref="track"
        class="segmented-control"
        :class="[`is-${variant}`, { 'has-indicator': indicator }]"
        role="radiogroup"
        :aria-label="label"
    >
        <span
            v-if="indicator"
            class="zj-selection-indicator segment-slider"
            :style="indicator"
            aria-hidden="true"
        ></span>
        <label
            v-for="option in options"
            :key="option.value"
            class="segment-option"
            :class="{ 'is-selected': model === option.value }"
        >
            <input
                v-model="model"
                class="zj-choice-input"
                type="radio"
                :name="name ?? id"
                :value="option.value"
                :aria-label="option.label"
                :disabled="disabled || option.disabled"
            />
            <span
                class="segment-face zj-choice-indicator"
                :class="{ 'is-icon': presentation === 'icon' && option.icon }"
            >
                <component :is="option.icon" v-if="option.icon" class="zj-icon" aria-hidden="true" />
                <span v-if="presentation === 'text' || !option.icon">{{ option.label }}</span>
            </span>
        </label>
    </div>
</template>

<style scoped>
.segmented-control {
    --_segment-surface: var(--zj-button-secondary-surface, #d9ddda6b);
    --_segment-ink: var(--zj-ink, #101011);
    --_segment-light: var(--zj-button-secondary-light, linear-gradient(180deg, #ffffff25, transparent 80%));
    --_segment-shadow: var(
        --zj-button-secondary-shadow,
        inset 0 1px 1px #ffffff60,
        0 1px 2px #272a292e,
        0 3px 5px -4px #272a2959
    );
    position: relative;
    isolation: isolate;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 3px;
    max-inline-size: 100%;
    padding: 3px;
    border-radius: var(--zj-radius, 10px);
    background: var(--zj-control-track, #222b2610);
    box-shadow: var(--zj-inset-shadow);
}
.segmented-control.is-dark {
    --_segment-surface: var(--zj-button-primary-surface, #424746);
    --_segment-ink: var(--zj-button-primary-ink, #f1f4f2);
    --_segment-light: var(--zj-button-primary-light, linear-gradient(180deg, #ffffff17, transparent 65%));
    --_segment-shadow: var(--zj-button-primary-shadow, 0 1px 3px #26362d26);
}
.segment-option {
    position: relative;
    min-inline-size: 0;
    max-inline-size: 100%;
}
.segment-face {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-block-size: var(--zj-control-height-sm, 28px);
    padding: 4px 10px;
    border-radius: var(--zj-control-radius-inner, 7px);
    color: var(--zj-ui-muted, #47554d);
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
    cursor: pointer;
    transition: color var(--zj-motion-fast, 140ms) ease-out;
}
.segment-face.is-icon {
    min-inline-size: var(--zj-control-height-sm, 28px);
    padding-inline: 5px;
}
.segment-option:hover input:not(:disabled, :checked) + .segment-face {
    color: var(--zj-ink, #101011);
}
.segment-option input:checked + .segment-face {
    color: var(--zj-control-selected-ink, var(--_segment-ink));
}
.segment-slider,
.segmented-control:not(.has-indicator) input:checked + .segment-face {
    border-radius: var(--zj-control-radius-inner, 7px);
    background-color: var(--zj-control-selected, var(--_segment-surface));
    background-image: var(--zj-control-selected-light, var(--_segment-light));
    box-shadow: var(--zj-control-selected-shadow, var(--_segment-shadow));
}
.segment-option input:disabled + .segment-face {
    opacity: 0.55;
    cursor: not-allowed;
}
@media (prefers-reduced-motion: reduce) {
    .segment-face {
        transition: none;
    }
}
@media (forced-colors: active) {
    .segment-slider {
        visibility: hidden;
    }
    .segmented-control {
        border: 1px solid ButtonText;
    }
    .segment-option input:checked + .segment-face {
        outline: 1px solid Highlight;
        outline-offset: -2px;
    }
    .segment-option input:focus-visible + .segment-face {
        outline: 2px solid Highlight;
        outline-offset: 1px;
    }
}
</style>
