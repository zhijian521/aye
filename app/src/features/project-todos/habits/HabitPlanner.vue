<script setup lang="ts">
import { dismissMessageLabel, formatDateKey, t } from '../../../localization'
import { computed, nextTick, shallowRef, ref, useId, useTemplateRef, watch } from 'vue'

import { localDate, useTaskClock } from '../task-planning'
import { planned, planWeek, type PlanLibrary } from './habit-plan'
import PlanEditor from './PlanEditor.vue'
import PlanBanner from './PlanBanner.vue'
import PlanReading from './PlanReading.vue'
import {
    MessageHost,
    PageHeading,
    ZhijianIcons as I,
    type MessageQueue,
    Button,
    Dialog,
    EmptyState,
    InlineNotice,
    LoadingState,
    SurfacePanel,
    TextField,
} from '../../../ui'
import HabitCard from './HabitCard.vue'
import { progressFor, habitUnitLabel, weeklyTotals } from './habits'
import type { Habit } from './habits'
import type { HabitChange } from './local-habits'
import type { HabitSync } from './habit-sync'

const props = defineProps<{
    sync: HabitSync
    messages: MessageQueue
    library: PlanLibrary
    entry?: { id?: string; date?: string; noteId?: string; create?: boolean }
    openExternal?: (url: string) => Promise<void>
}>()
const { habits, loading } = props.sync
const busy = ref(false)
const loadError = computed(() => (!props.sync.session.value ? props.sync.error.value : ''))
const now = useTaskClock()
const open = ref(false)
const recording = shallowRef<Habit>()
const quantity = ref('')
const formId = useId()
const dialogError = ref('')
const selectedActivity = ref<string>()
const recordingActivity = ref<string>()
const drafts = ref(new Map<string, string>())
function editDraft(id: string, text: string) {
    if (text) drafts.value.set(id, text)
    else drafts.value.delete(id)
}
const selected = ref(props.entry?.id ?? '')
const previewDate = ref(props.entry?.date)
const today = computed(() => localDate(now.value))
const day = computed(() => previewDate.value || today.value)
const preview = computed(() => !!current.value && day.value !== today.value)
const planOpen = ref(!!props.entry?.noteId)
const seed = shallowRef<Habit>()
const seedNote = ref(props.entry?.noteId)
const root = useTemplateRef<HTMLElement>('root')
const scroller = useTemplateRef<HTMLElement>('scroller')
const plans = computed(() =>
    habits.value
        .filter((h) => h.plan)
        .sort(
            (a, b) =>
                Number(a.plan.archived) - Number(b.plan.archived) || Number(b.plan.pinned) - Number(a.plan.pinned),
        ),
)
const current = computed(() => plans.value.find((h) => h.id === selected.value) ?? plans.value[0])
const plan = computed(() => current.value?.plan)
const canCreate = computed(() => !loading.value && !loadError.value && !busy.value)
if (props.entry?.create) {
    if (canCreate.value) editPlan()
    else if (loading.value)
        watch(
            loading,
            () => {
                if (canCreate.value) editPlan()
            },
            { once: true },
        )
}
const weeks = computed(() => weeklyTotals(current.value?.records ?? [], now.value))
const stats = computed(() => {
    const h = current.value
    if (!h) return []
    const entries = h.records.filter((entry) => entry.date <= today.value)
    const unit = habitUnitLabel(h.unit)
    return [
        {
            label: t('habits.daysLogged'),
            value: new Set(entries.map((entry) => entry.date)).size,
            unit: t('habits.days'),
        },
        { label: t('habits.total'), value: entries.reduce((sum, entry) => sum + entry.amount, 0), unit },
        { label: t(`habits.cycle.${h.period}`), value: progressFor(h, now.value), unit: '/ ' + h.target + ' ' + unit },
    ]
})
const weekText = computed(() => {
    const p = plan.value
    if (!p) return ''
    if (p.archived) return t('habits.archived')
    if (current.value?.paused) return t('habits.paused')
    const week = planWeek(p, today.value)
    if (week < 1) return t('habits.startsOn', { date: formatDateKey(p.start) })
    if (p.weeks && week > p.weeks) return t('habits.ended')
    return [
        p.weeks ? t('habits.ofWeeks', { week, total: p.weeks }) : t('habits.week', { week }),
        !planned(p, today.value) ? t('habits.rest') : '',
    ]
        .filter(Boolean)
        .join(' · ')
})
function selectPlan(id: string) {
    selected.value = id
    previewDate.value = undefined
    scroller.value?.scrollTo(0, 0)
}
const strip = useTemplateRef<HTMLElement>('strip')
function move(event: KeyboardEvent) {
    const list = plans.value
    const index = list.findIndex((item) => item.id === current.value?.id)
    const target =
        event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? list.length - 1
              : event.key === 'ArrowLeft'
                ? index - 1
                : event.key === 'ArrowRight'
                  ? index + 1
                  : undefined
    if (target === undefined || !list.length) return
    event.preventDefault()
    const position = (target + list.length) % list.length
    selectPlan(list[position].id)
    strip.value?.querySelectorAll('button')[position]?.focus()
}
function scrollTabs(event: WheelEvent) {
    const el = strip.value
    if (!el || event.ctrlKey || event.deltaX || el.scrollWidth <= el.clientWidth) return
    event.preventDefault()
    el.scrollLeft += event.deltaY
}
function activeButton() {
    return strip.value?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')
}
watch(
    [strip, () => current.value?.id, () => plans.value.findIndex((h) => h.id === current.value?.id)],
    () => activeButton()?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    { flush: 'post' },
)
function editPlan(habit?: Habit) {
    seed.value = habit
    seedNote.value = undefined
    planOpen.value = true
}
function savedPlan(id: string) {
    if (!seed.value) selectPlan(id)
    else selected.value = id
    props.messages.success(t('habits.saved'))
}
function removedPlan() {
    if (seed.value) drafts.value.delete(seed.value.id)
    selectPlan(current.value?.id ?? '')
    props.messages.success(t('habits.deleted'))
}
watch(props.sync.session, () => {
    planOpen.value = false
    open.value = false
    recording.value = undefined
    selectedActivity.value = undefined
    drafts.value.clear()
    selectPlan('')
})
watch(planOpen, async (isOpen) => {
    if (isOpen) return
    await nextTick()
    const removed = seed.value && !plans.value.some((item) => item.id === seed.value?.id)
    if (!planOpen.value && (removed || document.activeElement === document.body)) {
        const button = activeButton() ?? root.value?.querySelector<HTMLButtonElement>('.new-plan')
        button?.focus()
    }
})
function message(cause: unknown) {
    return cause instanceof Error ? cause.message : t('habits.localSaveError')
}

