<script setup lang="ts">
import { computed } from 'vue'
import { activeLocale, t } from '../../localization'
import { SurfacePanel, ZhijianIcons } from '../../ui'
import { clock, dateOf, shift } from './schedule'
import type { Reminders } from './reminders'

const { reminders, tasks } = defineProps<{ reminders: Reminders; tasks: number }>()
const emit = defineEmits<{ open: [tasks: boolean] }>()
const { entries, next, now, prefs } = reminders
const day = computed(() => dateOf(now.value))
const count = computed(() =>
    prefs.value.enabled ? entries.value.filter((x) => x.at && dateOf(x.at) === day.value).length : 0,
)
const upcoming = computed(() => {
    const at = next.value?.at
    if (!at || !prefs.value.enabled) return ''
    const date = dateOf(at)
    if (date === day.value) return clock(at)
    const label =
        date === shift(day.value, 1)
            ? t('reminders.tomorrow')
            : new Date(at).toLocaleDateString(activeLocale.value, { month: 'short', day: 'numeric' })
    return label + ' ' + clock(at)
})
</script>

<template>
    <SurfacePanel
        v-if="tasks || upcoming"
        variant="quiet"
        class="summary"
        as="section"
        :aria-label="t('reminders.summary')"
    >
        <div class="summary-label">{{ t('reminders.summary') }}</div>
        <div class="summary-counts">
            <button type="button" @click="emit('open', false)">
                <ZhijianIcons.AlarmClockIcon class="zj-icon" />{{ t('reminders.remaining', { count }) }}
            </button>
            <button type="button" @click="emit('open', true)">
                <ZhijianIcons.CalendarCheckIcon class="zj-icon" />{{ t('reminders.todos', { count: tasks }) }}
            </button>
        </div>
        <button v-if="upcoming && next" class="upcoming" type="button" :title="next.name" @click="emit('open', false)">
            <span>{{ t('reminders.next') }} · {{ upcoming }}</span>
            <span>{{ next.name }}</span>
        </button>
    </SurfacePanel>
</template>

<style scoped>
.summary {
    align-self: end;
    --zj-panel-padding: 7px;
    --zj-panel-quiet-background: color-mix(in srgb, var(--zj-control-on) 6%, transparent);
}
.summary-label {
    padding: 3px 6px;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.summary-counts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 3px;
}
button {
    background: transparent;
    padding: 5px 2px;
    border: 0;
    border-radius: var(--zj-control-radius-inner);
    font: inherit;
    font-size: var(--zj-text-caption);
    color: inherit;
    cursor: pointer;
    min-width: 0;
}
button:hover {
    background: var(--zj-control-track);
}
.summary-counts button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
}
.zj-icon {
    inline-size: 15px;
    block-size: 15px;
    flex: none;
}
.upcoming {
    display: grid;
    gap: 3px;
    text-align: start;
    inline-size: 100%;
    padding: 8px;
    margin-top: 4px;
    background: var(--zj-control-track);
}
.upcoming:hover {
    background: color-mix(in srgb, var(--zj-control-on) 14%, transparent);
}
.upcoming span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.upcoming span:first-child {
    color: var(--zj-muted);
    font-variant-numeric: tabular-nums;
}
.upcoming span + span {
    font-size: var(--zj-text-control);
}
</style>
