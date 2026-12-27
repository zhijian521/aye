<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { t } from '../../../localization'
import { Button, ConfirmDialog, Dialog, IconButton, vTooltip } from '../../../ui'
import { CheckIcon, TrashIcon } from '../../../ui/icons'

const props = defineProps<{
    title: string
    description?: string
    size?: 'md' | 'lg'
    working: boolean
    dirty: boolean
    formId: string
    saveLabel: string
    saveDisabled?: boolean
    error?: string
    removable?: boolean
}>()
const emit = defineEmits<{ remove: [] }>()
const open = defineModel<boolean>('open', { required: true })
const confirming = ref(false)
let pending: (() => void) | undefined

function request(action: () => void) {
    if (props.working || confirming.value) return
    if (!props.dirty) {
        action()
        return
    }
    pending = action
    confirming.value = true
}

function requestClose() {
    request(() => {
        open.value = false
    })
}

async function discard() {
    const action = pending
    pending = undefined
    confirming.value = false
    await nextTick()
    action?.()
}
</script>

<template>
    <Dialog
        class="goal-form"
        :open="open"
        :title="title"
        :description="description"
        :size="size"
        :dismissible="!working"
        :close-label="t('common.closeDialog')"
        @update:open="!$event && requestClose()"
    >
        <slot :request="request" />
        <template #footer>
            <div class="actions">
                <IconButton
                    v-if="removable"
                    v-tooltip="t('fantasy.goals.remove')"
                    :icon="TrashIcon"
                    :label="t('fantasy.goals.remove')"
                    size="sm"
                    class="remove"
                    :disabled="working"
                    aria-haspopup="dialog"
                    @click="request(() => emit('remove'))"
                />
                <span v-if="error" role="alert">{{ error }}</span>
                <slot v-else name="status" />
                <Button class="cancel" :disabled="working" @click="requestClose">{{ t('common.cancel') }}</Button>
                <Button :form="formId" type="submit" variant="primary" :loading="working" :disabled="saveDisabled">
                    <template #icon><CheckIcon class="zj-icon" /></template>{{ saveLabel }}
                </Button>
            </div>
        </template>
    </Dialog>
    <ConfirmDialog
        v-model:open="confirming"
        :title="t('fantasy.goals.discardTitle')"
        :description="t('fantasy.goals.discardHint')"
        :close-label="t('common.closeDialog')"
        :cancel-label="t('common.cancel')"
        :confirm-label="t('fantasy.goals.discard')"
        @confirm="discard"
    />
</template>

<style scoped>
.goal-form.zj-dialog {
    --_dialog-width: 44rem;
}
.goal-form.is-lg {
    --_dialog-width: 59rem;
}
.actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}
.remove,
[role='alert'] {
    color: var(--zj-status-danger-ink);
}
[role='alert'] {
    flex: 1 1 200px;
    font-size: var(--zj-text-control);
}
.cancel {
    margin-inline-start: auto;
}
</style>
