<script setup lang="ts">
import ReminderTime from '../../../shared/ReminderTime.vue'
import { formatDateKey, t } from '../../../localization'
import { CalendarIcon, PlusIcon } from '../../../ui/icons'
import { computed, nextTick, ref } from 'vue'

import { Button, Disclosure, IconButton, ProgressIndicator, StatusBadge, SurfacePanel } from '../../../ui'
import { habitAmount, habitPeriodLabel, progressFor, upcomingHabitNote } from './habits'
import type { Habit } from './habits'

const props = defineProps<{ habit: Habit; now: Date; busy: boolean; view: 'habits' | 'today' | 'upcoming' }>()
const emit = defineEmits<{ edit: []; record: []; removeRecord: [id: string] }>()
const progress = computed(() => progressFor(props.habit, props.now))
const target = computed(() => habitAmount(props.habit.unit, props.habit.target))
const outlook = computed(() =>
    props.view === 'upcoming' ? upcomingHabitNote(props.habit.period, props.now) : undefined,
)
const achieved = computed(() => !props.habit.paused && progress.value >= props.habit.target)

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
    <SurfacePanel as="article" class="habit-card" :aria-label="habit.title">
        <header class="habit-card-header">
            <div class="habit-heading">
                <h3>
                    <button
                        type="button"
                        class="habit-title"
                        aria-haspopup="dialog"
                        :aria-disabled="busy"
                        :title="t('habits.edit')"
                        @click="emit('edit')"
                    >
                        <ReminderTime v-if="!habit.paused" habit :id="habit.id" />{{ habit.title }}
                    </button>
                </h3>
                <p class="habit-goal">
                    {{ t('habits.goal', { period: habitPeriodLabel(habit.period), amount: target }) }}
                </p>
            </div>
            <StatusBadge v-if="view !== 'upcoming' && achieved" class="habit-achieved" tone="success" dot>{{
                t('habits.achieved')
            }}</StatusBadge>
        </header>
        <p v-if="outlook" class="habit-outlook">
            <CalendarIcon class="zj-icon" aria-hidden="true" />
            <span>{{ outlook }}</span>
        </p>
        <div v-if="view !== 'upcoming'" class="habit-progress-row" :class="{ 'is-achieved': achieved }">
            <div class="habit-progress">
                <div class="habit-readout">
                    <span class="habit-count"
                        ><span class="habit-amount">{{ progress }}</span> / {{ target }}</span
                    >
                    <span v-if="habit.paused">{{ t('habits.paused') }}</span>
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
            <template v-if="!habit.paused">
                <IconButton
                    v-if="habit.unit === 'times'"
                    class="habit-record"
                    :icon="PlusIcon"
                    size="sm"
                    variant="primary"
                    :label="t('habits.recordOneLabel', { title: habit.title })"
                    :title="t('habits.recordOne')"
                    :aria-disabled="busy"
                    @click="emit('record')"
                />
                <Button
                    v-else
                    class="habit-record"
                    size="sm"
                    variant="primary"
                    :aria-disabled="busy"
                    aria-haspopup="dialog"
                    :aria-label="t('habits.recordDurationLabel', { title: habit.title })"
                    @click="emit('record')"
                >
                    <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>
                    {{ t('habits.recordDuration') }}
                </Button>
            </template>
        </div>
        <Disclosure
            v-if="view === 'habits'"
            class="habit-history"
            :summary="t('habits.history', { count: habit.records.length })"
        >
            <p v-if="!habit.records.length">{{ t('habits.emptyRecords') }}</p>
            <ul v-else ref="history">
                <li v-for="entry in habit.records.slice(0, visibleCount)" :key="entry.id">
                    <time :datetime="entry.date">{{ formatDateKey(entry.date) }}</time>
                    <span>{{ habitAmount(habit.unit, entry.amount) }}</span>
                    <Button
                        size="sm"
                        variant="ghost"
                        :aria-disabled="busy"
                        :aria-label="
                            t('habits.removeLabel', { date: entry.date, amount: habitAmount(habit.unit, entry.amount) })
                        "
                        @click="remove($event, entry.id)"
                        >{{ t('common.remove') }}</Button
                    >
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
    </SurfacePanel>
</template>

<style scoped>
.habit-card {
    --zj-panel-padding: 11px 12px 10px;
    display: grid;
    align-content: start;
    gap: 8px;
    min-inline-size: 0;
}
.habit-card-header,
.habit-readout {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 3px 8px;
}
.habit-card-header {
    align-items: start;
}
.habit-heading {
    min-inline-size: 0;
}
.habit-card h3 {
    margin: 0;
    font-size: var(--zj-text-section, 15px);
    line-height: 1.35;
    font-weight: 400;
    overflow-wrap: anywhere;
}
.habit-goal,
.habit-readout,
.habit-history,
.habit-outlook {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.habit-goal {
    margin-block-start: 2px;
}
.habit-title {
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: inherit;
    text-align: start;
    overflow-wrap: anywhere;
}
.habit-title:hover:not([aria-disabled='true']),
.habit-title:focus-visible {
    text-decoration: underline;
    text-underline-offset: 3px;
}
.habit-achieved {
    flex: none;
}
.habit-progress-row {
    display: flex;
    align-items: end;
    flex-wrap: wrap;
    gap: 6px 10px;
}
.habit-progress {
    display: grid;
    gap: 4px;
    flex: 1 1 8rem;
    min-inline-size: 0;
}
.habit-readout {
    align-items: center;
    flex-wrap: wrap;
    line-height: 1.25;
}
.habit-count {
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.habit-amount {
    color: var(--zj-ink);
    font-size: var(--zj-text-heading, 18px);
}
.habit-progress-row.is-achieved {
    --zj-progress-fill: var(--zj-status-success-ink, #28513a);
}
.habit-record {
    --zj-icon-size: 13px;
    flex: none;
    margin-inline-start: auto;
}
.habit-outlook {
    display: flex;
    align-items: start;
    gap: 6px;
    padding-block-start: 6px;
    border-block-start: 1px solid var(--zj-border);
}
.habit-outlook .zj-icon {
    --zj-icon-size: 14px;
    flex: none;
}
.habit-history {
    min-inline-size: 0;
    border-block-start: 1px solid var(--zj-border);
}
.habit-history p {
    margin: 0;
}
.habit-history ul {
    max-block-size: 12rem;
    overflow: auto;
    margin: 0;
    padding-inline-start: 0;
    list-style: none;
}
.habit-history li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    border-block-start: 1px solid var(--zj-border);
}
.habit-history li button {
    margin-inline-start: auto;
}
</style>
