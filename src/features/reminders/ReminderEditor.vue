<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { activeLocale, t } from '../../localization'
import { datePickerLabels } from '../../localization/date-picker'
import { Button, Checkbox, DateTimeField, Dialog, SegmentedControl, SelectField, TextField } from '../../ui'
import { clock, dateOf, minute, occurrence, shift, validTime } from './schedule'
import type { ReminderRule, Repeat } from '../../contracts/reminders'
import type { Reminders } from './reminders'

const { reminders } = defineProps<{ reminders: Reminders }>()
const request = reminders.editor.value!
const item = request.item
const original = item?.rule
const linked = item?.source
const formId = useId()
const saving = ref(false)
const name = ref(original?.name ?? '')
const lead = ref(String(original?.lead ?? 0))
const zone = original?.zone ?? 'local'
const today = zone === 'local' ? dateOf(Date.now()) : new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
const day = ref(request.date || original?.date || today)
const time = ref(original?.time ?? '07:30')
const hourlyMinute = ref(time.value.slice(-2))
const repeat = ref<Repeat>(original?.repeat ?? (request.quick || request.date ? 'once' : 'daily'))
const weekdays = ref(original?.weekdays.length ? [...original.weekdays] : [1, 2, 3, 4, 5])
const message = ref('')
const dateLabel = computed(() => t(zone === 'local' ? 'reminders.date' : 'fantasy.alarms.date'))
const timeLabel = computed(() => t(zone === 'local' ? 'reminders.localTime' : 'fantasy.alarms.time'))
const title = computed(() =>
    linked ? linked.name : item?.game ? item.name : t(item ? 'fantasy.alarms.edit' : 'fantasy.alarms.add'),
)
const weekdayOptions = computed(() =>
    [1, 2, 3, 4, 5, 6, 0].map((value) => ({
        value,
        label: new Intl.DateTimeFormat(activeLocale.value, { weekday: 'short' }).format(new Date(2023, 0, value + 1)),
    })),
)
const leads = computed(() =>
    [0, 5, 10, 15, 30, 60]
        .filter((n) => repeat.value !== 'hourly' || n < 60)
        .map((minutes) => ({
            value: String(minutes),
            label: minutes ? t('reminders.minutes', { minutes }) : t('reminders.onTime'),
        })),
)
const repeats: Repeat[] = ['daily', 'hourly', 'weekly', 'once']
const repeatOptions = computed(() => repeats.map((value) => ({ value, label: t(`fantasy.alarms.${value}`) })))
function changeRepeat(value: string) {
    const next = repeats.find((r) => r === value)
    if (!next) return
    if (next === 'hourly') {
        hourlyMinute.value = time.value.slice(-2)
        if (lead.value === '60') lead.value = '0'
    }
    if (next === 'once' && day.value === today && validTime(time.value)) {
        const at = Date.parse(today + 'T' + time.value + ':00' + (zone === 'beijing' ? '+08:00' : ''))
        if (at <= Date.now()) day.value = shift(today, 1)
    }
    repeat.value = next
}
function setWeekday(day: number, enabled: boolean) {
    weekdays.value = enabled ? [...weekdays.value, day] : weekdays.value.filter((value) => day !== value)
}
function quick(minutes: number) {
    const at = Date.now() + minutes * minute
    const beijing = new Date(at + 8 * 3600000).toISOString()
    time.value = zone === 'local' ? clock(at) : beijing.slice(11, 16)
    day.value = zone === 'local' ? dateOf(at) : beijing.slice(0, 10)
    lead.value = '0'
}
if (request.quick || request.date === today) quick(15)
function close() {
    if (reminders.editor.value === request) reminders.editor.value = undefined
}
async function submit() {
    if (saving.value) return
    if (repeat.value === 'weekly' && !weekdays.value.length) {
        message.value = t('fantasy.alarms.weekdaysRequired')
        return
    }
    if (repeat.value === 'hourly' && !/^\d{1,2}$/.test(hourlyMinute.value)) {
        message.value = t('fantasy.alarms.invalidHourly')
        return
    }
    const rule: ReminderRule = {
        id: original?.id || crypto.randomUUID(),
        kind: original?.kind || 'alarm',
        target: original?.target || '',
        time: repeat.value === 'hourly' ? '00:' + hourlyMinute.value.padStart(2, '0') : time.value,
        // 待办提醒单独设置的日期在这里只保留、不修改。
        date: linked?.kind === 'task' ? (original?.date ?? '') : repeat.value === 'once' && !linked ? day.value : '',
        repeat: repeat.value,
        zone,
        name: name.value.trim(),
        weekdays: repeat.value === 'weekly' ? weekdays.value : [],
        start: Date.now(),
        lead: Number(lead.value),
        enabled: true,
    }
    if (!validTime(rule.time) || occurrence(rule, rule.start - rule.lead * minute, linked) === undefined) {
        message.value = t(repeat.value === 'hourly' ? 'fantasy.alarms.invalidHourly' : 'reminders.invalidDate')
        return
    }
    saving.value = true
    try {
        if (item?.game) await reminders.gameChange(item, { lead: rule.lead, enabled: true, later: undefined })
        else await reminders.save(rule, original)
        close()
    } catch {
        message.value = reminders.storage.error.value || t('reminders.writeFailed')
    } finally {
        saving.value = false
    }
}
</script>

