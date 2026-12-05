<script setup lang="ts">
import { useId } from 'vue'
import { Button, Checkbox } from '../../../ui'

const selected = defineModel<string[]>({ required: true })
defineProps<{ label: string; options: readonly string[]; disabled?: boolean }>()
const listId = useId()

function toggle(option: string, checked: boolean) {
  selected.value = checked ? [...selected.value, option] : selected.value.filter((value) => value !== option)
}
</script>

<template>
  <details class="multi-picker">
    <summary :aria-controls="listId">{{ label }} · {{ selected.length ? `已选 ${selected.length} 个` : '全部地图' }}</summary>
    <div :id="listId" class="multi-picker-body">
      <fieldset :disabled="disabled" class="multi-picker-options">
        <legend>{{ label }}</legend>
        <Checkbox v-for="option in options" :key="option" :model-value="selected.includes(option)"
          :label="option" :disabled="disabled" @update:model-value="toggle(option, $event)" />
      </fieldset>
      <Button size="sm" :disabled="disabled || !selected.length" @click="selected = []">全部地图</Button>
    </div>
  </details>
</template>

<style scoped>
.multi-picker summary { cursor: pointer; font-size: 12px; }
.multi-picker-body { display: grid; gap: 8px; justify-items: start; margin-block-start: 8px; }
.multi-picker-options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 100px), 1fr)); gap: 8px; inline-size: 100%; min-inline-size: 0; margin: 0; border: 1px solid var(--mh-tool-border, var(--zj-border)); border-radius: var(--mh-tool-radius, var(--zj-radius)); padding: 8px; }
.multi-picker-options legend { padding-inline: 4px; color: var(--mh-tool-muted, var(--zj-muted)); font-size: 12px; }
</style>