async function update(change: HabitChange, confirmation: string) {
    if (busy.value) return false
    const session = props.sync.session.value
    const error = open.value ? dialogError : undefined
    if (error) error.value = ''
    function reportError(text: string) {
        if (error) error.value = text
        else props.messages.error(text)
    }
    busy.value = true
    try {
        const result = await props.sync.change(change)
        if (session !== props.sync.session.value) return false
        now.value = new Date()
        if (result.conflict) {
            reportError(result.conflict)
            return false
        }
        props.messages.success(confirmation)
        return true
    } catch (cause) {
        if (session === props.sync.session.value) reportError(message(cause))
        return false
    } finally {
        busy.value = false
    }
}

async function saveRecord(habit: Habit, amount: number, activity?: string) {
    const draft = drafts.value.get(habit.id)
    const reflection = draft?.trim() || undefined
    const confirmation =
        habit.unit === 'times'
            ? t('habits.recordedTimes', { title: habit.title })
            : t('habits.recordedMinutes', { title: habit.title, amount }, amount)
    const saved = await update({ type: 'record', id: habit.id, activity, amount, reflection }, confirmation)
    if (saved && drafts.value.get(habit.id) === draft) {
        drafts.value.delete(habit.id)
        if (current.value?.id === habit.id && selectedActivity.value === activity) selectedActivity.value = undefined
    }
    return saved
}
function record(amount?: number, activity?: string) {
    const habit = current.value
    if (!habit || preview.value || habit.plan.archived || habit.paused || busy.value) return
    if (habit.unit === 'times' || amount !== undefined) {
        void saveRecord(habit, amount ?? 1, activity)
        return
    }
    recordingActivity.value = activity
    recording.value = habit
    dialogError.value = ''
    quantity.value = ''
    open.value = true
}

