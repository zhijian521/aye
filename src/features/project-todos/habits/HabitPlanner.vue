<script setup lang="ts">
import { reminderKey } from '../../../shared/reminders'
import ReminderField from '../../../shared/ReminderField.vue'
import { createProjectTodoId } from '../local-project-todos'
import { t } from '../../../localization'
import { computed, inject, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import {
    Button,
    Checkbox,
    ConfirmDialog,
    Dialog,
    EmptyState,
    InlineNotice,
    LoadingState,
    SelectField,
    TextField,
} from '../../../ui'
import TodoCardGrid from '../TodoCardGrid.vue'
import HabitCard from './HabitCard.vue'
import { habitPeriods, habitUnits, habitPeriodLabel, habitUnitLabel } from './habits'
import type { Habit, HabitGoal } from './habits'
import type { HabitChange } from './local-habits'
import type { HabitSync } from './habit-sync'

const props = defineProps<{ view: 'habits' | 'today' | 'upcoming' | null; sync: HabitSync }>()
const emit = defineEmits<{ returnFocus: []; saved: [text: string]; failed: [text: string] }>()
const planner = useTemplateRef<HTMLElement>('planner')
const periods = computed(() => habitPeriods.map((value) => ({ value, label: habitPeriodLabel(value) })))
const units = computed(() => habitUnits.map((value) => ({ value, label: habitUnitLabel(value) })))
const { habits, loading } = props.sync
const reminders = inject(reminderKey, undefined)
const reminder = ref('')
const busy = ref(false)
const loadError = computed(() => (!props.sync.session.value ? props.sync.error.value : ''))
const now = ref(new Date())
const open = ref(false)
const edit = ref<
    | { kind: 'goal'; original?: { id: string; goal: HabitGoal; reminder: string }; goal: HabitGoal }
    | { kind: 'record'; habit: Habit }
>()
const quantity = ref('')
const dialogError = ref('')
const removalOpen = ref(false)
const removalError = ref('')
const removalTarget = computed(() => (edit.value?.kind === 'goal' ? edit.value.original : undefined))
const managing = computed(() => props.view === 'habits')
const upcoming = computed(() => props.view === 'upcoming')
const canCreate = computed(() => managing.value && !loading.value && !loadError.value && !busy.value)
function createGoal() {
    if (canCreate.value) showGoal()
}
defineExpose({ canCreate, createGoal })
const visibleHabits = computed(() =>
    managing.value
        ? [...habits.value].sort((a, b) => Number(a.paused) - Number(b.paused))
        : habits.value.filter((habit) => !habit.paused),
)
const heading = computed(() => (upcoming.value ? t('habits.upcoming') : t('habits.today')))
const dialogTitle = computed(() =>
    edit.value?.kind === 'record'
        ? t('habits.recordDuration')
        : edit.value?.original
          ? t('habits.edit')
          : t('habits.add'),
)
let timer: ReturnType<typeof setInterval>
watch(props.sync.session, () => {
    removalOpen.value = false
    open.value = false
    edit.value = undefined
})

watch(open, async (isOpen) => {
    const draft = edit.value
    const id = draft?.kind === 'goal' ? draft.original?.id : undefined
    if (isOpen || !id || visibleHabits.value.some((habit) => habit.id === id)) return
    // The title that opened the dialog may have disappeared from a date-based view.
    await nextTick()
    if (open.value) return
    const nextTitle = planner.value?.querySelector<HTMLButtonElement>('.habit-title')
    if (nextTitle) nextTitle.focus()
    else emit('returnFocus')
})

function refreshDate() {
    now.value = new Date()
}

function refreshOnFocus() {
    refreshDate()
}

onMounted(() => {
    timer = setInterval(refreshDate, 30_000)
    window.addEventListener('focus', refreshOnFocus)
})
onUnmounted(() => {
    clearInterval(timer)
    window.removeEventListener('focus', refreshOnFocus)
})

function showGoal(habit?: Habit) {
    if (busy.value) return
    const { title = '', period = 'week', unit = 'times', target = 0, paused = false } = habit ?? {}
    reminder.value = habit && reminders ? reminders.time('habit', habit.id) : ''
    const goal = { title, period, unit, target, paused }
    edit.value = {
        kind: 'goal',
        goal,
        ...(habit && { original: { id: habit.id, goal: { ...goal }, reminder: reminder.value } }),
    }
    showDialog(target ? String(target) : '')
}

function showDialog(value: string) {
    dialogError.value = ''
    quantity.value = value
    open.value = true
}

function message(cause: unknown) {
    return cause instanceof Error ? cause.message : t('habits.localSaveError')
}

async function update(change: HabitChange, confirmation: string) {
    if (busy.value) return false
    const session = props.sync.session.value
    const error = removalOpen.value ? removalError : open.value ? dialogError : undefined
    if (error) error.value = ''
    function reportError(text: string) {
        if (error) error.value = text
        else emit('failed', text)
    }
    busy.value = true
    try {
        const result = await props.sync.change(change)
        if (session !== props.sync.session.value) return false
        refreshDate()
        if (result.conflict) {
            reportError(result.conflict)
            return false
        }
        emit('saved', confirmation)
        return true
    } catch (cause) {
        if (session === props.sync.session.value) reportError(message(cause))
        return false
    } finally {
        busy.value = false
    }
}

function record(habit: Habit) {
    if (busy.value) return
    if (habit.unit === 'times')
        void update({ type: 'record', id: habit.id, amount: 1 }, t('habits.recordedTimes', { title: habit.title }))
    else {
        edit.value = { kind: 'record', habit }
        showDialog('')
    }
}

function requestRemoval() {
    removalError.value = ''
    removalOpen.value = true
}

async function removeHabit() {
    const target = removalTarget.value
    const session = props.sync.session.value
    if (!target || !(await update({ type: 'delete', id: target.id }, t('habits.deleted')))) return
    removalOpen.value = false
    // Let the nested dialog close before returning focus to the list.
    await nextTick()
    if (session === props.sync.session.value) open.value = false
}

async function submit() {
    const draft = edit.value
    if (!draft || busy.value) return
    const amount = Number(quantity.value)
    const max = draft.kind === 'record' ? 1440 : 9999
    if (!/^\d+$/.test(quantity.value) || amount < 1 || amount > max) {
        dialogError.value = t('habits.invalidAmount', { max })
        return
    }
    if (draft.kind === 'record') {
        if (
            await update(
                { type: 'record', id: draft.habit.id, amount },
                t('habits.recordedMinutes', { title: draft.habit.title, amount }, amount),
            )
        )
            open.value = false
        return
    }
    const goal = { ...draft.goal, target: amount }
    const { original } = draft
    const id = original?.id || createProjectTodoId()
    const requested = reminder.value
    const saved = await update(
        original ? { type: 'edit', id: original.id, baseline: original.goal, goal } : { type: 'create', id, goal },
        t('habits.saved'),
    )
    if (!saved) return
    if (reminders && requested !== (original?.reminder ?? '')) {
        try {
            await reminders.link('habit', id, requested, original?.reminder)
        } catch {
            reminders.reportFailure()
        }
    }
    open.value = false
}
</script>

<template>
    <section
        v-if="view && (managing || visibleHabits.length || loadError)"
        ref="planner"
        class="habit-planner"
        :aria-label="managing ? t('habits.goals') : heading"
    >
        <h2 v-if="!managing" class="habit-heading">{{ heading }}</h2>
        <LoadingState v-if="loading" :label="t('habits.loading')" />
        <InlineNotice v-else-if="loadError" role="alert" tone="warning">
            {{ loadError }}
            <template #actions
                ><Button size="sm" @click="sync.refresh()">{{ t('common.reload') }}</Button></template
            >
        </InlineNotice>
        <EmptyState v-else-if="!visibleHabits.length" :title="t('habits.empty')" />
        <TodoCardGrid v-else class="habit-grid">
            <HabitCard
                v-for="habit in visibleHabits"
                :key="habit.id"
                :habit="habit"
                :now="now"
                :busy="busy"
                :view="view"
                @edit="showGoal(habit)"
                @record="record(habit)"
                @remove-record="
                    (id) => update({ type: 'remove-record', id: habit.id, recordId: id }, t('habits.removedRecord'))
                "
            />
        </TodoCardGrid>
    </section>

    <Dialog
        :close-label="t('common.closeDialog')"
        v-if="edit"
        v-model:open="open"
        :title="dialogTitle"
        :description="edit.kind === 'record' ? edit.habit.title : undefined"
        :dismissible="!busy"
    >
        <form class="habit-form" @submit.prevent="submit">
            <template v-if="edit.kind === 'goal'">
                <TextField v-model="edit.goal.title" :label="t('habits.name')" maxlength="80" autofocus required />
                <div v-if="!edit.original" class="habit-goal-fields">
                    <SelectField v-model="edit.goal.period" :label="t('habits.period')" :options="periods" />
                    <SelectField v-model="edit.goal.unit" :label="t('habits.unit')" :options="units" />
                </div>
                <TextField
                    v-model="quantity"
                    :label="t('habits.target', { unit: habitUnitLabel(edit.goal.unit) })"
                    inputmode="numeric"
                    maxlength="4"
                    required
                />
                <ReminderField v-if="reminders" v-model="reminder" habit :disabled="busy" />
                <Checkbox v-if="edit.original" v-model="edit.goal.paused" :label="t('habits.pause')" />
            </template>
            <TextField
                v-else
                v-model="quantity"
                :label="t('habits.actualMinutes')"
                inputmode="numeric"
                maxlength="4"
                autofocus
                required
            />
            <InlineNotice v-if="dialogError" role="alert" tone="warning">{{ dialogError }}</InlineNotice>
            <div class="habit-form-actions">
                <Button
                    v-if="removalTarget"
                    class="habit-remove-action"
                    size="sm"
                    variant="ghost"
                    aria-haspopup="dialog"
                    :disabled="busy"
                    @click="requestRemoval"
                    >{{ t('habits.delete') }}</Button
                >
                <Button class="habit-cancel-action" size="sm" :disabled="busy" @click="open = false">{{
                    t('common.cancel')
                }}</Button>
                <Button size="sm" variant="primary" type="submit" :aria-disabled="busy">{{
                    edit.kind === 'record' ? t('habits.saveRecord') : t('habits.saveHabit')
                }}</Button>
            </div>
        </form>
    </Dialog>
    <ConfirmDialog
        :close-label="t('common.closeDialog')"
        :cancel-label="t('common.cancel')"
        v-if="removalTarget"
        v-model:open="removalOpen"
        :title="t('habits.delete')"
        :confirm-label="t('common.confirmDelete')"
        :description="t('habits.deleteDescription', { title: removalTarget.goal.title })"
        :error="removalError"
        :busy="busy"
        @confirm="removeHabit"
    />
</template>

<style scoped>
.habit-planner {
    display: grid;
    align-content: start;
    gap: 12px;
    min-inline-size: 0;
}
.habit-heading {
    margin: 0;
    font-size: var(--zj-text-subtitle, 16px);
    font-weight: 400;
}
.habit-grid {
    --todo-card-min: 16rem;
    align-items: start;
}
.habit-form {
    display: grid;
    gap: 12px;
}
.habit-goal-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
}
.habit-form-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
.habit-remove-action {
    color: var(--zj-status-danger-ink);
}
.habit-cancel-action {
    margin-inline-start: auto;
}
</style>
