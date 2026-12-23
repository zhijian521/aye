<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue'
import { activeLocale, t } from '../../localization'
import { Button, ConfirmDialog, Dialog, IconButton, InlineNotice, PageHeading, SurfacePanel, Switch, ZhijianIcons, vTooltip } from '../../ui'
import ReminderSymbol from './ReminderSymbol.vue'
import { clock, dateOf, shift } from './schedule'
import type { ReminderItem, Reminders } from './reminders'

const { reminders: center, desktop, pet } = defineProps<{ reminders: Reminders; desktop: boolean; pet?: boolean }>()
const { storage, next, entries, editor, now, prefs, issue, gameError, permissionError } = center
const { ready, error, syncError, conflict, syncing } = storage
const settings = ref(false)
const removing = shallowRef<ReminderItem>()
const categoriesRoot = useTemplateRef<HTMLElement>('categoriesRoot')
const options = [
  { key: 'enabled', icon: ZhijianIcons.AlarmClockIcon },
  { key: 'voice', icon: ZhijianIcons.MegaphoneIcon },
  { key: 'system', icon: ZhijianIcons.UpdatesIcon },
] as const
const today = computed(() => dateOf(now.value))
const categories = ['alarm', 'task', 'habit', 'game', 'off'] as const
const titles = { alarm: 'reminders.alarms', task: 'reminders.tasks', habit: 'reminders.habits', game: 'reminders.games', off: 'reminders.off' } as const
const kind = (item: ReminderItem) => item.game ? 'game' : item.rule.kind
const groups = computed(() => categories.map(id => ({
  id, title: t(titles[id]), rows: entries.value.filter(item => (item.at ? kind(item) : 'off') === id),
})).filter(group => group.rows.length))
function dateText(at: number) {
  if (dateOf(at) === today.value) return t('reminders.today')
  if (dateOf(at) === shift(today.value, 1)) return t('reminders.tomorrow')
  return new Date(at).toLocaleDateString(activeLocale.value, { month: 'short', day: 'numeric' })
}
function description({ rule, source, game, at, later }: ReminderItem) {
  const details: string[] = []
  if (!at && rule.repeat === 'once' && (source?.date || rule.date)) details.push(source?.date || rule.date)
  if (game) details.push(t('reminders.gameStart', { time: rule.time }))
  else if (source) details.push(t(source.kind === 'habit' ? 'reminders.daily' : 'reminders.task'))
  else {
    if (rule.repeat !== 'weekly') details.push(t(`fantasy.alarms.${rule.repeat}`))
    else if ([...rule.weekdays].sort().join() === '1,2,3,4,5') details.push(t('reminders.weekdays'))
    else details.push(t('fantasy.alarms.weekly'), new Intl.ListFormat(activeLocale.value).format(
      [...rule.weekdays].sort((a, b) => (a || 7) - (b || 7)).map(day =>
        new Date(2023, 0, day + 1).toLocaleDateString(activeLocale.value, { weekday: 'short' }))))
    if (rule.zone === 'beijing') details.push(t('reminders.china'))
    if (rule.lead) details.push(t('reminders.leadText', { minutes: rule.lead }))
  }
  if (later) details.push(t('reminders.snoozed'))
  return details
}
function resetSwitch(event: Event, saved: boolean) {
  if (event.target instanceof HTMLInputElement) event.target.checked = saved
}
async function toggle(item: ReminderItem) {
  const focused = document.activeElement
  const restore = focused?.closest('[data-rule]')?.getAttribute('data-rule') === item.rule.id
  if (!await center.act(item, 'toggle') || !restore || editor.value) return
  await nextTick()
  if (document.activeElement === document.body) {
    // Switching categories replaces the original card, so keep keyboard focus on its switch.
    categoriesRoot.value?.querySelector<HTMLInputElement>(`[data-rule="${CSS.escape(item.rule.id)}"] [role=switch]`)?.focus()
  }
}
function edit(item: ReminderItem) { editor.value = { item } }
async function remove() {
  if (!removing.value) return
  try { await center.remove(removing.value); removing.value = undefined }
  catch { issue.value = t('reminders.writeFailed') }
}
</script>

