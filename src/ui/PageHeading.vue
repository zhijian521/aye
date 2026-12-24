<script setup lang="ts">
withDefaults(
    defineProps<{
        title: string
        description?: string
        as?: 'h1' | 'h2' | 'h3'
    }>(),
    { as: 'h1' },
)
</script>

<template>
    <header class="page-heading">
        <div class="heading-copy">
            <component :is="as" class="heading-title">{{ title }}</component>
            <div v-if="$slots.description" class="heading-description heading-description-slot">
                <slot name="description" />
            </div>
            <p v-else-if="description" class="heading-description">{{ description }}</p>
        </div>
        <div v-if="$slots.actions" class="heading-actions"><slot name="actions" /></div>
    </header>
</template>

<style scoped>
.page-heading {
    display: flex;
    flex-shrink: 0;
    min-block-size: var(--zj-control-height, 34px);
    flex-wrap: wrap;
    align-items: center;
    gap: var(--zj-space-sm, 8px) var(--zj-space-lg, 16px);
}
.heading-copy {
    flex: 1 1 15rem;
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
.heading-title {
    display: inline-block;
    max-inline-size: 100%;
    margin: 0;
    font-size: var(--zj-heading-size, var(--zj-text-heading, 18px));
    font-weight: 400;
    line-height: 1.25;
}
.heading-description {
    display: inline;
    margin: 0;
    margin-inline-start: var(--zj-heading-gap, var(--zj-space-sm, 8px));
    color: var(--zj-heading-muted, color-mix(in srgb, currentColor 82%, transparent));
    font-size: var(--zj-heading-description-size, var(--zj-text-caption, 12px));
    line-height: 1.5;
}
.heading-description-slot {
    display: inline-block;
    max-inline-size: calc(100% - var(--zj-heading-gap, var(--zj-space-sm, 8px)));
    vertical-align: baseline;
}
.heading-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--zj-space-sm, 8px);
    min-inline-size: 0;
    margin-inline-start: auto;
}
</style>
