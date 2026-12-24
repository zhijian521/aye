<script setup lang="ts">
defineProps<{ percent: number | null }>()
</script>

<template>
    <span class="track" aria-hidden="true">
        <span class="fill" :style="{ width: (percent ?? 0) + '%' }" />
    </span>
</template>

<style scoped>
.track {
    display: block;
    height: 10px;
    overflow: hidden;
    border-radius: 99px;
    background: var(--zj-control-track);
    box-shadow: var(--zj-inset-shadow);
}
.fill {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--zj-button-primary-light), var(--zj-focus);
    box-shadow: var(--zj-compact-shadow);
}
@media (forced-colors: active) {
    .track {
        border: 1px solid CanvasText;
    }
    .fill {
        background: Highlight;
        forced-color-adjust: none;
    }
}
</style>
