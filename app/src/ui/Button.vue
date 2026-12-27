<script setup lang="ts">
withDefaults(
    defineProps<{
        variant?: 'primary' | 'secondary' | 'ghost' | 'outline'
        size?: 'sm' | 'md'
        type?: 'button' | 'submit' | 'reset'
        outlineStyle?: 'solid' | 'dashed'
        disabled?: boolean
        loading?: boolean
    }>(),
    { variant: 'secondary', size: 'md', outlineStyle: 'solid', type: 'button' },
)
const emit = defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
    <button
        class="zj-button"
        :class="[`is-${variant}`, `is-${size}`, { 'is-dashed': variant === 'outline' && outlineStyle === 'dashed' }]"
        :type="type"
        :disabled="disabled"
        :aria-busy="loading || undefined"
        :aria-disabled="loading || undefined"
        @click="loading || disabled ? $event.preventDefault() : emit('click', $event)"
    >
        <span v-if="loading" class="button-spinner" aria-hidden="true"></span>
        <slot v-else name="icon" />
        <slot />
    </button>
</template>

<style scoped>
.zj-button {
    --_label-offset: var(--zj-button-label-offset, 1px);
    --_padding-block: 5px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    max-inline-size: 100%;
    min-block-size: var(--zj-control-height, 34px);
    padding-inline: 12px;
    padding-block: calc(var(--_padding-block) + var(--_label-offset)) calc(var(--_padding-block) - var(--_label-offset));
    border: 0;
    border-radius: var(--zj-radius, 10px);
    color: var(--zj-ink, #101011);
    background-color: var(--_button-face, transparent);
    background-image: var(--_button-light, none);
    box-shadow: var(--_button-shadow, none);
    font-size: var(--zj-text-control, 13px);
    line-height: 1.35;
    overflow-wrap: anywhere;
    transition:
        background-color var(--zj-motion-fast, 140ms) ease-out,
        box-shadow var(--zj-motion-fast, 140ms) ease-out,
        translate var(--zj-motion-fast, 140ms) ease-out;
}
.is-sm {
    min-block-size: var(--zj-control-height-sm, 28px);
    padding-inline: 9px;
    font-size: var(--zj-text-caption, 12px);
}
.is-primary {
    --zj-icon-accent: var(--zj-icon-on-primary);
    --_button-face: var(--zj-button-primary-surface, #424746);
    --_button-hover: var(--zj-button-primary-hover, #505654);
    --_button-press: var(--zj-button-primary-pressed, #393e3c);
    --_button-light: var(--zj-button-primary-light, linear-gradient(180deg, #ffffff17, transparent 65%));
    --_button-shadow: var(
        --zj-button-primary-shadow,
        inset 0 1px 1px #f2fbf236,
        0 1px 2px #20232146,
        0 3px 5px -3px #20232169
    );
    --_button-pressed-shadow: inset 0 2px 4px #171a1970;
    color: var(--zj-button-primary-ink, #f1f4f2);
}
.is-secondary {
    --_button-face: var(--zj-button-secondary-surface, #d9ddda6b);
    --_button-hover: var(--zj-button-secondary-hover, #e8eeea91);
    --_button-press: var(--zj-button-secondary-pressed, #b4bdb8);
    --_button-light: var(--zj-button-secondary-light, linear-gradient(180deg, #ffffff25, transparent 80%));
    --_button-shadow: var(
        --zj-button-secondary-shadow,
        inset 0 1px 1px #ffffff60,
        0 1px 2px #272a292e,
        0 3px 5px -4px #272a2959
    );
}
.is-outline {
    --_button-hover: var(--zj-menu-hover, #edf3ef70);
    --_button-press: #24262510;
    --_padding-block: 4px;
    border: 1px solid var(--zj-outline-edge, #36463b55);
}
.is-outline.is-dashed {
    border-style: dashed;
}
.is-ghost {
    --_button-hover: var(--zj-menu-hover, #f0f5f23d);
    --_button-press: #272a2910;
}
.zj-button:hover:not(:disabled, [aria-disabled]) {
    background-color: var(--_button-hover);
}
.zj-button:active:not(:disabled, [aria-disabled]) {
    translate: 0 1px;
    background-color: var(--_button-press);
    box-shadow: var(--_button-pressed-shadow, inset 0 1px 3px #24282630);
}
.zj-button:disabled {
    opacity: 0.55;
    box-shadow: none;
    cursor: not-allowed;
}
.zj-button[aria-busy='true'] {
    cursor: progress;
}
/* 字形往下做光学校正，图标和加载环仍在几何中心。 */
.zj-button > :slotted(svg),
.button-spinner {
    position: relative;
    inset-block-start: calc(-1 * var(--_label-offset));
}
.button-spinner {
    flex: none;
    inline-size: 13px;
    block-size: 13px;
    border: 1.5px solid currentColor;
    border-inline-end-color: transparent;
    border-radius: 50%;
    animation: button-spin 0.75s linear infinite;
}
@keyframes button-spin {
    to {
        rotate: 1turn;
    }
}
@media (prefers-reduced-motion: reduce) {
    .zj-button {
        transition: none;
    }
    .zj-button:active:not(:disabled, [aria-disabled]) {
        translate: none;
    }
    .button-spinner {
        animation: none;
    }
}
@media (forced-colors: active) {
    .zj-button {
        border: 1px solid ButtonText;
    }
}
</style>
