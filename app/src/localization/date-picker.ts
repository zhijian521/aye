import { computed } from 'vue'
import { t } from './index'

export const datePickerLabels = computed(() => ({
    previousMonth: t('calendar.prevMonth'),
    nextMonth: t('calendar.nextMonth'),
    previousYear: t('datePicker.previousYear'),
    nextYear: t('datePicker.nextYear'),
    timeHeading: t('datePicker.timeHeading'),
    timeFormat: t('datePicker.timeFormat'),
    hour: t('datePicker.hour'),
    minute: t('datePicker.minute'),
    second: t('datePicker.second'),
    fraction: t('datePicker.fraction'),
    invalidTime: t('datePicker.invalidTime'),
    cancel: t('common.cancel'),
    confirm: t('datePicker.apply'),
}))
