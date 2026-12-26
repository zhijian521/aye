<script setup lang="ts">
import type { Component } from 'vue'
import { SurfacePanel } from '../../../ui'

defineProps<{ as?: 'article' | 'div'; label: string; tooltip?: string; icon: Component }>()
</script>

<template>
    <SurfacePanel :as="as" class="plan-panel">
        <header>
            <component :is="icon" class="zj-icon" aria-hidden="true" />
            <h3 :title="tooltip">{{ label }}</h3>
            <slot name="actions" />
        </header>
        <slot />
    </SurfacePanel>
</template>

<style scoped>
.plan-panel {
    --zj-panel-padding: 7px 20px 16px;
    display: flex;
    flex-direction: column;
    min-block-size: 0;
}
header {
    display: flex;
    flex: none;
    align-items: center;
    gap: 7px;
    min-block-size: calc(var(--zj-control-height-sm, 28px) + 7px);
    padding-block-end: 6px;
    border-bottom: 1px solid var(--zj-border);
    color: var(--zj-ink);
}
header > .zj-icon {
    --zj-icon-size: 15px;
}
h3 {
    margin: 0 auto 0 0;
    font-size: var(--zj-text-body);
    font-weight: 400;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
@media (max-height: 760px) {
    .plan-panel {
        --zj-panel-padding: 5px 17px 12px;
    }
}
</style>
