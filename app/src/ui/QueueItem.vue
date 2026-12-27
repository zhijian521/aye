<script setup lang="ts">
import { ChevronDownIcon } from './icons'
import { useId } from 'vue'
import SurfacePanel from './SurfacePanel.vue'

withDefaults(
    defineProps<{
        title: string
        summary?: string
        reference?: string
        time?: string
        variant?: 'raised' | 'glass' | 'quiet'
        as?: 'li' | 'div'
    }>(),
    { as: 'div', variant: 'quiet' },
)
const expanded = defineModel<boolean>({ default: false })
const panelId = useId()
</script>

<template>
    <SurfacePanel :as="as" :variant="variant" class="queue-item">
        <button
            type="button"
            class="queue-trigger"
            :aria-expanded="expanded"
            :aria-controls="panelId"
            @click="expanded = !expanded"
        >
            <span v-if="reference || time" class="queue-meta"
                ><span>{{ reference }}</span
                ><span>{{ time }}</span></span
            >
            <span class="queue-title">{{ title }}<ChevronDownIcon class="zj-icon" aria-hidden="true" /></span>
            <span v-if="summary" class="queue-summary">{{ summary }}</span>
        </button>
        <Transition name="zj-reveal">
            <div
                v-show="expanded"
                :id="panelId"
                class="zj-reveal"
                :inert="!expanded"
                :aria-hidden="expanded ? undefined : true"
            >
                <div class="zj-reveal-inner">
                    <div class="queue-content">
                        <slot />
                        <div v-if="$slots.actions" class="queue-actions"><slot name="actions" /></div>
                    </div>
                </div>
            </div>
        </Transition>
    </SurfacePanel>
</template>

<style scoped>
.queue-item {
    --zj-panel-padding: 0;
    min-inline-size: 0;
}
.queue-trigger {
    display: grid;
    gap: 4px;
    inline-size: 100%;
    min-block-size: var(--zj-control-height, 34px);
    padding: 8px 10px;
    border: 0;
    border-radius: inherit;
    color: inherit;
    background: transparent;
    text-align: start;
    overflow-wrap: anywhere;
}
.queue-trigger:hover {
    background: var(--zj-control-track, #3038350c);
}
.queue-trigger:focus-visible {
    outline-offset: -2px;
}
.queue-meta {
    display: flex;
    justify-content: space-between;
    gap: 4px 8px;
    color: var(--zj-ui-muted, #47554d);
    font-size: var(--zj-text-fine, 11px);
    font-variant-numeric: tabular-nums;
}
.queue-summary {
    color: var(--zj-ui-muted, #505759);
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.45;
}
.queue-title {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: var(--zj-text-control, 13px);
}
.queue-meta span:first-child:not(:empty) {
    padding: 1px 5px;
    border: 1px solid var(--zj-border, #24262522);
    border-radius: 4px;
}
.queue-title .zj-icon {
    inline-size: 13px;
    block-size: 13px;
    transition: rotate var(--zj-motion-fast, 140ms) ease-out;
}
.queue-trigger[aria-expanded='true'] .zj-icon {
    rotate: 180deg;
}
.queue-content {
    display: grid;
    gap: 8px;
    padding: 0 10px 10px;
    color: var(--zj-ui-muted, #47554d);
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
.queue-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
}
</style>
