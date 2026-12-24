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
const quickable = computed(() => !props.habit && (!props.date || props.date <= today()))
</script>
<template>
    <div class="reminder-field">
        <!-- 右上角在「设置提醒」与「取消提醒」之间切换，位置固定；下方内容展开或收起。 -->
        <div class="reminder-head">
            <Button v-if="!value" variant="ghost" size="sm" :disabled="disabled" @click="enable">
                <template #icon><ZhijianIcons.AlarmClockIcon class="zj-icon" /></template
                >{{ t(habit ? 'reminders.daily' : 'reminders.set') }}
            </Button>
            <IconButton
                v-else
                :label="t('reminders.clear')"
                :icon="ZhijianIcons.CloseIcon"
                :disabled="disabled"
                variant="ghost"
                size="sm"
                @click="value = ''"
            />
        </div>
        <div class="reminder-body" :class="{ 'is-open': value }" :inert="value ? undefined : true">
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
            <div v-if="quickable" class="reminder-quick">
                <Button
                    v-for="minutes in [15, 30, 60]"
                    :key="minutes"
                    size="sm"
                    :disabled="disabled"
                    @click="quick(minutes)"
                    >{{ t('reminders.after', { minutes }) }}</Button
                >
            </div>
        </div>
    </div>
</template>
<style scoped>
.reminder-field {
    display: grid;
    gap: 6px;
}
.reminder-head {
    display: flex;
    justify-content: flex-end;
    min-block-size: 26px;
}
.reminder-body {
    display: grid;
    justify-items: center;
    gap: 7px;
}
.reminder-body:not(.is-open) {
    display: none;
}
.reminder-time {
    inline-size: min(11rem, 100%);
}
.reminder-quick {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 7px;
}
/* 与 Disclosure 相同的做法：高度在 0 与 auto 之间过渡，弹窗随之平滑改变高度。 */
@media (prefers-reduced-motion: no-preference) {
    @supports (interpolate-size: allow-keywords) {
        .reminder-body,
        .reminder-body:not(.is-open) {
            display: grid;
            interpolate-size: allow-keywords;
            block-size: 0;
            overflow: clip;
            opacity: 0;
            transition:
                block-size var(--zj-motion-enter, 180ms) ease-out,
                opacity var(--zj-motion-fast, 140ms);
        }
        .reminder-body.is-open {
            block-size: auto;
            opacity: 1;
        }
    }
}
</style>
