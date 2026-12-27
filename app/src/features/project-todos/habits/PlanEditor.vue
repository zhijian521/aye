<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, toRaw, useId, watch } from 'vue'
import type { Habit, HabitPlan, HabitPeriod, HabitUnit } from '../../../contracts/habits'
import { activeLocale, t } from '../../../localization'
import { datePickerLabels } from '../../../localization/date-picker'
import { reminderKey } from '../../../shared/reminders'
import ReminderField from '../../../shared/ReminderField.vue'
import {
    Button,
    Checkbox,
    ConfirmDialog,
    DateTimeField,
    Dialog,
    Disclosure,
    InlineNotice,
    SelectField,
    TextField,
} from '../../../ui'
import { createProjectTodoId } from '../local-project-todos'
import { localDate } from '../task-planning'
import type { HabitSync } from './habit-sync'
import { planMarkdown, weekdays } from './plan-template'
import { habitPeriods, habitUnits, habitPeriodLabel, habitUnitLabel } from './habits'
import { validActivities, validPlan, weekOrder, type PlanLibrary } from './habit-plan'
import { usePlanNote } from './plan-note'

const props = defineProps<{
    sync: HabitSync
    library: PlanLibrary
    original?: Habit
    noteId?: string
}>()
const emit = defineEmits<{ saved: [id: string]; removed: [] }>()
const open = defineModel<boolean>('open', { required: true })
const form = useId()
const reminders = inject(reminderKey, undefined)
const original = props.original?.plan
const title = ref(
    props.original?.title ?? props.library.notes.find((n) => n.id === props.noteId)?.title.slice(0, 80) ?? '',
)
const paused = ref(props.original?.paused ?? false)
const removing = ref(false)
const removalError = ref('')
const plan = ref<HabitPlan>(
    original
        ? structuredClone(toRaw(original))
        : {
              start: localDate(),
              weeks: 0,
              weekdays: [...weekOrder],
              noteId: props.noteId ?? '',
              sections: Array(7).fill(''),
              activities: [],
              pinned: false,
              archived: false,
          },
)
const weeks = ref(plan.value.weeks ? String(plan.value.weeks) : '')
const period = ref<HabitPeriod>(props.original?.period ?? 'week')
const unit = ref<HabitUnit>(props.original?.unit ?? 'times')
const target = ref(String(props.original?.target ?? 3))
const prior = props.original ? (reminders?.time('habit', props.original.id) ?? '') : ''
const reminder = ref(prior)
const busy = ref(false)
const error = ref('')
let disposed = false
onBeforeUnmount(() => {
    disposed = true
})
const { note, content } = usePlanNote(
    () => props.library,
    () => plan.value.noteId,
)
watch(
    () => plan.value.noteId,
    () => {
        plan.value.sections = Array(7).fill('')
    },
)
const days = computed(weekdays)
const periods = computed(() => habitPeriods.map((value) => ({ value, label: habitPeriodLabel(value) })))
const units = computed(() => habitUnits.map((value) => ({ value, label: habitUnitLabel(value) })))
const notes = computed(() => [
    { value: '', label: t('habits.autoNote') },
    ...(plan.value.noteId && !note.value ? [{ value: plan.value.noteId, label: t('habits.noteMissing') }] : []),
    ...props.library.notes.map((n) => ({ value: n.id, label: n.title || t('notes.untitled') })),
])
const chapters = computed(() => [
    { value: '', label: t('habits.beginning') },
    ...(content.value?.sections.map((s) => ({ value: s.key, label: s.title })) ?? []),
])
const activityText = ref(original ? (original.activities ?? []).join(', ') : undefined)
const suggested = computed(() => {
    const name = title.value
    if (/健身|锻炼|运动|力量训练|workout|fitness|exercise/i.test(name)) return t('habits.exerciseTypes')
    if (/家务|打扫|整理|cleaning|chores/i.test(name)) return t('habits.choreTypes')
    if (/学习|英语|阅读|读书|study|learn|reading/i.test(name)) return t('habits.studyTypes')
    return ''
})
function toggle<T>(list: T[], item: T) {
    const index = list.indexOf(item)
    if (index < 0) list.push(item)
    else list.splice(index, 1)
}
async function save() {
    if (busy.value) return
    error.value = ''
    const data = structuredClone(toRaw(plan.value))
    if (!title.value.trim()) return
    data.activities = [
        ...new Set(
            (activityText.value ?? suggested.value)
                .split(/[,，、]/)
                .map((name) => name.trim())
                .filter(Boolean),
        ),
    ]
    if (!validActivities(data.activities)) {
        error.value = t('habits.invalidActivities')
        return
    }
    data.weeks = Number(weeks.value)
    data.weekdays = weekOrder.filter((day) => data.weekdays.includes(day))
    if (!data.weekdays.length) {
        error.value = t('habits.selectDays')
        return
    }
    if (!validPlan(data) || !/^\d{0,3}$/.test(weeks.value)) {
        error.value = t('habits.invalidPlan')
        return
    }
    if (!/^\d{1,4}$/.test(target.value) || !Number(target.value)) {
        error.value = t('habits.invalidTarget')
        return
    }
    const old = props.original
    const id = old?.id ?? createProjectTodoId()
    const goal = {
        title: title.value.trim(),
        period: period.value,
        unit: unit.value,
        target: Number(target.value),
        paused: paused.value,
        plan: data,
    }
    const time = reminder.value
    const session = props.sync.session.value
    busy.value = true
    try {
        if (!data.noteId) {
            const valid = () => !disposed && session === props.sync.session.value
            data.noteId = await props.library.create(goal.title, planMarkdown(goal), valid)
            if (!valid()) return
            plan.value.noteId = data.noteId
        }
        const result = await props.sync.change(
            old ? { type: 'edit', id, goal, baseline: old } : { type: 'create', id, goal },
        )
        if (disposed || session !== props.sync.session.value) return
        if (result.conflict) {
            error.value = result.conflict
            return
        }
        if (reminders && time !== prior) {
            try {
                await reminders.link('habit', id, time, prior)
            } catch {
                if (!disposed) reminders.reportFailure()
            }
        }
        if (!disposed && session === props.sync.session.value) {
            open.value = false
            emit('saved', id)
        }
    } catch (cause) {
        error.value = cause instanceof Error ? cause.message : t('habits.localSaveError')
    } finally {
        busy.value = false
    }
}
function requestRemoval() {
    removalError.value = ''
    removing.value = true
}
async function remove() {
    if (!props.original || busy.value) return
    busy.value = true
    removalError.value = ''
    const session = props.sync.session.value
    try {
        const result = await props.sync.change({ type: 'delete', id: props.original.id })
        if (disposed || session !== props.sync.session.value) return
        if (result.conflict) {
            removalError.value = result.conflict
            return
        }
        removing.value = false
        open.value = false
        emit('removed')
    } catch (cause) {
        removalError.value = cause instanceof Error ? cause.message : t('habits.localSaveError')
    } finally {
        busy.value = false
    }
}
</script>
<template>
    <Dialog
        v-model:open="open"
        :title="t(original ? 'habits.editPlan' : 'habits.newPlan')"
        :close-label="t('common.closeDialog')"
        size="lg"
        :dismissible="!busy"
    >
        <form class="plan-form" :id="form" @submit.prevent="save" @keydown.ctrl.enter.prevent="save" :inert="busy">
            <div class="wide">
                <TextField v-model="title" maxlength="80" autofocus required :label="t('habits.planTitle')" />
            </div>
            <div class="pair">
                <SelectField v-model="period" :disabled="!!original" :options="periods" :label="t('habits.period')" />
                <SelectField v-model="unit" :disabled="!!original" :options="units" :label="t('habits.unit')" />
            </div>
            <div class="pair">
                <TextField
                    v-model="target"
                    required
                    inputmode="numeric"
                    maxlength="4"
                    :label="t('habits.target', { unit: habitUnitLabel(unit) })"
                />
                <TextField
                    v-model="weeks"
                    inputmode="numeric"
                    maxlength="3"
                    :label="t('habits.weeks')"
                    :placeholder="t('habits.unlimited')"
                />
            </div>
            <DateTimeField
                v-model="plan.start"
                :label="t('habits.starts')"
                :picker-label="t('datePicker.choose', { label: t('habits.starts') })"
                :picker-locale="activeLocale"
                :picker-labels="datePickerLabels"
            />
            <ReminderField v-model="reminder" habit scheduled fill />
            <div class="days wide" role="group" :aria-label="t('habits.schedule')">
                <button
                    v-for="day in days"
                    :key="day.value"
                    type="button"
                    :aria-pressed="plan.weekdays.includes(day.value)"
                    @click="toggle(plan.weekdays, day.value)"
                >
                    {{ day.label }}
                </button>
            </div>
            <div class="wide">
                <TextField
                    :model-value="activityText ?? suggested"
                    @update:model-value="activityText = $event"
                    :label="t('habits.activities')"
                    :placeholder="t('habits.activityExample')"
                />
            </div>
            <div class="wide">
                <SelectField v-model="plan.noteId" truncate :options="notes" :label="t('habits.note')" />
            </div>
            <Disclosure v-if="chapters.length > 1" class="wide" :summary="t('habits.chapterJump')">
                <div class="chapters">
                    <SelectField
                        v-for="day in days.filter((d) => plan.weekdays.includes(d.value))"
                        :key="day.value"
                        :label="day.label"
                        truncate
                        :options="chapters"
                        :model-value="
                            chapters.some((c) => c.value === plan.sections[day.value]) ? plan.sections[day.value] : ''
                        "
                        @update:model-value="plan.sections[day.value] = $event"
                    />
                </div>
            </Disclosure>
            <div class="wide flags">
                <Checkbox v-if="original" v-model="paused" :label="t('habits.pause')" />
                <Checkbox v-model="plan.pinned" :label="t('habits.pinned')" />
                <Checkbox v-if="original" v-model="plan.archived" :label="t('habits.archive')" />
            </div>
            <InlineNotice v-if="error" class="wide" role="alert" tone="warning">{{ error }}</InlineNotice>
        </form>
        <template #footer>
            <div class="editor-actions">
                <Button
                    v-if="original"
                    class="remove"
                    variant="ghost"
                    aria-haspopup="dialog"
                    :disabled="busy"
                    @click="requestRemoval"
                    >{{ t('habits.delete') }}</Button
                >
                <Button :disabled="busy" @click="open = false">{{ t('common.cancel') }}</Button>
                <Button variant="primary" type="submit" :form="form" :disabled="busy || !title.trim()">{{
                    t('common.save')
                }}</Button>
            </div></template
        >
    </Dialog>
    <ConfirmDialog
        v-if="props.original"
        v-model:open="removing"
        :close-label="t('common.closeDialog')"
        :cancel-label="t('common.cancel')"
        :title="t('habits.delete')"
        :confirm-label="t('common.confirmDelete')"
        :description="t('habits.deleteDescription', { title: props.original.title })"
        :error="removalError"
        :busy="busy"
        @confirm="remove"
    />
</template>
<style scoped>
.flags {
    display: flex;
    align-items: center;
    gap: 22px;
}
.remove {
    margin-inline-end: auto;
    color: var(--zj-status-danger-ink);
}

.plan-form,
.pair,
.chapters {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 16px;
    align-items: start;
}
.plan-form {
    padding-inline: var(--zj-dialog-form-inset, 24px);
    font-size: var(--zj-text-control);
}
.editor-actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
}
.pair {
    gap: 10px;
}
.wide {
    grid-column: 1/-1;
}
.days {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 6px;
}
.days button {
    color: var(--zj-muted);
    border: 1px solid var(--zj-border);
    border-radius: var(--zj-radius);
    background: transparent;
    padding: 8px 0;
}
.days button:hover {
    background: var(--zj-row-hover);
}
.days button[aria-pressed='true'] {
    color: var(--zj-button-primary-ink);
    background: var(--zj-button-primary-surface);
}
.chapters {
    padding: 10px;
    max-block-size: 175px;
    overflow: auto;
}
.plan-form :deep(.zj-field) {
    min-inline-size: 0;
}
.plan-form :deep(details) {
    border-bottom: 1px solid var(--zj-border);
    padding-bottom: 6px;
}
</style>
