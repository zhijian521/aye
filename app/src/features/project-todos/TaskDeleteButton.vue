<script setup lang="ts">
import { t } from '../../localization'
import { TrashIcon } from '../../ui/icons'

import { IconButton, vTooltip } from '../../ui'

defineProps<{ title: string; busy: boolean }>()
const emit = defineEmits<{ request: [] }>()
</script>

<template>
    <IconButton
        v-tooltip="t('todos.delete')"
        class="task-delete-button"
        size="sm"
        :icon="TrashIcon"
        :label="t('todos.deleteLabel', { title })"
        :aria-disabled="busy"
        aria-haspopup="dialog"
        @click="!busy && emit('request')"
    />
</template>

<style scoped>
.task-delete-button {
    --zj-icon-size: 14px;
    color: var(--zj-muted);
}
.task-delete-button:is(:hover, :focus-visible) {
    --zj-icon-accent: initial;
    color: var(--zj-status-danger-ink, #722e39);
}
</style>
