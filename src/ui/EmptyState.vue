<script setup lang="ts">
defineProps<{ title: string; description?: string }>()
</script>

<template>
    <div class="empty-state">
        <div v-if="$slots.icon" class="empty-icon"><slot name="icon" /></div>
        <p class="empty-title">{{ title }}</p>
        <p v-if="description" class="empty-description">{{ description }}</p>
        <div v-if="$slots.actions" class="empty-actions"><slot name="actions" /></div>
    </div>
</template>

<style scoped>
.empty-state {
    min-width: 0;
    color: var(--zj-muted);
    text-align: center;
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
.empty-title,
.empty-description {
    margin: 0;
}
.empty-icon {
    display: grid;
    place-items: center;
    margin-bottom: 7px;
}
.empty-icon :slotted(.zj-icon) {
    width: 21px;
    height: 21px;
}
.empty-actions {
    display: flex;
    justify-content: center;
    gap: 8px;
    margin-top: 12px;
}
</style>
