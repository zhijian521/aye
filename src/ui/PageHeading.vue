<script setup lang="ts">
withDefaults(defineProps<{
  title: string
  description?: string
  as?: 'h1' | 'h2' | 'h3'
}>(), { as: 'h1' })
</script>

<template>
  <header class="page-heading">
    <div class="heading-copy">
      <component :is="as" class="heading-title">{{ title }}</component>
      <p v-if="description" class="heading-description">{{ description }}</p>
    </div>
    <div v-if="$slots.actions" class="heading-actions"><slot name="actions" /></div>
  </header>
</template>

<style scoped>
.page-heading { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: 10px 16px; }
.heading-copy { min-width: 0; }
.heading-title {
  margin: 0;
  font-size: var(--rg-heading-size, 24px);
  font-weight: var(--rg-heading-weight, 490);
  line-height: 1.17;
  letter-spacing: -.55px;
  overflow-wrap: anywhere;
}
.heading-description { margin: var(--rg-heading-gap, 5px) 0 0; color: var(--rg-heading-muted, var(--rg-muted)); font-size: var(--rg-heading-description-size, 13px); }
.heading-actions { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
</style>
