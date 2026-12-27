<script setup lang="ts">
import HoverFlyout from './HoverFlyout.vue'
import { CloseIcon } from './icons'
import SidebarNav from './SidebarNav.vue'
import type { RailFlyoutMenu } from './types'

const props = defineProps<{ menu?: RailFlyoutMenu }>()
const emit = defineEmits<{ select: [id: string] }>()
const customContent = (context: { open: boolean; close: () => void }) => props.menu?.renderContent?.(context)

function selectAfterClose(close: () => void, id: string) {
    close()
    emit('select', id)
}
</script>

<template>
    <HoverFlyout :enabled="Boolean(menu)" :pin-on-click="menu?.pinOnClick" variant="navigation">
        <template #default="trigger"><slot v-bind="trigger" /></template>
        <template #heading="{ closeAndFocus }">
            <div v-if="menu" class="rail-flyout-heading">
                <span v-if="menu.icon" class="flyout-symbol"
                    ><component :is="menu.icon" class="zj-icon" aria-hidden="true"
                /></span>
                <h2 class="rail-flyout-title">{{ menu.title }}</h2>
                <button
                    v-if="menu.closeLabel"
                    class="flyout-dismiss"
                    type="button"
                    :aria-label="menu.closeLabel"
                    @click="closeAndFocus"
                >
                    <CloseIcon class="zj-icon" aria-hidden="true" />
                </button>
            </div>
        </template>
        <template #content="{ open, close }">
            <component v-if="menu?.renderContent" :is="customContent" :open="open" :close="close" />
            <SidebarNav
                v-else-if="menu"
                :groups="menu.groups"
                :label="menu.title"
                :model-value="menu.selected ?? ''"
                @select="selectAfterClose(close, $event)"
            />
        </template>
    </HoverFlyout>
</template>

<style scoped>
.rail-flyout-heading {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    margin: 0 4px 5px;
    padding: 0 4px 8px;
    border-block-end: 1px solid var(--zj-border);
}
.flyout-symbol,
.flyout-dismiss {
    display: grid;
    place-items: center;
    flex: none;
    inline-size: 28px;
    block-size: 28px;
    padding: 0;
    border: 0;
    border-radius: 8px;
    color: var(--zj-ink);
    background: transparent;
}
.flyout-symbol,
.flyout-dismiss:hover {
    background: var(--zj-control-track);
}
.rail-flyout-title {
    flex: 1;
    margin: 0;
    font-size: var(--zj-text-subtitle, 16px);
    font-weight: 400;
    overflow-wrap: anywhere;
}
</style>
