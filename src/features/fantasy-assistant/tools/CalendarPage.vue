<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { activeLocale, t } from '../../../localization'
import { datePickerLabels } from '../../../localization/date-picker'
import { Button, DateTimeField, Dialog, StatusBadge, SurfacePanel } from '../../../ui'
import { ChevronLeftIcon, ChevronRightIcon } from '../../../ui/icons'
import ToolHeading from './ToolHeading.vue'
import { activitySchedule, chinaDay, dayTime, shiftDay } from './calendar'
import type { Alarms } from './alarms'

const { alarms, initialDay } = defineProps<{ title: string; back: () => void; alarms: Alarms; initialDay?: string }>()
const emit = defineEmits<{ mountedDay: [] }>()
onMounted(() => emit('mountedDay'))
const selected = ref(initialDay || chinaDay())
const added = ref<Slot>()
const addFailed = ref(false)
const message = computed(() =>
    added.value
        ? t('fantasy.calendar.reminderAdded', { time: added.value.start, name: added.value.name })
        : addFailed.value
          ? alarms.error.value || t('fantasy.calendar.reminderFailed')
          : '',
)
function clearMessage() {
    added.value = undefined
    addFailed.value = false
}
const validDay = computed(() => Number.isFinite(dayTime(selected.value)))
const schedule = computed(() => activitySchedule(selected.value))
type Slot = ReturnType<typeof activitySchedule>[number]
const picked = ref<Slot[]>()
const reminderOpen = ref(false)
const groups = computed(() => {
    const byActivity = new Map<string, Slot[]>()
    for (const item of schedule.value) {
        const slots = byActivity.get(item.activityId) ?? []
        slots.push(item)
        byActivity.set(item.activityId, slots)
    }
    const daily = (slots: Slot[]) => slots[0].frequency === 'daily' || slots[0].frequency === 'hourly'
    return [
        { id: 'daily', label: t('fantasy.calendar.daily'), cards: [...byActivity.values()].filter(daily) },
        {
            id: 'limited',
            label: t('fantasy.calendar.limited'),
            cards: [...byActivity.values()].filter((slots) => !daily(slots)),
        },
    ]
})
const timeText = ({ start, end, nextDay }: Slot) =>
    `${start}${end ? `–${nextDay ? t('fantasy.calendar.nextDay', { time: end }) : end}` : ''}`
function showReminder(slots: Slot[]) {
    picked.value = slots
    clearMessage()
    reminderOpen.value = true
}
const sources = computed(() => new Set(alarms.records.value.map(({ source }) => source)))
function changeDay(day: string) {
    selected.value = day
    clearMessage()
}
const saving = ref(false)
async function add(item: Slot) {
    if (saving.value || sources.value.has(item.id)) return
    saving.value = true
    const selection = picked.value
    clearMessage()
    const saved = await alarms.save({
        id: crypto.randomUUID(),
        name: item.name,
        at: item.at,
        time: item.start,
        date: chinaDay(item.at),
        weekdays: [],
        repeat: 'once',
        enabled: true,
        source: item.id,
    })
    saving.value = false
    if (picked.value !== selection) return
    if (saved) added.value = item
    else addFailed.value = true
}
</script>

