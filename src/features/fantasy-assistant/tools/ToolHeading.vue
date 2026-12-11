<script setup lang="ts">
import { ChevronLeftIcon } from '../../../ui/icons'
import { Button, PageHeading } from '../../../ui'

defineProps<{ title: string; description?: string; backLabel?: string; back: () => void }>()
</script>

<template>
  <div class="tool-heading">
    <Button class="tool-back" size="sm" :aria-label="backLabel ?? '返回工具箱'" @click="back">
      <ChevronLeftIcon class="zj-icon" aria-hidden="true" />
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
