<script setup lang="ts">
import { PageHeading } from '../../ui'
import SearchEngineSettings from './SearchEngineSettings.vue'

defineProps<{ description: string }>()
</script>

<template>
  <div class="general-settings">
    <PageHeading title="通用设置" :description="description" />
    <SearchEngineSettings />
    <slot />
  </div>
</template>

<style scoped>
.general-settings { container: general-settings / inline-size; display: grid; gap: 20px; min-inline-size: 0; max-inline-size: 68rem; }
</style>