<template>
    <div class="mh-tool">
        <ToolHeading
            :title="title"
            :back="back"
            :back-label="t('fantasy.tools.back')"
            :description="t('fantasy.calendar.description')"
        />
        <div class="calendar-toolbar">
            <div class="calendar-date">
                <DateTimeField
                    :label="t('fantasy.calendar.date')"
                    :picker-locale="activeLocale"
                    :picker-labels="datePickerLabels"
                    :picker-label="t('datePicker.choose', { label: t('fantasy.calendar.date') })"
                    :model-value="selected"
                    type="date"
                    @update:model-value="changeDay"
                />
            </div>
            <div class="calendar-navigation">
                <Button
                    class="calendar-arrow"
                    :aria-label="t('fantasy.calendar.prev')"
                    :title="t('fantasy.calendar.prev')"
                    :disabled="!validDay || selected <= '0001-01-01'"
                    @click="changeDay(shiftDay(selected, -1))"
                >
                    <ChevronLeftIcon class="zj-icon" aria-hidden="true" />
                </Button>
                <Button @click="changeDay(chinaDay())">{{ t('fantasy.calendar.today') }}</Button>
                <Button
                    class="calendar-arrow"
                    :aria-label="t('fantasy.calendar.next')"
                    :title="t('fantasy.calendar.next')"
                    :disabled="!validDay || selected >= '9999-12-31'"
                    @click="changeDay(shiftDay(selected, 1))"
                >
                    <ChevronRightIcon class="zj-icon" aria-hidden="true" />
                </Button>
            </div>
        </div>
        <section
            v-for="group in groups.filter(({ cards }) => cards.length)"
            :key="group.id"
            class="mh-tool-stack"
            :aria-label="group.label"
        >
            <h2 class="mh-tool-group-title calendar-group-title">
                {{ group.label }} <StatusBadge>{{ group.cards.length }}</StatusBadge>
            </h2>
            <div class="mh-tool-cards">
                <SurfacePanel
                    v-for="slots in group.cards"
                    :key="slots[0].activityId"
                    as="article"
                    variant="glass"
                    class="mh-tool-panel mh-tool-card calendar-card"
                >
                    <header class="mh-tool-head">
                        <p class="mh-tool-time calendar-card-time">
                            {{ timeText(slots.find(({ at }) => at > alarms.now.value) ?? slots[0]) }}
                        </p>
                        <StatusBadge v-if="slots[0].approximate" variant="raised" tone="warning">{{
                            t('fantasy.calendar.uncertain')
                        }}</StatusBadge>
                    </header>
                    <h3 lang="zh-CN">{{ slots[0].name }}</h3>
                    <footer class="mh-tool-head">
                        <small>{{ t('fantasy.calendar.count', { count: slots.length }, slots.length) }}</small>
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-haspopup="dialog"
                            :aria-label="t('fantasy.calendar.viewSessions', { name: slots[0].name })"
                            @click="showReminder(slots)"
                            >{{ t('fantasy.calendar.reminders') }}</Button
                        >
                    </footer>
                </SurfacePanel>
            </div>
        </section>
        <SurfacePanel v-if="!schedule.length" class="mh-tool-panel calendar-empty" variant="quiet" role="status">
            {{ t(validDay ? 'fantasy.calendar.empty' : 'fantasy.calendar.invalidDate') }}
        </SurfacePanel>
        <Dialog
            v-model:open="reminderOpen"
            :close-label="t('common.closeDialog')"
            :title="picked?.[0].name || t('fantasy.calendar.sessions')"
            :description="t('fantasy.calendar.sessionHelp')"
            size="lg"
        >
            <ol
                v-if="picked"
                class="calendar-sessions mh-tool-list"
                role="list"
                :aria-label="t('fantasy.calendar.sessions')"
            >
                <SurfacePanel v-for="item in picked" :key="item.id" as="li" variant="quiet" class="calendar-session">
                    <time :datetime="new Date(item.at).toISOString()">{{ timeText(item) }}</time>
                    <StatusBadge v-if="item.approximate" tone="warning">{{
                        t('fantasy.calendar.timeUnconfirmed')
                    }}</StatusBadge>
                    <StatusBadge v-else-if="item.at <= alarms.now.value">{{
                        t('fantasy.calendar.started')
                    }}</StatusBadge>
                    <Button
                        v-else
                        size="sm"
                        :variant="sources.has(item.id) ? 'ghost' : 'secondary'"
                        :aria-disabled="saving || sources.has(item.id) || undefined"
                        :aria-label="
                            sources.has(item.id)
                                ? t('fantasy.calendar.reminderExists', { time: item.start, name: item.name })
                                : t('fantasy.calendar.remindSession', { time: item.start, name: item.name })
                        "
                        @click="add(item)"
                        >{{ sources.has(item.id) ? t('fantasy.calendar.added') : t('fantasy.calendar.remind') }}</Button
                    >
                </SurfacePanel>
            </ol>
            <p class="calendar-feedback" role="status">{{ message }}</p>
        </Dialog>
    </div>
</template>
<style src="./tools.css" scoped></style>
<style scoped>
.calendar-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
}
.calendar-date {
    min-inline-size: 0;
    inline-size: min(100%, 10rem);
}
.calendar-date :deep(.zj-field-label) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
.calendar-navigation,
.calendar-group-title {
    display: flex;
    align-items: center;
    gap: 6px;
}
.calendar-navigation {
    margin-inline-start: auto;
}
.calendar-arrow {
    inline-size: var(--zj-control-height);
    padding-inline: 0;
}
.calendar-card {
    grid-template-rows: auto 1fr auto;
}
.calendar-card-time {
    font-size: 19px;
}
.calendar-empty,
.calendar-feedback {
    color: var(--zj-muted);
}
.calendar-feedback {
    min-block-size: 1.4em;
    margin: 6px 0 0;
}
.calendar-sessions {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 8rem), 1fr));
    gap: 8px;
}
.calendar-session {
    --zj-panel-padding: 8px;
    display: grid;
    grid-template-rows: 1fr auto;
    justify-items: start;
    align-items: start;
    gap: 6px;
}
.calendar-session time {
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.calendar-session [aria-disabled='true'] {
    color: var(--zj-status-success-ink);
    cursor: default;
}
</style>
