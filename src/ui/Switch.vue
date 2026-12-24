<script setup lang="ts">
import { useId } from 'vue'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string; description?: string; disabled?: boolean; hideLabel?: boolean }>()
const checked = defineModel<boolean>({ required: true })
const descriptionId = useId()
</script>

<template>
    <label class="switch-field" :class="{ 'is-disabled': disabled, 'is-compact': hideLabel }">
        <input
            v-bind="$attrs"
            class="zj-choice-input"
            v-model="checked"
            role="switch"
            type="checkbox"
            :disabled="disabled"
            :aria-describedby="
                [description ? descriptionId : undefined, $attrs['aria-describedby']].filter(Boolean).join(' ') ||
                undefined
            "
        />
        <span class="switch-track zj-choice-indicator" aria-hidden="true"></span>
        <span class="switch-label">{{ label }}</span>
        <span v-if="description" :id="descriptionId" class="switch-description" aria-hidden="true">{{
            description
        }}</span>
    </label>
</template>

<style scoped>
.switch-field {
    position: relative;
    display: inline-grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px 9px;
    align-items: center;
    cursor: pointer;
}
.switch-field.is-compact {
    grid-template-columns: auto;
    gap: 2px 0;
}
.switch-field.is-compact .switch-label {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
.switch-field.is-compact .switch-description {
    grid-column: 1;
}
.switch-field.is-disabled {
    opacity: 0.58;
    cursor: not-allowed;
}
.switch-track {
    display: flex;
    align-items: center;
    inline-size: 36px;
    block-size: 20px;
    padding-inline: 3px;
    border: 1px solid transparent;
    border-radius: 999px;
    background-color: var(--zj-control-off, #737575);
    box-shadow:
        inset 0 1px 3px #20222272,
        0 1px #ffffff40;
    transition: background-color var(--zj-motion-fast, 140ms) ease-out;
}
.switch-track::before {
    content: '';
    display: block;
    inline-size: 13px;
    block-size: 13px;
    border-radius: 50%;
    background: var(--zj-control-handle, linear-gradient(145deg, #e5e7e6, #b6bdb9));
    box-shadow:
        0 1px 2px #191b1a75,
        inset 0 1px #ffffff85;
    transition: transform var(--zj-motion-fast, 140ms) var(--zj-motion-ease, ease-out);
}
input:checked + .switch-track {
    background-color: var(--zj-control-on, #455953);
}
input:checked + .switch-track::before {
    transform: translateX(15px);
}
input:checked:dir(rtl) + .switch-track::before {
    transform: translateX(-15px);
}
.switch-label {
    overflow-wrap: anywhere;
}
.switch-description {
    grid-column: 2;
    color: var(--zj-muted, #626463);
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
@media (forced-colors: active) {
    .switch-track {
        border-color: ButtonText;
    }
    .switch-track::before {
        background: ButtonText;
        forced-color-adjust: none;
    }
}
</style>
