<script setup lang="ts">
import { useId } from 'vue'
import { SurfacePanel } from '../../../ui'

withDefaults(defineProps<{ title: string; hint?: string; variant?: 'raised' | 'glass' | 'quiet' }>(), {
    variant: 'quiet',
})
const heading = useId()
</script>

<template>
    <SurfacePanel as="section" :variant="variant" class="tool-section" :aria-labelledby="heading">
        <header class="tool-section-heading">
            <h2 :id="heading">{{ title }}</h2>
            <span v-if="hint">{{ hint }}</span>
            <div v-if="$slots.actions" class="tool-section-actions"><slot name="actions" /></div>
        </header>
        <slot />
    </SurfacePanel>
</template>

<style scoped>
.tool-section {
    display: grid;
    align-content: start;
    gap: var(--mh-tool-section-gap, 8px);
    --zj-panel-padding: var(--mh-tool-section-padding, 12px);
    --zj-panel-radius: var(--mh-tool-radius, var(--zj-radius));
}
.tool-section.is-raised {
    gap: var(--zj-space-md);
    --zj-panel-padding: var(--zj-space-lg);
}
.tool-section-heading {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: baseline;
}
.tool-section-heading h2 {
    margin: 0;
    font-size: var(--mh-tool-section-title, 16px);
    font-weight: 400;
}
.tool-section.is-raised .tool-section-heading h2 {
    font-size: var(--zj-text-section);
    line-height: 1.35;
}
.tool-section-actions {
    margin-inline-start: auto;
}
.tool-section-heading span {
    color: var(--mh-tool-muted, var(--zj-muted));
    font-size: var(--zj-text-caption, 12px);
}
</style>
