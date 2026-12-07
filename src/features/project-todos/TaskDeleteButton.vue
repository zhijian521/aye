<script setup lang="ts">
import { Trash2 } from '@lucide/vue'

import { IconButton, vTooltip } from '../../ui'

defineProps<{ title: string; busy: boolean }>()
const emit = defineEmits<{ request: [] }>()
</script>

<template>
  <IconButton v-tooltip="'删除待办'" class="task-delete-button" size="sm" :icon="Trash2" :label="`删除待办：${title}`"
    :aria-disabled="busy" aria-haspopup="dialog" @click="!busy && emit('request')" />
</template>

<style scoped>
.task-delete-button { --zj-icon-size: 14px; color: var(--zj-muted); }
.task-delete-button:is(:hover, :focus-visible) { color: var(--zj-status-danger-ink, #722e39); }
</style>
