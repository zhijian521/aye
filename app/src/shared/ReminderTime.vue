<script setup lang="ts">
import { computed, inject } from 'vue'
import { ZhijianIcons } from '../ui'
import { activeLocale, t } from '../localization'
import { reminderKey } from './reminders'

const props = defineProps<{ id: string; habit?: boolean; placeholder?: boolean; dueDate?: string | null }>()
const reminders = inject(reminderKey, undefined)
const kind = computed(() => (props.habit ? 'habit' : 'task'))
const date = computed(() => (props.habit ? '' : reminders?.date('task', props.id)))
const time = computed(() => (props.habit || props.dueDate || date.value ? reminders?.time(kind.value, props.id) : ''))
/** 提醒日期与待办日期不同时，在时间前标出日期，避免被当成待办当天的提醒。 */
const day = computed(() => {
    return date.value && date.value !== props.dueDate
        ? new Date(date.value + 'T00:00:00').toLocaleDateString(activeLocale.value, {
              month: 'numeric',
              day: 'numeric',
          })
        : ''
})
</script>
<template>
    <span
        v-if="placeholder || time"
        class="reminder-time"
        :class="{ 'is-tag': !habit, 'is-empty': placeholder || !time }"
        :title="placeholder || !time ? undefined : t('reminders.time')"
        :aria-hidden="placeholder || !time ? 'true' : undefined"
    >
        <ZhijianIcons.AlarmClockIcon class="zj-icon" aria-hidden="true" />{{ day ? day + ' ' : ''
        }}{{ time || '00:00' }}
    </span>
</template>
<style scoped>
.reminder-time {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-muted);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}
.reminder-time:not(.is-tag) {
    margin-inline-end: 5px;
}
.reminder-time.is-tag {
    flex: none;
    margin-inline-start: var(--reminder-tag-offset, 5px);
    padding: 2px 6px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--zj-control-on) 13%, var(--zj-surface));
    color: var(--zj-display-ink);
    line-height: 1.15;
    vertical-align: middle;
}
/* 只占位的标签：没有时间或已完成的条目用它占住同样的宽度，使同列内容对齐。 */
.reminder-time.is-empty {
    visibility: hidden;
}
.reminder-time .zj-icon {
    inline-size: 13px;
    block-size: 13px;
}
</style>
