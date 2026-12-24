<script setup lang="ts">
withDefaults(defineProps<{ as?: 'div' | 'ul' }>(), { as: 'div' })
</script>

<template>
    <component :is="as" class="todo-card-grid"><slot /></component>
</template>

<style scoped>
.todo-card-grid {
    display: grid;
    /* Use the panel's available width, including when the sidebar is toggled. */
    grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--todo-card-min, 15rem)), 1fr));
    gap: 12px;
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    list-style: none;
}
</style>
