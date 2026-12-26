<script setup lang="ts">
import { computed } from 'vue'
import { activeLocale, t } from '../localization'
import { datePickerLabels } from '../localization/date-picker'
import { DateTimeField, IconButton, ZhijianIcons } from '../ui'

// 待办提醒一行显示日期和时间，始终展开；习惯提醒只有时间。`fill` 让时间输入框撑满所在位置，用于与其他字段各占半行。
const props = defineProps<{ habit?: boolean; scheduled?: boolean; disabled?: boolean; fill?: boolean }>()
const value = defineModel<string>({ default: '' })
const date = defineModel<string>('date', { default: '' })
const label = computed(() => t(props.habit && !props.scheduled ? 'reminders.daily' : 'reminders.time'))
function clear() {
    value.value = ''
    date.value = ''
}
</script>
<template>
    <div class="reminder-field" :class="{ 'is-fill': fill }">
        <DateTimeField
            v-if="!habit"
            v-model="date"
            class="reminder-date"
            :label="t('reminders.date')"
            :readonly="disabled"
            :picker-label="t('datePicker.choose', { label: t('reminders.date') })"
            :picker-labels="datePickerLabels"
            :picker-locale="activeLocale"
        />
        <DateTimeField
            v-model="value"
            class="reminder-time"
            type="time"
            :label="label"
            :readonly="disabled"
            :picker-label="t('datePicker.choose', { label })"
            :picker-labels="datePickerLabels"
            :picker-locale="activeLocale"
        />
        <!-- 取消按钮紧跟时间，始终显示，没有提醒时不可用；日期、时间和它整体居中。 -->
        <IconButton
            class="reminder-clear"
            :label="t('reminders.clear')"
            :icon="ZhijianIcons.CloseIcon"
            :disabled="disabled || !value"
            variant="ghost"
            size="sm"
            @click="clear"
        />
    </div>
</template>
<style scoped>
.reminder-field {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: start;
    gap: 8px;
}
.reminder-field .reminder-time + .reminder-clear {
    margin-inline-start: -3px;
}
.reminder-date {
    inline-size: min(12rem, 100%);
}
.reminder-time {
    inline-size: min(11rem, 100%);
}
/* `reminder-time` 落在输入框上，撑满的是它的字段容器。 */
.is-fill :deep(.zj-field) {
    flex: 1 1 0;
}
/* 与输入框（而不是上方的标签）上下居中对齐。 */
.reminder-field .reminder-clear {
    align-self: flex-end;
    margin-block-end: calc((var(--zj-control-height, 34px) - var(--zj-control-height-sm, 28px)) / 2);
}
</style>
