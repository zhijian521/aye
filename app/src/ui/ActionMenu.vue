<script setup lang="ts">
import HoverFlyout from './HoverFlyout.vue'
import type { ActionMenuItem } from './types'

const props = defineProps<{ label: string; items: readonly ActionMenuItem[]; disabled?: boolean }>()
const emit = defineEmits<{ select: [id: string] }>()

function selectItem(closeAndFocus: () => void, id: string) {
    closeAndFocus()
    emit('select', id)
}
</script>

<template>
    <HoverFlyout :enabled="!props.disabled && items.length > 0" variant="compact">
        <template #default="{ triggerAttrs, openMenu }"
            ><slot :trigger-attrs="triggerAttrs" :open-menu="openMenu"
        /></template>
        <template #content="{ closeAndFocus }">
            <div class="action-menu" role="group" :aria-label="label">
                <button
                    v-for="item in items"
                    :key="item.id"
                    type="button"
                    :disabled="item.disabled"
                    @click="selectItem(closeAndFocus, item.id)"
                >
                    <component v-if="item.icon" :is="item.icon" class="zj-icon" aria-hidden="true" />
                    <span>{{ item.label }}</span>
                </button>
            </div>
        </template>
    </HoverFlyout>
</template>

<style scoped>
.action-menu {
    display: grid;
    gap: 2px;
}
.action-menu button {
    display: flex;
    align-items: center;
    gap: 6px;
    min-inline-size: 0;
    min-block-size: 28px;
    padding: 3px 8px;
    border: 0;
    border-radius: 5px;
    color: inherit;
    background: transparent;
    font: inherit;
    font-size: var(--zj-text-caption, 12px);
    font-weight: 400;
    text-align: start;
    cursor: pointer;
}
.action-menu button:disabled {
    opacity: 0.55;
}
.action-menu button:enabled:hover {
    background: var(--zj-menu-hover, #ffffff33);
}
.action-menu button:focus-visible {
    outline-offset: -2px;
}
.action-menu button .zj-icon {
    inline-size: 14px;
    block-size: 14px;
}
.action-menu button span {
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
</style>
