<script setup lang="ts">
import { SurfacePanel } from '../../../ui'
import ResourceImage from './ResourceImage.vue'

defineProps<{ name: string; image?: string; detail?: string }>()
defineEmits<{ open: [] }>()
</script>

<template>
    <SurfacePanel class="resource-card" variant="glass">
        <button
            class="resource-card-button"
            type="button"
            :aria-label="name"
            aria-haspopup="dialog"
            @click="$emit('open')"
        >
            <ResourceImage :src="image" :name="name" />
            <span class="resource-caption">
                <span>{{ name }}</span>
                <small v-if="detail">{{ detail }}</small>
            </span>
        </button>
    </SurfacePanel>
</template>

<style scoped>
.resource-card {
    --zj-panel-padding: 0;
    --zj-panel-radius: 8px;
    display: grid;
    box-sizing: border-box;
    block-size: 100%;
}
.resource-card-button {
    display: grid;
    align-content: start;
    gap: 8px;
    padding: 6px 6px 10px;
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--zj-text-control, 13px);
    text-align: center;
    cursor: pointer;
}
.resource-card-button:hover {
    background: var(--zj-row-hover);
}
.resource-caption {
    display: grid;
    gap: 2px;
    padding-inline: 3px;
    overflow-wrap: anywhere;
}
.resource-caption small {
    color: var(--zj-muted);
}
</style>
