<script setup lang="ts">
import { computed } from 'vue'
import { activeLocale, t } from '../localization'
import { datePickerLabels } from '../localization/date-picker'
import { Button, DateTimeField, IconButton, ZhijianIcons } from '../ui'

const props = defineProps<{ date?: string; disabled?: boolean; habit?: boolean }>()
const value = defineModel<string>({ default: '' })
const emit = defineEmits<{ date: [value: string] }>()
const label = computed(() => t(props.habit ? 'reminders.daily' : 'reminders.time'))
function today() {
    const d = new Date()
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
function quick(minutes: number) {
    const d = new Date(Date.now() + minutes * 60_000)
    const pad = (n: number) => String(n).padStart(2, '0')
    if (!props.habit) emit('date', [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-'))
    value.value = pad(d.getHours()) + ':' + pad(d.getMinutes())
}
function enable() {
    if (!props.habit && (!props.date || new Date(props.date + 'T00:00:00').getTime() <= Date.now())) quick(15)
    else value.value = props.habit ? '21:00' : '09:00'
}
</script>
<template>
    <div class="reminder-field">
        <Button v-if="!value" variant="ghost" size="sm" :disabled="disabled" @click="enable">
            <template #icon><ZhijianIcons.AlarmClockIcon class="zj-icon" /></template
            >{{ t(habit ? 'reminders.daily' : 'reminders.set') }}
        </Button>
        <template v-else>
            <DateTimeField
                v-model="value"
                type="time"
                :label="label"
                :readonly="disabled"
                :picker-label="t('datePicker.choose', { label })"
                :picker-labels="datePickerLabels"
                :picker-locale="activeLocale"
            />
            <template v-if="!habit && (!date || date <= today())">
                <Button
                    v-for="minutes in [15, 30, 60]"
                    :key="minutes"
                    size="sm"
                    :disabled="disabled"
                    @click="quick(minutes)"
                    >{{ t('reminders.after', { minutes }) }}</Button
                >
            </template>
            <IconButton
                :label="t('reminders.clear')"
                :icon="ZhijianIcons.CloseIcon"
                :disabled="disabled"
                size="sm"
                @click="value = ''"
            />
        </template>
    </div>
</template>
<style scoped>
.reminder-field {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 7px;
}
.reminder-field > :first-child {
    max-inline-size: 11rem;
}
</style>
