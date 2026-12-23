<script setup lang="ts">
import { activeLocale, t } from '../../../localization'
import { datePickerLabels } from '../../../localization/date-picker'
import { computed, ref, useId, watch } from 'vue'
import {
  Button, Checkbox, ConfirmDialog, DateTimeField, Dialog, IconButton, PageHeading, SegmentedControl,
  StatusBadge, SurfacePanel, Switch, TextField, vTooltip,
} from '../../../ui'
import { PencilIcon, TrashIcon } from '../../../ui/icons'
import { alarmLeadMs, alarmRepeats, alarmWeekdays, nextAlarmAt } from './alarms'
import type { Alarm, Alarms, Repeat } from './alarms'
import { chinaDay } from './calendar'

const { alarms, requestOnce } = defineProps<{ title: string; alarms: Alarms; requestOnce?: boolean }>()
const emit = defineEmits<{ openedOnce: [] }>()
const { records, now, error } = alarms
const formId = useId()
const today = computed(() => chinaDay(now.value))
const weekdayFormatter = computed(() => new Intl.DateTimeFormat(activeLocale.value, {
  timeZone: 'UTC', weekday: 'short',
}))
const weekdayList = computed(() => new Intl.ListFormat(activeLocale.value, { style: 'long', type: 'conjunction' }))
const weekdayOptions = computed(() => alarmWeekdays.map((value) => ({
  value,
  label: weekdayFormatter.value.format(new Date(Date.UTC(2023, 0, value + 1))),
})))
const repeatOptions = computed(() => alarmRepeats
  .map((value) => ({ value, label: t(`fantasy.alarms.${value}`) })))
const rows = computed(() => [...records.value].sort((left, right) =>
  left.time.localeCompare(right.time) || left.id.localeCompare(right.id)))
const open = ref(false)
const editing = ref<Alarm>()
const removing = ref<Alarm>()
const name = ref('')
const day = ref('')
const time = ref('07:30')
const hourlyMinute = ref('30')
const repeat = ref<Repeat>('daily')
const weekdays = ref([1, 2, 3, 4, 5])
const enableOnSave = ref(false)
const message = ref('')

function edit(item?: Alarm, enable = false) {
  const currentDay = chinaDay()
  editing.value = item
  removing.value = undefined
  enableOnSave.value = enable
  name.value = item?.name ?? ''
  repeat.value = item?.repeat ?? 'daily'
  time.value = item?.time ?? '07:30'
  hourlyMinute.value = item?.time.slice(-2) ?? '30'
  day.value = item?.date && item.date >= currentDay ? item.date : currentDay
  weekdays.value = item?.weekdays.length ? [...item.weekdays] : [1, 2, 3, 4, 5]
  message.value = ''
  open.value = true
}

watch(() => requestOnce, requested => {
  if (!requested) return
  const at = Date.now() + 15 * 60_000
  edit()
  repeat.value = 'once'
  day.value = chinaDay(at)
  time.value = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(at)
  emit('openedOnce')
}, { immediate: true })

function changeRepeat(value: string) {
  const next = alarmRepeats.find((option) => option === value)
  if (!next) return
  if (next === 'hourly' && repeat.value !== 'hourly') hourlyMinute.value = time.value.slice(-2)
  if (repeat.value === 'hourly' && next !== 'hourly') time.value = `00:${hourlyMinute.value.padStart(2, '0')}`
  if (next === 'weekly' && !weekdays.value.length) weekdays.value = [1, 2, 3, 4, 5]
  repeat.value = next
}

function setWeekday(value: number, enabled: boolean) {
  const selected = new Set(weekdays.value)
  if (enabled) selected.add(value)
  else selected.delete(value)
  weekdays.value = alarmWeekdays.filter((dayValue) => selected.has(dayValue))
}

function submit() {
  if (removing.value) {
    if (alarms.remove(removing.value.id)) open.value = false
    return
  }

  if (repeat.value === 'hourly'
    && (!/^\d{1,2}$/.test(hourlyMinute.value) || Number(hourlyMinute.value) > 59)) {
    message.value = t('fantasy.alarms.invalidHourly')
    return
  }
  if (repeat.value === 'weekly' && weekdays.value.length === 0) {
    message.value = t('fantasy.alarms.weekdaysRequired')
    return
  }

  const scheduleTime = repeat.value === 'hourly'
    ? `00:${hourlyMinute.value.padStart(2, '0')}`
    : time.value
  const scheduleDate = repeat.value === 'once' ? day.value : ''
  const scheduleWeekdays = repeat.value === 'weekly' ? [...weekdays.value] : []
  const schedule = {
    time: scheduleTime,
    date: scheduleDate,
    weekdays: scheduleWeekdays,
    repeat: repeat.value,
  }
  const current = Date.now()
  const existing = records.value.find(({ id }) => id === editing.value?.id)
  const unchanged = existing && existing.repeat === schedule.repeat && existing.time === schedule.time
    && existing.date === schedule.date && existing.weekdays.length === schedule.weekdays.length
    && schedule.weekdays.every((day) => existing.weekdays.includes(day))
  const at = unchanged && existing.at > current ? existing.at : nextAlarmAt(schedule, current)

  if (!Number.isFinite(at) || at <= current) {
    message.value = t('fantasy.alarms.invalid')
    return
  }

  const saved = alarms.save({
    id: editing.value?.id ?? crypto.randomUUID(),
    name: name.value.trim(),
    at,
    time: scheduleTime,
    date: scheduleDate,
    weekdays: scheduleWeekdays,
    repeat: repeat.value,
    enabled: enableOnSave.value || (existing?.enabled ?? true),
    source: editing.value?.source,
  })
  if (saved) open.value = false
  else message.value = error.value || t('fantasy.alarms.limit')
}

