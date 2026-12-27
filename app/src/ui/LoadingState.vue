<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ label?: string; rows?: number }>(), { label: 'Loading…', rows: 3 })
const rowCount = computed(() => (Number.isFinite(props.rows) ? Math.max(1, Math.min(12, Math.trunc(props.rows))) : 3))
</script>

<template>
    <div class="loading-state" role="status">
        <div class="loading-label">{{ label }}</div>
        <div class="loading-lines" aria-hidden="true">
            <span v-for="row in rowCount" :key="row" class="loading-line" />
        </div>
    </div>
</template>

<style scoped>
.loading-state {
    display: grid;
    gap: 12px;
    width: min(100%, 420px);
}
.loading-label {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.loading-lines {
    display: grid;
    gap: 9px;
}
.loading-line {
    position: relative;
    height: 11px;
    overflow: hidden;
    border-radius: 5px;
    background: var(--zj-row-hover, #24242418);
    box-shadow: inset 0 1px 1px #24242418;
}
.loading-line:nth-child(3n + 2) {
    width: 76%;
}
.loading-line:nth-child(3n + 3) {
    width: 57%;
}
.loading-line::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, transparent, #edf6f05c 50%, transparent);
    animation: loading-sweep 1450ms ease-in-out infinite;
}
@keyframes loading-sweep {
    0% {
        transform: translateX(-100%);
    }
    70%,
    100% {
        transform: translateX(100%);
    }
}
@media (prefers-reduced-motion: reduce) {
    .loading-line::after {
        animation: none;
        opacity: 0;
    }
}
</style>
