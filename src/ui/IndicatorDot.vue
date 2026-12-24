<script setup lang="ts">
withDefaults(defineProps<{ tone?: 'accent' | 'warning' | 'danger' }>(), { tone: 'accent' })
</script>

<template>
    <span class="indicator-dot" :class="`is-${tone}`" aria-hidden="true"></span>
</template>

<style scoped>
.indicator-dot {
    display: inline-block;
    flex: none;
    inline-size: 8px;
    block-size: 8px;
    border: 1px solid var(--zj-indicator-edge, #f1f5f2);
    border-radius: 50%;
    background: var(--_indicator-color, var(--zj-indicator-accent, #446b53));
}
.is-warning {
    --_indicator-color: var(--zj-indicator-warning, #94601f);
}
.is-danger {
    --_indicator-color: var(--zj-indicator-danger, #9a414b);
}
@media (forced-colors: active) {
    .indicator-dot {
        forced-color-adjust: none;
        border-color: Canvas;
        background: CanvasText;
    }
}
</style>
