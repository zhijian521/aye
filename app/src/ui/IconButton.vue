<script setup lang="ts">
import Button from './Button.vue'
import type { Component } from 'vue'

withDefaults(
    defineProps<{
        label: string
        icon: Component
        variant?: 'primary' | 'secondary' | 'ghost' | 'outline'
        size?: 'sm' | 'md'
        disabled?: boolean
        loading?: boolean
    }>(),
    { variant: 'ghost', size: 'md' },
)
const emit = defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
    <Button
        class="icon-button"
        :class="`icon-button-${size}`"
        :variant="variant"
        :size="size"
        :aria-label="label"
        :disabled="disabled"
        :loading="loading"
        @click="emit('click', $event)"
    >
        <template #icon><component :is="icon" class="zj-icon" aria-hidden="true" /></template>
        <span v-if="$slots.indicator" class="icon-indicator" aria-hidden="true"><slot name="indicator" /></span>
    </Button>
</template>

<style scoped>
.zj-button.icon-button {
    --zj-button-label-offset: 0px;
    position: relative;
    flex: none;
    inline-size: var(--zj-control-height, 34px);
    padding-inline: 0;
}
.zj-button.icon-button-sm {
    inline-size: var(--zj-control-height-sm, 28px);
}
.icon-indicator {
    position: absolute;
    display: grid;
    inset-block-start: 3px;
    inset-inline-end: 3px;
    pointer-events: none;
}
.icon-button[aria-busy='true'] .icon-indicator {
    display: none;
}
</style>
