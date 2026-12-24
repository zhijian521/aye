<script setup lang="ts">
import { computed, inject } from 'vue'
import { ZhijianIcons } from '../ui'
import { t } from '../localization'
import { reminderKey } from './reminders'

const props = defineProps<{ id: string; habit?: boolean }>()
const reminders = inject(reminderKey, undefined)
const time = computed(() => reminders?.time(props.habit ? 'habit' : 'task', props.id))
</script>
<template>
    <span v-if="time" class="reminder-time" :title="t('reminders.time')"
        ><ZhijianIcons.AlarmClockIcon class="zj-icon" />{{ time }}</span
    >
</template>
<style scoped>
.reminder-time {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin-inline-end: 5px;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-muted);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}
.reminder-time .zj-icon {
    inline-size: 13px;
    block-size: 13px;
}
</style>