function toggle(item: Alarm) {
  message.value = ''
  if (!item.enabled) {
    const current = Date.now()
    if (item.repeat === 'once' && item.at - alarmLeadMs <= current) return edit(item, true)
    const at = item.at > current ? item.at : nextAlarmAt(item, current)
    if (!alarms.save({ ...item, at, enabled: true })) message.value = error.value || t('fantasy.alarms.invalid')
    return
  }
  if (!alarms.save({ ...item, enabled: false })) message.value = error.value || t('fantasy.alarms.writeError')
}

function syncSwitch(event: Event, id: string) {
  if (event.currentTarget instanceof HTMLInputElement) {
    event.currentTarget.checked = records.value.some((item) => item.id === id && item.enabled)
  }
}

function displayName(item: Alarm) {
  return item.name.trim() || t('fantasy.alarms.unnamed')
}

function cardTime(item: Alarm) {
  return item.repeat === 'hourly' ? `:${item.time.slice(-2)}` : item.time
}

function cardDetails(item: Alarm) {
  if (item.repeat === 'weekly') {
    const days = weekdayList.value.format(
      weekdayOptions.value.filter(({ value }) => item.weekdays.includes(value)).map(({ label }) => label),
    )
    return t('fantasy.alarms.weeklyDays', { days })
  }
  if (item.repeat === 'once') {
    const date = Date.parse(`${item.date}T00:00:00Z`)
    const label = new Intl.DateTimeFormat(activeLocale.value, {
      timeZone: 'UTC', month: 'short', day: 'numeric',
    }).format(date)
    return t('fantasy.alarms.onceOn', { date: label })
  }
  return t(`fantasy.alarms.${item.repeat}`)
}

function countdown(at: number) {
  const minutes = Math.max(0, Math.ceil((at - alarmLeadMs - now.value) / 60_000))
  if (minutes <= 1) return t('fantasy.alarms.reminderSoon')
  let remaining: string
  if (minutes >= 1440) remaining = t('fantasy.alarms.countdownDays', {
    days: Math.floor(minutes / 1440), hours: Math.floor(minutes % 1440 / 60),
  })
  else if (minutes >= 60) remaining = t('fantasy.alarms.countdownHours', {
    hours: Math.floor(minutes / 60), minutes: minutes % 60,
  })
  else remaining = t('fantasy.alarms.countdownMinutes', { minutes })
  return t('fantasy.alarms.reminderCountdown', { time: remaining })
}

function cardStatus(item: Alarm) {
  if (item.enabled) return countdown(item.at)
  return t(item.repeat === 'once' && item.at - alarmLeadMs <= now.value
    ? 'fantasy.alarms.expired' : 'fantasy.alarms.paused')
}

function soon(item: Alarm) {
  const reminderAt = item.at - alarmLeadMs
  return item.enabled && reminderAt > now.value && reminderAt - now.value <= 90_000
}
</script>

