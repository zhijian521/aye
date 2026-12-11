<script setup lang="ts">
import { computed, ref } from 'vue'
import { activeLocale, t } from '../../../localization'
import { datePickerLabels } from '../../../localization/date-picker'
import { Button, DateTimeField, Dialog, SurfacePanel, TextField } from '../../../ui'
import ToolHeading from './ToolHeading.vue'
import { activitySchedule, chinaDay, dayTime, shiftDay } from './calendar'
import type { Alarms } from './alarms'

const { alarms } = defineProps<{ title: string; back: () => void; alarms: Alarms }>()
const selected = ref(chinaDay())
const search = ref('')
const added = ref<Slot>()
const addFailed = ref(false)
const message = computed(() => added.value
  ? t('fantasy.calendar.reminderAdded', { time: added.value.start, name: added.value.name })
  : addFailed.value ? alarms.error.value || t('fantasy.calendar.reminderFailed') : '')
function clearMessage() { added.value = undefined; addFailed.value = false }
const validDay = computed(() => Number.isFinite(dayTime(selected.value)))
const upcoming = computed(() => activitySchedule(selected.value).filter(({ name }) => name.includes(search.value.trim())))
type Slot = ReturnType<typeof activitySchedule>[number]
const picked = ref<Slot[]>()
const reminderOpen = ref(false)
const groups = computed(() => {
  const byActivity = new Map<string, Slot[]>()
  for (const item of upcoming.value) {
    const slots = byActivity.get(item.activityId) ?? []
    slots.push(item)
    byActivity.set(item.activityId, slots)
  }
  const daily = (slots: Slot[]) => slots[0].frequency === 'daily' || slots[0].frequency === 'hourly'
  return [{ id: 'daily', label: t('fantasy.calendar.daily'), cards: [...byActivity.values()].filter(daily) }, { id: 'limited', label: t('fantasy.calendar.limited'), cards: [...byActivity.values()].filter((slots) => !daily(slots)) }]
})
const timeText = ({ start, end, nextDay }: Slot) => `${start}${end ? `–${nextDay ? t('fantasy.calendar.nextDay', { time: end }) : end}` : ''}`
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
function add(item: Slot) {
  clearMessage()
  if (alarms.save({ id: crypto.randomUUID(), name: item.name, at: item.at, repeat: 'once', enabled: true, source: item.id })) {
    added.value = item
  } else addFailed.value = true
}
</script>

<template>
  <div class="mh-tool">
    <ToolHeading :title="title" :back="back" :back-label="t('fantasy.tools.back')" :description="t('fantasy.calendar.description')">
      <template #actions>
        <Button :disabled="!validDay || selected <= '0001-01-01'" @click="changeDay(shiftDay(selected, -1))">{{ t('fantasy.calendar.prev') }}</Button>
        <Button @click="changeDay(chinaDay())">{{ t('fantasy.calendar.today') }}</Button>
        <Button :disabled="!validDay || selected >= '9999-12-31'" @click="changeDay(shiftDay(selected, 1))">{{ t('fantasy.calendar.next') }}</Button>
      </template>
    </ToolHeading>
    <SurfacePanel class="mh-tool-panel" variant="quiet">
      <div class="mh-tool-fields">
        <DateTimeField :label="t('fantasy.calendar.date')" :picker-locale="activeLocale" :picker-labels="datePickerLabels"
          :picker-label="t('datePicker.choose', { label: t('fantasy.calendar.date') })" :model-value="selected" type="date" @update:model-value="changeDay" />
        <TextField v-model="search" :label="t('fantasy.calendar.filter')" maxlength="60" />
      </div>
    </SurfacePanel>
    <section v-for="group in groups.filter(({ cards }) => cards.length)" :key="group.id" class="mh-tool-stack" :aria-label="group.label">
      <h2 class="mh-tool-group-title">{{ group.label }} <small>{{ group.cards.length }}</small></h2>
      <div class="mh-tool-cards">
        <SurfacePanel v-for="slots in group.cards" :key="slots[0].activityId" as="article" variant="quiet" class="mh-tool-panel">
          <header class="mh-tool-head"><h3 lang="zh-CN">{{ slots[0].name }}</h3><small v-if="slots[0].approximate">{{ t('fantasy.calendar.uncertain') }}</small></header>
          <p class="mh-tool-time">{{ timeText(slots.find(({ at }) => at > alarms.now.value) ?? slots[0]) }}</p>
          <div class="mh-tool-head">
            <small>{{ t('fantasy.calendar.count', { count: slots.length }, slots.length) }}</small>
            <Button size="sm" aria-haspopup="dialog" :aria-label="t('fantasy.calendar.viewSessions', { name: slots[0].name })" @click="showReminder(slots)">{{ t('fantasy.calendar.reminders') }}</Button>
          </div>
        </SurfacePanel>
      </div>
    </section>
    <p v-if="!upcoming.length">{{ t(validDay ? 'fantasy.calendar.empty' : 'fantasy.calendar.invalidDate') }}</p>
    <Dialog v-model:open="reminderOpen" :close-label="t('common.closeDialog')" :title="picked?.[0].name || t('fantasy.calendar.sessions')" :description="t('fantasy.calendar.sessionHelp')" size="lg">
      <ol v-if="picked" class="mh-tool-lines" :aria-label="t('fantasy.calendar.sessions')">
        <li v-for="item in picked" :key="item.id">
          <time class="mh-tool-time">{{ timeText(item) }}</time>
          <small v-if="item.approximate">{{ t('fantasy.calendar.timeUnconfirmed') }}</small>
          <small v-else-if="item.at <= alarms.now.value">{{ t('fantasy.calendar.started') }}</small>
          <Button v-else :disabled="sources.has(item.id)" :aria-label="sources.has(item.id) ? t('fantasy.calendar.reminderExists', { time: item.start, name: item.name }) : t('fantasy.calendar.remindSession', { time: item.start, name: item.name })" @click="add(item)">{{ sources.has(item.id) ? t('fantasy.calendar.added') : t('fantasy.calendar.remind') }}</Button>
        </li>
      </ol>
      <p role="status">{{ message }}</p>
    </Dialog>
  </div>
</template>
<style src="./tools.css" scoped></style>