<template>
  <div class="reminders">
    <PageHeading :title="t('reminders.title')">
      <template #actions>
        <IconButton v-if="next" v-tooltip="t('reminders.preview')" :label="t('reminders.preview')" :icon="ZhijianIcons.PlayIcon" @click="center.preview(next)" />
        <IconButton v-tooltip="t('reminders.settings')" :label="t('reminders.settings')" :icon="ZhijianIcons.SettingsIcon" @click="settings = true" />
        <Button variant="primary" :disabled="!ready" @click="center.commands.create()">
          <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>{{ t('fantasy.alarms.add') }}
        </Button>
      </template>
    </PageHeading>
    <InlineNotice v-if="issue || error || syncError || gameError || permissionError" role="alert" tone="warning">
      {{ issue || error || syncError || gameError || permissionError }}
      <template #actions>
        <Button v-if="!ready || syncError || issue === t('reminders.migration')" size="sm"
          @click="!ready ? storage.load() : syncError ? storage.sync() : center.migrate()">{{ t('reminders.retry') }}</Button>
        <Button v-else-if="!gameError" size="sm" @click="issue = error = permissionError = ''">{{ t('reminders.clearNotice') }}</Button>
      </template>
    </InlineNotice>
    <InlineNotice v-if="conflict" role="alert" tone="warning">
      {{ t('reminders.localConflict') }}
      <template #actions>
        <Button size="sm" :disabled="syncing" @click="storage.sync('local')">{{ t('reminders.localChoice') }}</Button>
        <Button size="sm" :disabled="syncing" @click="storage.sync('cloud')">{{ t('reminders.remoteChoice') }}</Button>
      </template>
    </InlineNotice>
    <InlineNotice v-if="!prefs.enabled" tone="warning">{{ t('reminders.disabled') }}</InlineNotice>
    <SurfacePanel v-if="ready && !groups.length" variant="raised" class="empty">
      <ZhijianIcons.AlarmClockIcon class="zj-icon" />
      <span>{{ t('reminders.empty') }}</span>
      <Button size="sm" @click="center.commands.create()">{{ t('fantasy.alarms.emptyAction') }}</Button>
    </SurfacePanel>
    <div v-if="groups.length" ref="categoriesRoot" class="categories">
      <section v-for="group in groups" :key="group.id" :aria-label="group.title" :data-count="group.rows.length">
        <h2>{{ group.title }} <span>{{ group.rows.length }}</span></h2>
        <div role="list" class="cards" :aria-label="group.title">
          <div role="listitem" v-for="item in group.rows" :key="item.rule.id" :data-rule="item.rule.id">
            <SurfacePanel as="article" class="alarm-card" :class="[kind(item), { off: !item.at }]">
              <div class="card-top">
                <ReminderSymbol :kind="kind(item)" />
                <time class="alarm-time" :datetime="item.at ? new Date(item.at).toISOString() : item.rule.time">
                  {{ item.at ? clock(item.at) : item.rule.time }}
                </time>
                <span v-if="item.at" class="day-mark">{{ dateText(item.at) }}</span>
                <Switch hide-label :label="t('fantasy.alarms.enableName',{name:item.name})" :model-value="!!item.at"
                  @change="resetSwitch($event, !!item.at)" :disabled="!!item.game && item.game.at <= now && !item.at"
                  @update:model-value="toggle(item)" />
              </div>
              <h3 :title="item.name">{{ item.name }}</h3>
              <small class="details"><span v-for="(part, index) in description(item)" :key="index">{{ part }}</span></small>
              <div class="actions">
                <Button v-if="item.game" size="sm" variant="ghost" @click="center.activity(item.game.date)">{{ t('reminders.activity') }}</Button>
                <Button v-if="item.source?.move && item.source.date !== shift(today, 1)" size="sm" variant="ghost" @click="center.act(item, 'move')">{{ t('reminders.move') }}</Button>
                <Button v-if="item.source" size="sm" @click="center.act(item, 'complete')">{{ item.source.minutes ? t('reminders.notifyHabit', { amount: item.source.minutes }) : t(item.source.kind === 'task' ? 'reminders.complete' : 'reminders.checkIn') }}</Button>
                <span class="spacer" />
                <IconButton v-tooltip="t('common.edit')" size="sm" :label="t('fantasy.alarms.editName',{name:item.name})" :icon="ZhijianIcons.PencilIcon"
                  :disabled="!!item.game && item.game.at <= now" @click="edit(item)" />
                <IconButton v-tooltip="t('fantasy.alarms.remove')" size="sm" :label="t('fantasy.alarms.deleteName',{name:item.name})" :icon="ZhijianIcons.TrashIcon" @click="removing = item" />
              </div>
            </SurfacePanel>
          </div>
        </div>
      </section>
    </div>
    <ConfirmDialog v-if="removing" :open="true" :close-label="t('common.closeDialog')" :cancel-label="t('common.cancel')"
      :title="t(removing.source || removing.game ? 'reminders.remove' : 'fantasy.alarms.delete')"
      :description="t(removing.source ? 'reminders.removeLinked' : 'reminders.removeHint', { name: removing.name })"
      :confirm-label="t('common.confirmDelete')" :error="issue || error" @update:open="!$event && (removing = undefined)" @confirm="remove" />
    <Dialog v-model:open="settings" :title="t('reminders.settings')" :close-label="t('common.closeDialog')">
      <div class="settings">
        <div v-for="option in options.filter(o => o.key !== 'system' || desktop && !pet)" :key="option.key" class="preference">
          <component :is="option.icon" class="zj-icon" aria-hidden="true" />
          <Switch :model-value="prefs[option.key]" :label="t(`reminders.${option.key}`)"
            @change="resetSwitch($event, prefs[option.key])" @update:model-value="center.preferences({ [option.key]: $event })" />
        </div>
        <small v-if="pet" class="pet-hint">{{ t('reminders.pet') }}</small>
        <small>{{ t('reminders.running') }}</small>
      </div>
    </Dialog>
  </div>
