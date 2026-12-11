<script setup lang="ts">
import { activeLocale, t } from '../../../localization'
import { datePickerLabels } from '../../../localization/date-picker'
import { computed, ref } from 'vue'
import { Button, ConfirmDialog, DateTimeField, Dialog, PageHeading, SelectField, SurfacePanel, Switch, TextField } from '../../../ui'
import { chinaDay, chinaMoment } from './calendar'
import type { Alarm, Alarms, Repeat } from './alarms'

const { alarms } = defineProps<{ title: string; alarms: Alarms }>()
const { records, now, error } = alarms
const formatted = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
const repeats = computed(() => (['once', 'daily', 'weekly'] as const).map(value => ({ value, label: t(`fantasy.alarms.${value}`) })))
const alarmDateTime = computed(() => new Intl.DateTimeFormat(activeLocale.value, { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }))
const rows = computed(() => [...records.value].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.at - b.at))
const open = ref(false)
const editing = ref<Alarm>()
const removing = ref<Alarm>()
const name = ref('')
const day = ref('')
const time = ref('')
const repeat = ref<Repeat>('once')
const enableOnSave = ref(false)
const message = ref('')
function edit(item?: Alarm, enable = false) {
  enableOnSave.value = enable
  editing.value = item
  removing.value = undefined
  name.value = item?.name ?? ''
  const next = item?.at ?? Date.now() + 60_000
  day.value = chinaDay(next)
  time.value = formatted.format(next).slice(-5)
  repeat.value = item?.repeat ?? 'once'
  message.value = ''
  open.value = true
}
function submit() {
  if (removing.value) {
    if (alarms.remove(removing.value.id)) open.value = false
    return
  }
  const at = chinaMoment(day.value, time.value)
  if (!name.value.trim() || !Number.isFinite(at) || at <= Date.now()) {
    message.value = t('fantasy.alarms.invalid')
    return
  }
  if (alarms.save({ id: editing.value?.id ?? crypto.randomUUID(), source: editing.value?.source, name: name.value.trim(), at, repeat: repeat.value, enabled: enableOnSave.value || (editing.value?.enabled ?? true) })) open.value = false
  else message.value = error.value || t('fantasy.alarms.limit')
}
function toggle(item: Alarm) {
  if (!item.enabled && item.at <= Date.now()) return edit(item, true)
  if (!alarms.save({ ...item, enabled: !item.enabled })) message.value = error.value || t('fantasy.alarms.expired')
}
function countdown(at: number) {
  const minutes = Math.max(0, Math.ceil((at - now.value) / 60_000))
  if (minutes >= 1440) return t('fantasy.alarms.remainingDays', { days: Math.floor(minutes / 1440), hours: Math.floor(minutes % 1440 / 60) })
  if (minutes >= 60) return t('fantasy.alarms.remainingHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
  return t('fantasy.alarms.remainingMinutes', { minutes })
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
        <SurfacePanel as="article" variant="quiet" class="mh-tool-panel">
          <header class="mh-tool-head">
            <time class="alarm-time" :datetime="new Date(item.at).toISOString()">{{ formatted.format(item.at).slice(-5) }}</time>
            <Switch :label="t('fantasy.alarms.enableName', { name: item.name })" :model-value="item.enabled" @update:model-value="toggle(item)" />
          </header>
          <h2>{{ item.name }}</h2>
          <small>{{ activeLocale === 'zh-CN' ? formatted.format(item.at) : alarmDateTime.format(item.at) }} · {{ t(`fantasy.alarms.${item.repeat}`) }}</small>
          <footer class="mh-tool-head">
            <span>{{ item.enabled ? countdown(item.at) : t('fantasy.alarms.paused') }}</span>
            <div class="mh-tool-actions">
              <Button size="sm" variant="ghost" :aria-label="t('fantasy.alarms.editName', { name: item.name })" @click="edit(item)">{{ t('common.edit') }}</Button>
              <Button size="sm" variant="ghost" :aria-label="t('fantasy.alarms.deleteName', { name: item.name })" @click="removing = item; message = ''; open = true">{{ t('fantasy.alarms.remove') }}</Button>
            </div>
          </footer>
        </SurfacePanel>
      </li>
    </ul>
    <SurfacePanel v-else class="mh-tool-panel" variant="quiet">{{ t('fantasy.alarms.empty') }}</SurfacePanel>
    <ConfirmDialog v-if="removing" :close-label="t('common.closeDialog')" :cancel-label="t('common.cancel')" v-model:open="open" :title="t('fantasy.alarms.delete')" :description="t('fantasy.alarms.deleteConfirm', { name: removing.name })" :confirm-label="t('common.confirmDelete')" :error="message || error" @confirm="submit" />
    <Dialog v-else :close-label="t('common.closeDialog')" v-model:open="open" :title="editing ? t('fantasy.alarms.edit') : t('fantasy.alarms.add')">
      <form class="mh-tool-stack" @submit.prevent="submit">
        <TextField v-model="name" :label="t('fantasy.alarms.name')" maxlength="80" required autofocus />
        <div class="mh-tool-fields">
          <DateTimeField :label="t('fantasy.alarms.date')" :picker-locale="activeLocale" :picker-labels="datePickerLabels" :picker-label="t('datePicker.choose', { label: t('fantasy.alarms.date') })" v-model="day" type="date" required />
          <DateTimeField :label="t('fantasy.alarms.time')" :picker-locale="activeLocale" :picker-labels="datePickerLabels" :picker-label="t('datePicker.choose', { label: t('fantasy.alarms.time') })" v-model="time" type="time" required />
        </div>
        <SelectField v-model="repeat" :label="t('fantasy.alarms.repeat')" :options="repeats" />
        <p v-if="message || error" role="alert">{{ message || error }}</p>
        <div class="mh-tool-actions"><Button @click="open = false">{{ t('common.cancel') }}</Button><Button variant="primary" type="submit">{{ t('fantasy.alarms.save') }}</Button></div>
      </form>
    </Dialog>
  </div>
</template>
<style src="./tools.css" scoped></style>

<style scoped>
.alarm-time { font-size: 25px; font-variant-numeric: tabular-nums; }
</style>