<template>
  <div class="mh-tool">
    <PageHeading :title="title" :description="t('fantasy.alarms.description')">
      <template #actions><Button variant="primary" @click="edit()">{{ t('fantasy.alarms.add') }}</Button></template>
    </PageHeading>
    <p v-if="error || (!open && message)" role="alert">{{ error || message }}</p>
    <ul v-if="rows.length" class="mh-tool-cards mh-tool-list" :aria-label="t('fantasy.alarms.list')">
      <li v-for="item in rows" :key="item.id">
        <SurfacePanel as="article" variant="raised" class="alarm-card">
          <header class="alarm-card-head">
            <h2 :title="displayName(item)">{{ displayName(item) }}</h2>
            <Switch :label="t('fantasy.alarms.enableName', { name: displayName(item) })" hide-label
              :model-value="item.enabled" @update:model-value="toggle(item)" @change="syncSwitch($event, item.id)" />
          </header>
          <div class="alarm-card-schedule">
            <time class="mh-tool-time alarm-time" :datetime="new Date(item.at).toISOString()">{{ cardTime(item) }}</time>
            <small>{{ cardDetails(item) }}</small>
          </div>
          <footer class="alarm-card-foot">
            <StatusBadge :tone="soon(item) ? 'warning' : 'neutral'">{{ cardStatus(item) }}</StatusBadge>
            <div class="alarm-card-actions">
              <IconButton v-tooltip="t('common.edit')" size="sm" :icon="PencilIcon" aria-haspopup="dialog"
                :label="t('fantasy.alarms.editName', { name: displayName(item) })" @click="edit(item)" />
              <IconButton v-tooltip="t('fantasy.alarms.remove')" size="sm" :icon="TrashIcon" aria-haspopup="dialog"
                :label="t('fantasy.alarms.deleteName', { name: displayName(item) })"
                @click="removing = item; message = ''; open = true" />
            </div>
          </footer>
        </SurfacePanel>
      </li>
    </ul>
    <SurfacePanel v-else class="mh-tool-panel alarm-empty" variant="raised">
      <p>{{ t('fantasy.alarms.empty') }}</p>
      <Button size="sm" @click="edit()">{{ t('fantasy.alarms.emptyAction') }}</Button>
    </SurfacePanel>

    <ConfirmDialog v-if="removing" :close-label="t('common.closeDialog')" :cancel-label="t('common.cancel')"
      v-model:open="open" :title="t('fantasy.alarms.delete')"
      :description="t('fantasy.alarms.deleteConfirm', { name: displayName(removing) })"
      :confirm-label="t('common.confirmDelete')" :error="message || error" @confirm="submit" />
    <Dialog v-else :close-label="t('common.closeDialog')" v-model:open="open"
      :title="editing ? t('fantasy.alarms.edit') : t('fantasy.alarms.add')"
      :description="t('fantasy.alarms.dialogDescription')">
      <form :id="formId" class="mh-tool-stack alarm-form" @submit.prevent="submit">
        <SegmentedControl class="alarm-repeat" :model-value="repeat" :label="t('fantasy.alarms.repeat')"
          :options="repeatOptions" @update:model-value="changeRepeat" />
        <div class="alarm-when">
          <TextField v-if="repeat === 'hourly'" v-model="hourlyMinute" presentation="large" :label="t('fantasy.alarms.minute')"
            inputmode="numeric" maxlength="2" />
          <DateTimeField v-else :label="t('fantasy.alarms.time')" :picker-locale="activeLocale"
            :picker-labels="datePickerLabels" :picker-label="t('datePicker.choose', { label: t('fantasy.alarms.time') })"
            v-model="time" type="time" presentation="large" required />
          <fieldset v-if="repeat === 'weekly'" class="alarm-weekdays">
            <legend>{{ t('fantasy.alarms.weekdays') }}</legend>
            <Checkbox v-for="option in weekdayOptions" :key="option.value" size="sm"
              :label="option.label"
              :model-value="weekdays.includes(option.value)"
              @update:model-value="setWeekday(option.value, $event)" />
          </fieldset>
          <DateTimeField v-if="repeat === 'once'" :label="t('fantasy.alarms.date')"
            :picker-locale="activeLocale" :picker-labels="datePickerLabels"
            :picker-label="t('datePicker.choose', { label: t('fantasy.alarms.date') })"
            v-model="day" type="date" presentation="large" :min="today" required />
        </div>
        <TextField v-model="name" :label="t('fantasy.alarms.name')" :placeholder="t('fantasy.alarms.namePlaceholder')"
          maxlength="20" autofocus />
        <p v-if="message || error" role="alert">{{ message || error }}</p>
      </form>
      <template #footer>
        <div class="alarm-dialog-actions">
          <Button variant="ghost" @click="open = false">{{ t('common.cancel') }}</Button>
          <Button :form="formId" type="submit" variant="primary">{{ t('fantasy.alarms.save') }}</Button>
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style src="./tools.css" scoped></style>

<style scoped>
.alarm-card {
  --zj-panel-padding: var(--zj-space-md);
  display: grid;
  grid-template-rows: auto auto 1fr;
  gap: var(--zj-space-sm);
  block-size: 100%;
}
.alarm-card-head, .alarm-card-foot {
  display: grid;
  align-items: center;
  gap: var(--zj-space-sm);
}
.alarm-card-head { grid-template-columns: minmax(0, 1fr) auto; }
.alarm-card-head h2 {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--zj-text-section);
  font-weight: 400;
  line-height: 1.35;
}
.alarm-card-schedule {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: var(--zj-space-sm);
}
.alarm-time { font-size: 24px; line-height: 1.15; white-space: nowrap; }
.alarm-card-schedule small { color: var(--zj-ui-muted); font-size: var(--zj-text-caption); line-height: 1.35; overflow-wrap: anywhere; }
.alarm-card-foot { grid-template-columns: minmax(0, 1fr) auto; justify-items: start; align-self: end; }
.alarm-card-actions { display: flex; gap: var(--zj-space-xs); }
.alarm-empty { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; }
.alarm-empty p { margin: 0; }
.alarm-form, .alarm-when { display: grid; gap: 10px; }
.alarm-repeat { inline-size: 100%; }
.alarm-weekdays { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; min-inline-size: 0; margin: 0; padding: 10px 0 0; border: 0; border-block-start: 1px solid var(--zj-border); }
.alarm-weekdays legend { float: inline-start; inline-size: 100%; margin-block-end: 8px; color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
.alarm-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
</style>