<template>
    <Dialog
        :open="true"
        :dismissible="!saving"
        :title="title"
        :close-label="t('common.closeDialog')"
        @update:open="!$event && close()"
    >
        <form :id="formId" class="alarm-form" @submit.prevent="submit">
            <SegmentedControl
                v-if="!linked && !item?.game"
                class="alarm-repeat"
                :model-value="repeat"
                :label="t('fantasy.alarms.repeat')"
                :options="repeatOptions"
                @update:model-value="changeRepeat"
            />
            <div class="alarm-when">
                <TextField
                    v-if="repeat === 'hourly'"
                    v-model="hourlyMinute"
                    presentation="large"
                    :label="t('fantasy.alarms.minute')"
                    inputmode="numeric"
                    maxlength="2"
                />
                <DateTimeField
                    v-else
                    :label="timeLabel"
                    :picker-locale="activeLocale"
                    :picker-labels="datePickerLabels"
                    :picker-label="t('datePicker.choose', { label: timeLabel })"
                    v-model="time"
                    :readonly="!!item?.game"
                    type="time"
                    presentation="large"
                    required
                />
                <fieldset v-if="repeat === 'weekly'" class="alarm-weekdays">
                    <legend>{{ t('fantasy.alarms.weekdays') }}</legend>
                    <Checkbox
                        v-for="option in weekdayOptions"
                        :key="option.value"
                        size="sm"
                        :label="option.label"
                        :model-value="weekdays.includes(option.value)"
                        @update:model-value="setWeekday(option.value, $event)"
                    />
                </fieldset>
                <DateTimeField
                    v-if="repeat === 'once' && !linked && !item?.game"
                    :label="dateLabel"
                    :picker-locale="activeLocale"
                    :picker-labels="datePickerLabels"
                    :picker-label="t('datePicker.choose', { label: dateLabel })"
                    v-model="day"
                    type="date"
                    presentation="large"
                    :min="today"
                    required
                />
            </div>
            <div v-if="!item?.game && !linked && repeat === 'once'" class="quick">
                <Button v-for="minutes in [15, 30, 60]" :key="minutes" size="sm" @click="quick(minutes)">{{
                    t('reminders.after', { minutes })
                }}</Button>
            </div>
            <SelectField v-if="!linked" v-model="lead" :label="t('reminders.lead')" :options="leads" />
            <TextField
                v-if="!linked && !item?.game"
                v-model="name"
                :label="t('fantasy.alarms.name')"
                maxlength="80"
                autofocus
            />
            <p v-if="message" role="alert">{{ message }}</p>
        </form>
        <template #footer>
            <div class="alarm-dialog-actions">
                <Button variant="ghost" @click="close">{{ t('common.cancel') }}</Button>
                <Button :loading="saving" :form="formId" type="submit" variant="primary">{{
                    t('fantasy.alarms.save')
                }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.alarm-form,
.alarm-when,
.alarm-weekdays {
    display: grid;
    gap: var(--zj-space-md);
    min-inline-size: 0;
}
.alarm-repeat :deep(.segment-option) {
    flex: 1 1 0;
}
.alarm-when:has(.alarm-weekdays) {
    grid-template-columns: 1fr;
}
.alarm-when {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr));
}
.alarm-weekdays {
    border: 0;
    padding: 0;
    margin: 0;
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
}
.alarm-weekdays legend {
    margin-block-end: 8px;
}
.quick,
.alarm-dialog-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
.quick > * {
    flex: 1;
}
.alarm-dialog-actions {
    justify-content: flex-end;
    inline-size: 100%;
}
[role='alert'] {
    color: var(--zj-status-danger-ink);
    margin: 0;
}
</style>
