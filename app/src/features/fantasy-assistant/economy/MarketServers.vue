<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { t } from '../../../localization'
import { Button, Dialog, IconButton, TextField, vTooltip } from '../../../ui'
import { CheckIcon, CloseIcon } from '../../../ui/icons'

const props = defineProps<{ names: string[]; unused: string[]; selected: string }>()
const emit = defineEmits<{ select: [name: string]; remove: [name: string] }>()
const open = defineModel<boolean>('open', { required: true })
const id = useId()
const name = ref('')
const value = computed(() => name.value.trim())
function choose(server: string) {
    if (!server) return
    emit('select', server)
    open.value = false
}
</script>

<template>
    <Dialog v-model:open="open" :title="t('fantasy.market.addServer')" :close-label="t('common.closeDialog')">
        <form :id="id" @submit.prevent="choose(value)">
            <TextField
                v-model="name"
                :label="t('fantasy.market.serverName')"
                maxlength="60"
                autocomplete="off"
                autofocus
                required
            />
        </form>
        <div v-if="names.length" class="servers">
            <div v-for="server in names" :key="server" class="entry">
                <Button size="sm" variant="ghost" :aria-pressed="selected === server" @click="choose(server)">
                    <template v-if="selected === server" #icon><CheckIcon class="zj-icon" /></template>{{ server }}
                </Button>
                <IconButton
                    v-if="unused.includes(server)"
                    size="sm"
                    :icon="CloseIcon"
                    :label="t('fantasy.market.removeServer', { server })"
                    v-tooltip="t('fantasy.market.removeServer', { server })"
                    @click="emit('remove', server)"
                />
            </div>
        </div>
        <template #footer>
            <div class="actions">
                <Button @click="open = false">{{ t('common.cancel') }}</Button>
                <Button :form="id" type="submit" variant="primary" :disabled="!value">
                    {{ t(names.includes(value) ? 'fantasy.market.switch' : 'fantasy.market.addServer') }}
                </Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.servers,
.actions,
.entry {
    display: flex;
    align-items: center;
    gap: 8px;
}
.servers {
    margin-top: 14px;
    flex-wrap: wrap;
}
.entry {
    gap: 0;
    max-inline-size: 100%;
    background: var(--zj-row-hover);
    border-radius: var(--zj-radius);
}
.entry .zj-button {
    min-width: 0;
}
.entry [aria-pressed='true'] {
    color: var(--zj-control-on);
}
.actions {
    justify-content: end;
}
</style>
