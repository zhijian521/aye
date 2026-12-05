<script setup lang="ts" generic="Value extends string">
import { Button } from '../../../ui'

const selected = defineModel<Value>({ required: true })
defineProps<{ label: string; options: readonly (readonly [Value, string])[] }>()
</script>

<template>
  <div class="tool-segments" role="group" :aria-label="label">
    <Button v-for="[id, text] in options" :key="id" size="sm" :variant="selected === id ? 'primary' : 'ghost'"
      :aria-pressed="selected === id" @click="selected = id">{{ text }}</Button>
  </div>
</template>

<style scoped>
.tool-segments {
  display: inline-flex;
  flex-wrap: wrap;
  justify-self: start;
  gap: var(--mh-tool-segment-gap, 2px);
  padding: 3px;
  border: 1px solid var(--mh-tool-border, var(--zj-border));
  border-radius: var(--mh-tool-radius, var(--zj-radius));
}
</style>
