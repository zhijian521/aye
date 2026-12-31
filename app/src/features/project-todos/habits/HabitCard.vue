<script setup lang="ts">
import PlanPanel from './PlanPanel.vue'
import ReminderTime from '../../../shared/ReminderTime.vue'
import { activeLocale, formatDateKey, t } from '../../../localization'
import { CheckIcon, CalendarCheckIcon } from '../../../ui/icons'
import { computed, nextTick, ref, watch } from 'vue'

import { Button, Disclosure, ProgressIndicator, StatusBadge, TextareaField } from '../../../ui'
import { localDate, offsetDay, weekdayIndex } from '../../../shared/calendar-date'
import { planned, reflectionLimit } from './habit-plan'
import { habitAmount, habitPeriodLabel, progressFor } from './habits'
import type { Habit } from './habits'

const props = defineProps<{
    habit: Habit
    now: Date
    busy: boolean
    preview?: boolean
}>()
const draft = defineModel<string>('draft', { required: true })
const panel = ref<HTMLElement>()
const emit = defineEmits<{ record: [amount?: number, activity?: string]; removeRecord: [id: string] }>()
const progress = computed(() => progressFor(props.habit, props.now))
const target = computed(() => habitAmount(props.habit.unit, props.habit.target))
const activity = defineModel<string>('activity')
const expanded = ref(true)
watch(
    () => props.habit.id,
    () => {
        visibleCount.value = pageSize
        expanded.value = true
        activity.value = undefined
        panel.value?.scrollTo(0, 0)
    },
)
watch(
    () => props.habit.plan.activities,
    (list) => {
        if (activity.value && !list?.includes(activity.value)) activity.value = undefined
    },
)
const achieved = computed(() => !props.habit.paused && progress.value >= props.habit.target)

const weekdayFormat = computed(
    () => new Intl.DateTimeFormat(activeLocale.value, { weekday: 'narrow', timeZone: 'UTC' }),
)
const week = computed(() => {
    const date = localDate(props.now)
    const start = -weekdayIndex(date)
    const done = new Set(props.habit.records.map((r) => r.date))
    return Array.from({ length: 7 }, (_, index) => {
        const key = offsetDay(date, start + index)
        return {
            key,
            weekday: weekdayFormat.value.format(Date.parse(key)),
            today: key === date,
            done: done.has(key),
            scheduled: planned(props.habit.plan, key),
        }
    })
})
const quick = computed(() => Math.min(20, Math.max(1, props.habit.target - progress.value)))
const pageSize = 30
const visibleCount = ref(pageSize)
const history = ref<HTMLUListElement>()
async function showMore() {
    const first = visibleCount.value
    visibleCount.value += pageSize
    await nextTick()
    history.value?.children[first]?.querySelector('button')?.focus()
}

function remove(event: MouseEvent, id: string) {
    if (props.busy) return
    const button = event.currentTarget as HTMLButtonElement
    button.closest('details')?.querySelector('summary')?.focus({ preventScroll: true })
    emit('removeRecord', id)
}
</script>

