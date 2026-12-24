<script setup lang="ts">
import StatusBadge from './StatusBadge.vue'
import type { Component } from 'vue'

import type { StatusTone } from './types'

withDefaults(
    defineProps<{
        title: string
        description?: string
        icon?: Component
        status: string
        tone?: StatusTone
        as?: 'li' | 'div'
    }>(),
    { as: 'div', tone: 'neutral' },
)
</script>

<template>
    <component :is="as" class="status-row">
        <div class="status-row-content">
            <component :is="icon" v-if="icon" class="zj-icon" aria-hidden="true" />
            <div class="status-row-copy">
                <span>{{ title }}</span>
                <small v-if="description">{{ description }}</small>
            </div>
            <div v-if="$slots.activity" class="status-row-activity"><slot name="activity" /></div>
            <StatusBadge class="status-row-badge" :tone="tone" dot>{{ status }}</StatusBadge>
        </div>
    </component>
</template>

<style scoped>
.status-row {
    min-inline-size: 0;
    container-type: inline-size;
}
.status-row-content {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) minmax(0, var(--zj-status-row-badge-width, max-content));
    align-items: center;
    gap: 4px 8px;
    padding: 9px 0;
    border-block-start: 1px solid var(--zj-border, #34423929);
}
.status-row-content > .zj-icon {
    grid-column: 1;
    grid-row: 1;
}
.status-row-copy {
    grid-column: 2;
    display: grid;
    gap: 2px;
    min-inline-size: 0;
    font-size: var(--zj-text-control, 13px);
    overflow-wrap: anywhere;
}
.status-row-copy small {
    color: var(--zj-ui-muted, #47554d);
    font-size: var(--zj-text-fine, 11px);
}
.status-row-activity {
    grid-column: 2;
    display: flex;
    min-inline-size: 0;
}
.status-row-badge {
    grid-column: 3;
    grid-row: 1;
    justify-self: end;
    max-inline-size: min(8rem, 100%);
}
.status-row-content:not(:has(> .zj-icon)) {
    column-gap: 0;
}
.status-row-content:not(:has(> .zj-icon)) .status-row-badge {
    margin-inline-start: 8px;
}
@container (min-width: 310px) {
    .status-row-content {
        grid-template-columns: auto minmax(0, 1fr) minmax(0, auto) minmax(
                0,
                var(--zj-status-row-badge-width, max-content)
            );
    }
    .status-row-activity {
        grid-column: 3;
        grid-row: 1;
        margin-inline-end: 2px;
    }
    .status-row-badge {
        grid-column: 4;
    }
    .status-row-content:not(:has(> .zj-icon)) .status-row-activity {
        margin-inline-start: 8px;
    }
}
</style>
