<script setup lang="ts">
import Button from './Button.vue'
import Dialog from './Dialog.vue'

withDefaults(
    defineProps<{
        title: string
        description: string
        confirmLabel?: string
        cancelLabel?: string
        closeLabel?: string
        busy?: boolean
        error?: string
    }>(),
    { confirmLabel: '确认', cancelLabel: '取消' },
)
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ confirm: []; closed: [] }>()
</script>

<template>
    <Dialog
        class="confirm-dialog"
        v-model:open="open"
        size="sm"
        :title="title"
        :description="description"
        :close-label="closeLabel"
        :dismissible="!busy"
        @closed="emit('closed')"
    >
        <p v-if="error" role="alert" class="confirm-error">{{ error }}</p>
        <template #footer>
            <div class="confirm-actions">
                <Button autofocus :disabled="busy" @click="open = false">{{ cancelLabel }}</Button>
                <Button variant="primary" :loading="busy" @click="!busy && emit('confirm')">{{ confirmLabel }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.confirm-dialog :deep(.zj-dialog-body:empty) {
    display: none;
}
.confirm-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: end;
    gap: 8px;
}
.confirm-error {
    margin: 0;
    color: var(--zj-status-danger-ink, #722e39);
}
</style>