<template>
    <PlanPanel
        as="article"
        class="habit-card"
        :aria-label="habit.title"
        :label="t('habits.quick')"
        :icon="CalendarCheckIcon"
    >
        <template #actions>
            <ReminderTime v-if="!habit.paused && !habit.plan.archived" habit :id="habit.id" />
            <StatusBadge v-if="achieved && !habit.plan.archived" tone="success" dot>{{
                t('habits.achieved')
            }}</StatusBadge>
        </template>
        <div ref="panel" class="record-body">
            <div class="habit-progress">
                <div class="habit-readout">
                    <span>{{ t('habits.goal', { period: habitPeriodLabel(habit.period), amount: target }) }}</span>
                    <span v-if="habit.plan.archived">{{ t('habits.archived') }}</span>
                    <span v-else-if="habit.paused">{{ t('habits.paused') }}</span>
                    <span v-else-if="!achieved">{{
                        t('habits.remaining', { amount: habitAmount(habit.unit, habit.target - progress) })
                    }}</span>
                </div>
                <ProgressIndicator
                    :percent="(progress / habit.target) * 100"
                    :label="t('habits.progress', { title: habit.title })"
                    :value-text="`${progress} / ${target}`"
                />
            </div>
            <div class="week" :aria-label="t('habits.weekView')">
                <div
                    v-for="day in week"
                    :key="day.key"
                    :class="{ today: day.today, done: day.done, scheduled: day.scheduled }"
                    :title="formatDateKey(day.key)"
                >
                    {{ day.weekday
                    }}<span
                        :aria-label="
                            day.done ? formatDateKey(day.key) + ' · ' + t('habits.checkedIn') : formatDateKey(day.key)
                        "
                        ><CheckIcon class="zj-icon" v-if="day.done" /><template v-else>{{
                            Number(day.key.slice(-2))
                        }}</template></span
                    >
                </div>
            </div>
            <template v-if="!preview && !habit.paused && !habit.plan.archived">
                <div
                    v-if="habit.plan.activities?.length"
                    class="activities"
                    role="group"
                    :aria-label="t('habits.activities')"
                >
                    <button
                        v-for="name in habit.plan.activities"
                        :key="name"
                        type="button"
                        :aria-pressed="activity === name"
                        @click="activity = activity === name ? undefined : name"
                    >
                        {{ name }}
                    </button>
                </div>
                <div class="reflection">
                    <TextareaField
                        v-model="draft"
                        :rows="2"
                        :maxlength="reflectionLimit"
                        :label="t('habits.reflectionLabel')"
                        :placeholder="t('habits.reflectionHint')"
                    />
                </div>
                <div class="record-actions">
                    <Button
                        v-if="habit.unit === 'times'"
                        variant="primary"
                        :aria-disabled="busy"
                        :aria-label="t('habits.recordOneLabel', { title: habit.title })"
                        @click="emit('record', undefined, activity)"
                    >
                        <template #icon><CheckIcon class="zj-icon" /></template
                        >{{ t(week.some((day) => day.today && day.done) ? 'habits.again' : 'habits.checkIn') }}
                    </Button>
                    <template v-else>
                        <Button
                            v-if="!achieved"
                            variant="primary"
                            :aria-disabled="busy"
                            @click="emit('record', quick, activity)"
                            >{{ t('habits.quickMinutes', { amount: quick }) }}</Button
                        >
                        <Button
                            :variant="achieved ? 'primary' : 'secondary'"
                            :aria-label="t('habits.recordDurationLabel', { title: habit.title })"
                            :aria-disabled="busy"
                            @click="emit('record', undefined, activity)"
                            >{{ t(achieved ? 'habits.recordDuration' : 'habits.otherMinutes') }}</Button
                        >
                    </template>
                </div>
            </template>
            <Disclosure
                v-if="!preview"
                v-model:open="expanded"
                class="habit-history"
                :summary="t('habits.history', { count: habit.records.length })"
            >
                <p v-if="!habit.records.length">{{ t('habits.emptyRecords') }}</p>
                <ul v-else ref="history">
                    <li v-for="entry in habit.records.slice(0, visibleCount)" :key="entry.id">
                        <time :datetime="entry.date">{{ formatDateKey(entry.date) }}</time>
                        <span class="log-name">{{ entry.activity }}</span><span>{{
                            habitAmount(habit.unit, entry.amount)
                        }}</span>
                        <Button
                            size="sm"
                            variant="ghost"
                            :aria-disabled="busy"
                            :aria-label="
                                t('habits.removeLabel', {
                                    date: entry.date,
                                    amount: habitAmount(habit.unit, entry.amount),
                                })
                            "
                            @click="remove($event, entry.id)"
                            >{{ t('common.remove') }}</Button
                        >
                        <p class="reflection-text" v-if="entry.reflection">{{ entry.reflection }}</p>
                    </li>
                </ul>
                <Button
                    v-if="visibleCount < habit.records.length"
                    size="sm"
                    variant="ghost"
                    :aria-label="t('habits.moreLabel', { title: habit.title })"
                    @click="showMore"
                    >{{ t('habits.more') }}</Button
                >
            </Disclosure>
        </div>
    </PlanPanel>
</template>

<style scoped>
.record-body {
    display: grid;
    align-content: start;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 14px 11px 4px 1px;
    margin-inline: -1px -11px;
    min-block-size: 0;
}
.reflection :deep(.zj-field-label) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    clip-path: inset(50%);
    overflow: hidden;
}
.reflection :deep(textarea) {
    resize: none;
    padding: 9px 12px;
    line-height: 1.5;
}
.habit-readout,
.activities,
.record-actions,
.week {
    display: flex;
    align-items: center;
    gap: 8px;
}
.habit-readout,
.week {
    justify-content: space-between;
}
.habit-progress {
    display: grid;
    gap: 8px;
}
.habit-readout,
.habit-history {
    font-size: var(--zj-text-control);
    color: var(--zj-muted);
}
.activities {
    flex-wrap: wrap;
    gap: 7px;
}
.activities button {
    color: var(--zj-ink);
    background: var(--zj-row-hover);
    font-size: var(--zj-text-control);
    border: 1px solid transparent;
    border-radius: 999px;
    padding: 6px 13px;
    overflow-wrap: anywhere;
}
.activities button:hover {
    border-color: var(--zj-border);
}
.activities button[aria-pressed='true'] {
    color: color-mix(in srgb, var(--zj-button-primary-surface) 55%, var(--zj-ink));
    border-color: currentColor;
    background: color-mix(in srgb, var(--zj-button-primary-surface) 13%, transparent);
}
.habit-history {
    padding-top: 12px;
    min-inline-size: 0;
    border-block-start: 1px solid var(--zj-border);
}
.habit-history ul {
    margin: 0;
    padding: 0;
    list-style: none;
}
.habit-history li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 9px;
    border-block-start: 1px solid var(--zj-border);
    min-height: 40px;
    padding: 5px 0;
}
.record-actions button:first-child {
    flex: 1;
}
.habit-history .log-name {
    flex: 1;
    min-width: 0;
    color: var(--zj-ink);
    overflow-wrap: anywhere;
}
.habit-history p {
    margin: 0;
    padding-block: 12px;
    text-align: center;
}
.habit-history .reflection-text {
    flex: 0 0 100%;
    padding: 0 0 5px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.6;
    text-align: start;
    color: var(--zj-ink);
    user-select: text;
}
@media (max-height: 760px) {
    .record-body {
        gap: 8px;
        padding-top: 9px;
    }
}
.week {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.week div,
.week span {
    display: grid;
    place-items: center;
    gap: clamp(3px, 2vh - 12px, 7px);
}
.week span {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    font-variant-numeric: tabular-nums;
}
.scheduled span {
    background: var(--zj-row-hover);
    color: var(--zj-ink);
}
.week .done span {
    background: var(--zj-button-primary-surface);
    color: var(--zj-button-primary-ink);
}
.today span {
    outline: 1px solid var(--zj-ink);
    outline-offset: 1px;
}
</style>
