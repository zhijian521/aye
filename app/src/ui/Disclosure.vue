<script setup lang="ts">
import { ChevronRightIcon } from './icons'

defineProps<{ summary: string }>()
const open = defineModel<boolean>('open', { default: false })
</script>

<template>
    <details class="zj-disclosure" :open="open" @toggle="open = ($event.currentTarget as HTMLDetailsElement).open">
        <summary><ChevronRightIcon class="disclosure-chevron" aria-hidden="true" />{{ summary }}</summary>
        <div class="disclosure-body"><slot /></div>
    </details>
</template>

<style scoped>
.zj-disclosure {
    min-inline-size: 0;
}
summary {
    display: flex;
    align-items: center;
    gap: 5px;
    list-style: none;
    width: fit-content;
    max-width: 100%;
    padding-block: 4px;
    cursor: pointer;
    overflow-wrap: anywhere;
    border-radius: 3px;
}
summary::-webkit-details-marker {
    display: none;
}
.disclosure-chevron {
    flex: none;
    inline-size: 14px;
    block-size: 14px;
    color: var(--zj-ui-muted, #505755);
    --zj-icon-stroke-width: 2;
}
.zj-disclosure[open] .disclosure-chevron {
    rotate: 90deg;
}
@media (prefers-reduced-motion: no-preference) {
    .disclosure-chevron {
        transition: rotate var(--zj-motion-fast, 140ms) ease-out;
    }
    @supports (interpolate-size: allow-keywords) and selector(::details-content) {
        .zj-disclosure::details-content {
            interpolate-size: allow-keywords;
            block-size: 0;
            overflow: clip;
            opacity: 0;
            transition:
                block-size var(--zj-motion-enter, 180ms) ease-out,
                opacity var(--zj-motion-fast, 140ms),
                content-visibility var(--zj-motion-enter, 180ms) allow-discrete;
        }
        .zj-disclosure[open]::details-content {
            block-size: auto;
            opacity: 1;
        }
    }
}
summary:focus-visible {
    outline: 2px solid var(--zj-focus, #263e35);
    outline-offset: 2px;
}
.disclosure-body {
    padding-block-start: 5px;
    min-inline-size: 0;
}
</style>
