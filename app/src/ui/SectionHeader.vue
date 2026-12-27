<script setup lang="ts">
withDefaults(
    defineProps<{
        title: string
        headingId?: string
        description?: string
        as?: 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
    }>(),
    { as: 'h2' },
)
</script>

<template>
    <header class="section-header">
        <div class="section-copy">
            <div class="section-title-line">
                <component :is="as" :id="headingId" class="section-title">{{ title }}</component>
                <slot name="badge" />
            </div>
            <p v-if="description">{{ description }}</p>
        </div>
        <div v-if="$slots.actions" class="section-actions"><slot name="actions" /></div>
    </header>
</template>

<style scoped>
.section-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--zj-space-sm, 8px) var(--zj-space-lg, 16px);
}
.section-copy {
    flex: 1 1 10rem;
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
.section-title-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 7px;
}
.section-title {
    margin: 0;
    font-size: var(--zj-section-heading-size, var(--zj-text-subtitle, 16px));
    font-weight: 400;
    line-height: 1.35;
}
.section-copy p {
    margin: var(--zj-space-xs, 4px) 0 0;
    color: var(--zj-ui-muted, #47554d);
    font-size: var(--zj-text-caption, 12px);
}
.section-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    max-inline-size: 100%;
    margin-inline-start: auto;
    min-block-size: 22px;
}
</style>
