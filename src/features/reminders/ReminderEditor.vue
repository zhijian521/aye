<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { activeLocale, t } from '../../localization'
import { datePickerLabels } from '../../localization/date-picker'
import {
    Button,
    Checkbox,
    DateTimeField,
    Dialog,
    Disclosure,
    SegmentedControl,
    SelectField,
    TextareaField,
    TextField,
} from '../../ui'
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
/** 个人闹钟可以改名称、重复和日期；待办、习惯和梦幻活动只改提醒本身。 */
const personal = !linked && !item?.game
/** 已经设置了提前量时，「更多设置」打开即展开。 */
const showMore = ref(!linked && !!original?.lead)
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
// 待办、习惯和梦幻活动的提醒只改时间和提前量，弹窗名统一为「修改提醒」，名称放在说明里。
const title = computed(() =>
    linked || item?.game ? t('reminders.edit') : t(item ? 'fantasy.alarms.edit' : 'fantasy.alarms.add'),
)
const description = linked ? linked.name : item?.game ? item.name : ''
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
        :description="description"
        :close-label="t('common.closeDialog')"
        @update:open="!$event && close()"
    >
        <form
            :id="formId"
            class="alarm-form"
            @submit.prevent="submit"
            @keydown.ctrl.enter.prevent="submit"
            @keydown.meta.enter.prevent="submit"
        >
            <!-- 名称与待办标题一样固定两行，不可拖动；回车换行，Ctrl+回车保存。 -->
            <TextareaField
                v-if="personal"
                v-model="name"
                class="alarm-name-input"
                :label="t('fantasy.alarms.name')"
                :rows="2"
                maxlength="80"
                autofocus
            />
            <SegmentedControl
                v-if="personal"
                class="alarm-repeat"
                :model-value="repeat"
                :label="t('fantasy.alarms.repeat')"
                :options="repeatOptions"
                @update:model-value="changeRepeat"
            />
            <!-- 时间是闹钟里最重要的内容：日期和时间用大一档的输入框。 -->
            <div class="alarm-when">
                <DateTimeField
                    v-if="repeat === 'once' && personal"
                    v-model="day"
                    :label="dateLabel"
                    :picker-locale="activeLocale"
                    :picker-labels="datePickerLabels"
                    :picker-label="t('datePicker.choose', { label: dateLabel })"
                    type="date"
                    size="lg"
                    :min="today"
                    required
                />
                <TextField
                    v-if="repeat === 'hourly'"
                    v-model="hourlyMinute"
                    :label="t('fantasy.alarms.minute')"
                    inputmode="numeric"
                    maxlength="2"
                    size="lg"
                    required
                />
                <DateTimeField
                    v-else
                    v-model="time"
                    :label="timeLabel"
                    :picker-locale="activeLocale"
                    :picker-labels="datePickerLabels"
                    :picker-label="t('datePicker.choose', { label: timeLabel })"
                    :readonly="!!item?.game"
                    type="time"
                    size="lg"
                    required
                />
            </div>
            <div v-if="repeat === 'once' && personal" class="quick">
                <Button v-for="minutes in [15, 30, 60]" :key="minutes" size="sm" @click="quick(minutes)">{{
                    t('reminders.after', { minutes })
                }}</Button>
            </div>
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
            <!-- 待办和习惯的提醒没有提前量。 -->
            <Disclosure v-if="!linked" v-model:open="showMore" class="alarm-more" :summary="t('todos.moreSettings')">
                <SelectField v-model="lead" :label="t('reminders.lead')" :options="leads" />
            </Disclosure>
            <p v-if="message" role="alert">{{ message }}</p>
        </form>
        <template #footer>
            <div class="alarm-dialog-actions">
                <Button class="alarm-cancel" :disabled="saving" @click="close">{{ t('common.cancel') }}</Button>
                <Button :loading="saving" :form="formId" type="submit" variant="primary">{{ t('common.save') }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.alarm-form {
    display: grid;
    gap: 12px;
    /* 与待办、习惯弹窗相同：表单比弹窗标题和按钮多留一段左右边距。 */
    padding-inline: var(--zj-dialog-form-inset, 24px);
}
.alarm-form :deep(textarea.alarm-name-input) {
    resize: none;
    min-block-size: 0;
}
.alarm-repeat :deep(.segment-option) {
    flex: 1 1 0;
}
.alarm-when {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    align-items: start;
}
.alarm-when > * {
    min-inline-size: 0;
}
.alarm-when > :only-child {
    grid-column: 1 / -1;
    justify-self: center;
    inline-size: min(100%, 12rem);
}
.alarm-when > :only-child :deep(.zj-field-label) {
    justify-self: center;
}
.alarm-weekdays {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 0;
}
.alarm-weekdays legend {
    margin-block-end: 8px;
}
/* 「更多设置」的入口单独一行靠右。 */
.alarm-more :deep(summary) {
    margin-inline-start: auto;
}
.alarm-more {
    font-size: var(--zj-text-control, 13px);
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
    inline-size: 100%;
}
.alarm-cancel {
    margin-inline-start: auto;
}
[role='alert'] {
    color: var(--zj-status-danger-ink);
    margin: 0;
}
</style>