async function submit() {
    const habit = recording.value
    const activity = recordingActivity.value
    if (!habit || busy.value) return
    const amount = Number(quantity.value)
    if (!/^\d{1,4}$/.test(quantity.value) || amount < 1 || amount > 1440) {
        dialogError.value = t('habits.invalidAmount', { max: 1440 })
        return
    }
    if (await saveRecord(habit, amount, activity)) open.value = false
}
</script>

<template>
    <div ref="root" class="plans-page">
        <MessageHost :queue="messages" :dismiss-label="dismissMessageLabel" />
        <PageHeading :title="t('habits.page')">
            <template #actions>
                <Button v-if="plan" size="sm" variant="secondary" @click="editPlan(current)"
                    ><template #icon><I.PencilIcon class="zj-icon" /></template>{{ t('habits.editPlan') }}</Button
                >
                <Button class="new-plan" size="sm" variant="primary" :disabled="!canCreate" @click="editPlan()"
                    ><template #icon><I.PlusIcon class="zj-icon" /></template>{{ t('habits.newPlan') }}</Button
                >
            </template>
        </PageHeading>
        <div
            v-if="current"
            ref="strip"
            class="shortcuts"
            role="group"
            :aria-label="t('habits.view')"
            @keydown="move"
            @wheel="scrollTabs"
        >
            <button
                v-for="h in plans"
                type="button"
                :key="h.id"
                :aria-pressed="current.id === h.id"
                :tabindex="current.id === h.id ? 0 : -1"
                :title="h.title"
                :aria-label="(h.plan.archived ? t('habits.archived') : t('habits.go')) + ' · ' + h.title"
                @click="selectPlan(h.id)"
            >
                <I.StarIcon v-if="h.plan.pinned" class="zj-icon" /><I.TargetIcon v-else class="zj-icon" /><span>{{
                    h.title
                }}</span>
                <small v-if="h.plan.archived || h.paused">{{
                    t(h.plan.archived ? 'habits.archived' : 'habits.paused')
                }}</small>
            </button>
        </div>
        <div ref="scroller" class="plan-scroll" :class="{ previewing: preview }">
            <LoadingState v-if="loading && !current" :label="t('habits.loading')" />
            <InlineNotice v-else-if="loadError" role="alert" tone="warning"
                >{{ loadError
                }}<template #actions
                    ><Button size="sm" @click="sync.refresh()">{{ t('common.reload') }}</Button></template
                ></InlineNotice
            >
            <SurfacePanel v-else-if="!current" variant="raised">
                <EmptyState variant="page" :icon="I.TargetIcon" :title="t('habits.empty')">
                    <template #actions>
                        <Button size="sm" variant="primary" :disabled="!canCreate" @click="editPlan()">
                            {{ t('habits.firstPlan') }}
                        </Button>
                    </template>
                </EmptyState>
            </SurfacePanel>
            <template v-else>
                <PlanBanner
                    :title="current.title"
                    :eyebrow="weekText"
                    :stats="stats"
                    :weeks="weeks"
                    :unit="current.unit"
                />
                <div v-if="preview && plan" class="preview">
                    <span>{{ t('habits.preview', { date: formatDateKey(day) }) }}</span><Button
                        size="sm"
                        @click="previewDate = undefined"
                        >{{ t('habits.todayOnly') }}</Button
                    >
                </div>
                <div class="layout">
                    <PlanReading
                        :plan="current.plan"
                        :library="library"
                        :date="previewDate"
                        :plan-id="current.id"
                        :open-external="openExternal"
                        @failed="messages.error(t('todos.operationFailed'))"
                        @edit="editPlan(current)"
                    />
                    <HabitCard
                        :habit="current"
                        :now="now"
                        :busy="busy"
                        :preview="preview"
                        v-model:activity="selectedActivity"
                        :draft="drafts.get(current.id) ?? ''"
                        @update:draft="editDraft(current.id, $event)"
                        @record="record"
                        @remove-record="
                            (id) =>
                                update(
                                    { type: 'remove-record', id: current.id, recordId: id },
                                    t('habits.removedRecord'),
                                )
                        "
                    />
                </div>
            </template>
        </div>
        <PlanEditor
            v-if="planOpen"
            v-model:open="planOpen"
            :original="seed"
            :note-id="seedNote"
            :library="library"
            :sync="sync"
            @saved="savedPlan"
            @removed="removedPlan"
        />
    </div>
    <Dialog
        :close-label="t('common.closeDialog')"
        v-if="recording"
        v-model:open="open"
        :title="t('habits.recordDuration')"
        :description="recording.title"
        :dismissible="!busy"
    >
        <form
            :id="formId"
            class="habit-form"
            @submit.prevent="submit"
            @keydown.ctrl.enter.prevent="submit"
            @keydown.meta.enter.prevent="submit"
        >
            <TextField
                v-model="quantity"
                :label="t('habits.actualMinutes')"
                inputmode="numeric"
                maxlength="4"
                autofocus
                required
            />
            <InlineNotice v-if="dialogError" role="alert" tone="warning">{{ dialogError }}</InlineNotice>
        </form>
        <template #footer>
            <div class="habit-form-actions">
                <Button class="habit-cancel-action" :disabled="busy" @click="open = false">{{
                    t('common.cancel')
                }}</Button>
                <Button variant="primary" type="submit" :form="formId" :aria-disabled="busy">{{
                    t('common.save')
                }}</Button>
            </div>
        </template>
    </Dialog>
