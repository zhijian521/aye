<script setup lang="ts">
import { ChevronLeft } from '@lucide/vue'
import { Button, PageHeading } from '../../../ui'

defineProps<{ title: string; description?: string; back: () => void }>()
</script>

<template>
  <div class="tool-heading">
    <Button class="tool-back" size="sm" aria-label="返回工具箱" @click="back">
      <ChevronLeft class="zj-icon" aria-hidden="true" />
    </Button>
    <PageHeading class="tool-page-heading" :title="title" :description="description">
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    </PageHeading>
  </div>
</template>

<style scoped>
.tool-heading { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 8px; }
.tool-page-heading { min-block-size: 32px; }
.tool-back { inline-size: 32px; min-block-size: 32px; padding: 0; border-radius: var(--mh-tool-back-radius, 50%); }
</style>
