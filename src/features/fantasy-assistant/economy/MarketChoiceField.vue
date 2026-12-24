<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { t } from '../../../localization'
import { IconButton, SelectField, TextField, vTooltip } from '../../../ui'
import { ListIcon, PlusIcon } from '../../../ui/icons'

const props = defineProps<{ label: string; addLabel: string; choices: string[]; maxlength: number }>()
const value = defineModel<string>({ required: true })
const root = useTemplateRef<HTMLElement>('root')
const writing = ref(false)
const typing = computed(() => !props.choices.length || writing.value)
const options = computed(() => props.choices.map((name) => ({ value: name, label: name })))
const action = computed(() => (typing.value ? t('fantasy.market.chooseExisting') : props.addLabel))
let previous = ''
let draft = ''

async function toggle() {
    if (writing.value) {
        draft = value.value
        value.value = previous
    } else {
        previous = value.value
        value.value = draft
    }
    writing.value = !writing.value
    await nextTick()
    root.value?.querySelector<HTMLElement>('input, select')?.focus()
}
</script>

<template>
    <div ref="root" class="choice">
        <TextField
            v-if="typing"
            v-model="value"
            :label="label"
            :maxlength="maxlength"
            :placeholder="addLabel"
            autocomplete="off"
            required
        />
        <SelectField
            v-else
            v-model="value"
            :label="label"
            :options="options"
            :placeholder="value ? undefined : t('fantasy.market.select')"
            required
            truncate
        />
        <IconButton
            v-if="choices.length"
            :icon="typing ? ListIcon : PlusIcon"
            variant="secondary"
            :label="action"
            v-tooltip="action"
            @click="toggle"
        />
    </div>
</template>

<style scoped>
.choice {
    display: flex;
    align-items: end;
    gap: 7px;
    min-width: 0;
}
.choice .zj-field {
    flex: 1;
    min-width: 0;
}
</style>
