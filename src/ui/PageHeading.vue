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
  font-size: var(--zj-heading-size, 24px);
  font-weight: 400;
  line-height: 1.17;
  letter-spacing: -.55px;
  overflow-wrap: anywhere;
}
.heading-description { margin: var(--zj-heading-gap, 5px) 0 0; color: var(--zj-heading-muted, var(--zj-muted)); font-size: var(--zj-heading-description-size, 13px); }
.heading-actions { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
</style>
