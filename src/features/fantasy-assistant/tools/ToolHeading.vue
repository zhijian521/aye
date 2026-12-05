<script setup lang="ts">
import { ChevronLeft } from '@lucide/vue'
import { Button, PageHeading } from '../../../ui'

defineProps<{ title: string; description?: string; back?: () => void }>()
</script>

<template>
  <div class="tool-heading">
    <Button v-if="back" class="tool-back" size="sm" aria-label="返回工具列表" @click="back">
      <ChevronLeft class="zj-icon" aria-hidden="true" />
    </Button>
    <PageHeading :title="title" :description="description">
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
    </PageHeading>
  </div>
</template>

<style scoped>
.tool-heading { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 8px; }
.tool-heading:has(.tool-back) { grid-template-columns: auto minmax(0, 1fr); }
.tool-back { inline-size: 32px; min-block-size: 32px; padding: 0; border-radius: var(--mh-tool-back-radius, 50%); }
</style>
