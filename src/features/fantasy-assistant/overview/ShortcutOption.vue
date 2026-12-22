<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useSortableGridItem } from '../../../shared/sortable-grid'
import { Switch } from '../../../ui'
const props = defineProps<{ id: string; index: number; label: string; enabled: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
const element = useTemplateRef<HTMLElement>('element')
const handle = useTemplateRef<HTMLButtonElement>('handle')
useSortableGridItem({ id: () => props.id, index: () => props.index, type: 'shortcut', accept: 'shortcut', element, handle })
</script>
<template>
  <div ref="element">
    <button ref="handle" type="button">{{ label }}</button>
    <Switch :label="label" hide-label :model-value="enabled" @update:model-value="emit('toggle')" />
  </div>
</template>
<style scoped>
div { display: flex; align-items: center; gap: 8px; padding: 8px; background: var(--zj-surface); border-radius: var(--zj-radius); }
button { flex: 1; border: 0; color: inherit; background: none; padding: 6px; cursor: grab; text-align: start; font: inherit; touch-action: none; }
</style>
