<script setup lang="ts">
import { CheckIcon } from './icons'

defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{ label: string; size?: 'sm' | 'md'; disabled?: boolean }>(), { size: 'md' })
const checked = defineModel<boolean>({ required: true })
</script>

<template>
    <label class="checkbox-field" :class="{ 'is-sm': size === 'sm', 'is-disabled': disabled }">
        <input v-bind="$attrs" class="zj-choice-input" v-model="checked" type="checkbox" :disabled="disabled" />
        <span class="check-box zj-choice-indicator" aria-hidden="true">
            <CheckIcon />
        </span>
        <span>{{ label }}</span>
    </label>
</template>

<style scoped>
.checkbox-field {
    position: relative;
    display: inline-grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 8px;
    align-items: center;
    cursor: pointer;
    overflow-wrap: anywhere;
}
.checkbox-field.is-sm {
    min-block-size: 18px;
    font-size: var(--zj-text-caption, 12px);
}
.checkbox-field.is-disabled {
    opacity: 0.58;
    cursor: not-allowed;
}
.check-box {
    display: grid;
    place-items: center;
    inline-size: 17px;
    block-size: 17px;
    border: 1px solid transparent;
    border-radius: 4px;
    background-color: var(--zj-control-track, #24262518);
    box-shadow:
        inset 0 1px 2px #24262557,
        0 1px #ffffff51;
    color: var(--zj-button-primary-ink, #f0f4f2);
    transition: background-color var(--zj-motion-fast, 140ms) ease-out;
}
.check-box svg {
    visibility: hidden;
    inline-size: 14px;
    block-size: 14px;
    --zj-icon-detail: currentColor;
    --zj-icon-stroke-width: 2.45;
}
.is-sm .check-box {
    inline-size: 1em;
    block-size: 1em;
    border-radius: 2px;
}
.is-sm .check-box svg {
    inline-size: 10px;
    block-size: 10px;
}
input:checked + .check-box {
    background-color: var(--zj-control-on, #455953);
}
input:checked + .check-box svg {
    visibility: visible;
}
@media (forced-colors: active) {
    .check-box {
        border-color: ButtonText;
        color: ButtonText;
    }
}
</style>