</template>

<style scoped>
.plans-page {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    min-block-size: 0;
    container: plans / inline-size;
}
.shortcuts,
.shortcuts button,
.preview {
    display: flex;
    align-items: center;
    gap: 8px;
}
.shortcuts {
    min-inline-size: 0;
    width: fit-content;
    max-inline-size: 100%;
    flex: none;
    overflow-x: auto;
    gap: 4px;
    padding: 4px;
    background: var(--zj-row-hover);
    border-radius: calc(var(--zj-radius) + 4px);
}
.shortcuts button {
    padding: 8px 15px;
    gap: 7px;
    flex: none;
    max-width: 230px;
    border: 1px solid transparent;
    border-radius: var(--zj-radius);
    background: transparent;
    color: var(--zj-muted);
    font-size: var(--zj-text-control);
}
.shortcuts .zj-icon {
    --zj-icon-size: 15px;
    flex: none;
}
.shortcuts button span {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
}
.shortcuts button:hover {
    background: var(--zj-row-hover);
}
.shortcuts button[aria-pressed='true'] {
    background: var(--zj-surface);
    color: var(--zj-ink);
    border-color: var(--zj-border);
    box-shadow: var(--zj-shadow-sm);
}
.shortcuts button[aria-pressed='true'] .zj-icon {
    color: color-mix(in srgb, var(--zj-button-primary-surface) 70%, var(--zj-ink));
}
.plan-scroll,
.layout {
    display: grid;
    min-width: 0;
    align-content: start;
    gap: 16px;
    grid-template-columns: minmax(0, 1fr);
}
.plan-scroll {
    overflow: auto;
    min-height: 0;
    flex: 1;
    grid-template-rows: auto minmax(0, 1fr);
    padding: 3px 5px 6px;
    margin: -3px -5px 0;
}
.layout {
    min-block-size: 0;
    grid-template-columns: minmax(0, 1fr) clamp(322px, 40%, 480px);
}
.plan-scroll.previewing {
    grid-template-rows: auto auto minmax(0, 1fr);
}
.preview {
    font-size: var(--zj-text-control);
    color: var(--zj-muted);
}
@container plans (max-width:670px) {
    .layout {
        grid-template-columns: minmax(0, 1fr);
        grid-auto-rows: minmax(330px, 50vh);
    }
    .plan-scroll,
    .plan-scroll.previewing {
        grid-template-rows: auto;
    }
}
@media (max-height: 760px) {
    .plans-page {
        gap: 9px;
    }
    .plan-scroll,
    .layout {
        gap: 11px;
    }
    .shortcuts button {
        padding-block: 6px;
    }
}
.habit-form {
    display: grid;
    gap: 12px;
    /* 与待办弹窗相同：表单比弹窗标题和按钮多留一段左右边距。 */
    padding-inline: var(--zj-dialog-form-inset, 24px);
}
.habit-form-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
.habit-cancel-action {
    margin-inline-start: auto;
}
.habit-form-actions button[aria-disabled='true'] {
    opacity: 0.5;
}
</style>
