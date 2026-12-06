<script setup lang="ts">
import { PageHeading } from '../../ui'

defineProps<{ description: string }>()
</script>

<template>
  <div class="general-settings">
    <PageHeading title="通用设置" :description="description" />
    <slot />
  </div>
</template>

<style scoped>
.general-settings { container: general-settings / inline-size; }
</style>