</template>

<style scoped>
.reminders { display: grid; align-content: start; gap: var(--zj-space-md); container-type: inline-size; }
.settings { display: grid; gap: 5px; }
.preference { display: flex; align-items: center; gap: 10px; padding: 8px 4px; }
.preference > .zj-icon { color: var(--zj-muted); }
.preference :deep(.switch-field) { flex: 1; grid-template-columns: minmax(0, 1fr) auto; }
.preference :deep(.switch-label) { grid-area: 1 / 1; }
.settings small { padding: 8px 4px 0; }
.settings .pet-hint { padding: 10px 12px; background: var(--zj-control-track); border-radius: var(--zj-control-radius-inner); color: var(--zj-ink); }
.empty { display: grid; gap: var(--zj-space-md); }
.empty { padding-block: 44px; justify-items: center; }
.empty .zj-icon { inline-size: 32px; block-size: 32px; color: var(--zj-button-primary-surface); }
h2, h3 { margin: 0; font-weight: 400; font-size: var(--zj-text-body); }
h2 { display: flex; gap: 7px; align-items: center; margin: 4px 0 10px 2px; }
h2 span { font-size: var(--zj-text-caption); color: var(--zj-muted); }
.categories {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 242px), 1fr));
  gap: var(--zj-space-lg) var(--zj-space-md);
}
.categories section { grid-column: 1 / -1; display: grid; grid-template-rows: auto 1fr; min-width: 0; }
.categories section[data-count="1"] { grid-column: span 1; }
@container (min-width: 500px) { .categories section[data-count="2"] { grid-column: span 2; } }
@container (min-width: 760px) { .categories section[data-count="3"] { grid-column: span 3; } }
@container (min-width: 1020px) { .categories section[data-count="4"] { grid-column: span 4; } }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 242px), 1fr)); gap: var(--zj-space-md); }
.cards > div { min-inline-size: 0; }
.alarm-card {
  --tone: var(--zj-button-primary-surface);
  --zj-panel-padding: 14px 15px 10px;
  display: flex; flex-direction: column; block-size: 100%; box-sizing: border-box;
}
.alarm-card:not(.off)::before {
  content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
  background: radial-gradient(ellipse at top left, color-mix(in srgb, var(--tone) 9%, transparent), transparent 70%);
}
.alarm-card.task { --tone: var(--zj-chart-time-event); }
.alarm-card.habit { --tone: var(--zj-status-success-ink); }
.alarm-card.game { --tone: var(--zj-status-warning-ink); }
.alarm-card.off { --tone: var(--zj-muted); color: var(--zj-muted); }
.card-top, .actions { display: flex; align-items: center; gap: 10px; }
.day-mark {
  padding: 3px 7px; border-radius: 7px; color: var(--zj-muted);
  font-size: var(--zj-text-caption); line-height: 1.25; white-space: nowrap;
  background: color-mix(in srgb, var(--tone) 8%, transparent);
}
.card-top { gap: 8px; }
.card-top :deep(.switch-field) { margin-inline-start: auto; }
.alarm-time { font-size: 25px; font-variant-numeric: tabular-nums; line-height: 1.15; }
h3 { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; margin-block: 10px 3px; }
small { color: var(--zj-muted); font-size: var(--zj-text-caption); overflow-wrap: anywhere; }
.details { display: flex; flex: 1; flex-wrap: wrap; align-content: start; gap: 2px 6px; }
.details span { max-inline-size: 100%; text-wrap: pretty; }
.details span + span::before { content: '·'; margin-inline-end: 6px; }
.actions { margin-block-start: 9px; gap: 4px; flex-wrap: wrap; }
.spacer { flex: 1; }
.alarm-card.alarm { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: auto auto 1fr; }
.alarm .card-top, .alarm h3 { grid-column: 1 / -1; }
.alarm small { align-self: end; padding-block: 6px; }
.alarm .actions { margin: 0 -4px 0 4px; align-self: end; }
.alarm .actions .spacer { display: none; }
@media (max-height: 700px) {
  .categories { row-gap: var(--zj-space-md); }
  h2 { margin-block: 2px 7px; }
  .alarm-card { --zj-panel-padding: 12px 14px 8px; }
  h3 { margin-block-start: 7px; }
}
</style>
