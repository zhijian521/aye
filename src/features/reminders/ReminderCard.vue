<script setup lang="ts">
import type { ReminderKind } from '../../contracts/reminders'
import { activeLocale, t } from '../../localization'
import { Button, IconButton, SurfacePanel, Switch, ZhijianIcons, vTooltip } from '../../ui'
import type { ReminderItem } from './reminders'
import { clock, dateOf, reminderDate, shift } from './schedule'

const { today } = defineProps<{ item: ReminderItem; kind: ReminderKind | 'game'; now: number; today: string }>()
const emit = defineEmits<{
    toggle: []
    edit: []
    remove: []
    activity: [date: string]
    act: [action: 'move' | 'complete']
}>()

function dateText(at: number) {
    if (dateOf(at) === today) return t('reminders.today')
    if (dateOf(at) === shift(today, 1)) return t('reminders.tomorrow')
    return new Date(at).toLocaleDateString(activeLocale.value, { month: 'short', day: 'numeric' })
}
function description({ rule, source, game, at, later }: ReminderItem) {
    const details: string[] = []
    const date = reminderDate(rule, source)
    if (!at && rule.repeat === 'once' && date) details.push(date)
    if (game) details.push(t('reminders.gameStart', { time: rule.time }))
    else if (source?.plan)
        details.push(
            source.plan.weekdays
                .map((day) => new Date(2023, 0, day + 1).toLocaleDateString(activeLocale.value, { weekday: 'short' }))
                .join(' · '),
        )
    else if (source) details.push(t(source.kind === 'habit' ? 'reminders.daily' : 'reminders.task'))
    else {
        if (rule.repeat !== 'weekly') details.push(t(`fantasy.alarms.${rule.repeat}`))
        else if ([...rule.weekdays].sort().join() === '1,2,3,4,5') details.push(t('reminders.weekdays'))
        else
            details.push(
                t('fantasy.alarms.weekly'),
                new Intl.ListFormat(activeLocale.value).format(
                    [...rule.weekdays]
                        .sort((a, b) => (a || 7) - (b || 7))
                        .map((day) =>
                            new Date(2023, 0, day + 1).toLocaleDateString(activeLocale.value, { weekday: 'short' }),
                        ),
                ),
            )
        if (rule.zone === 'beijing') details.push(t('reminders.china'))
        if (rule.lead) details.push(t('reminders.leadText', { minutes: rule.lead }))
    }
    if (later) details.push(t('reminders.snoozed'))
    return details
}
function resetSwitch(event: Event, saved: boolean) {
    if (event.target instanceof HTMLInputElement) event.target.checked = saved
}
</script>

<template>
    <SurfacePanel as="article" class="alarm-card" :class="[kind, { off: !item.at }]">
        <!-- 时间、名称和说明左对齐成一列；卡片已按类型分组，不再重复放类型图标。 -->
        <div class="card-top">
            <time class="alarm-time" :datetime="item.at ? new Date(item.at).toISOString() : item.rule.time">
                {{ item.at ? clock(item.at) : item.rule.time }}
            </time>
            <span v-if="item.at" class="day-mark">{{ dateText(item.at) }}</span>
            <Switch
                hide-label
                :label="t('fantasy.alarms.enableName', { name: item.name })"
                :model-value="!!item.at"
                @change="resetSwitch($event, !!item.at)"
                :disabled="!!item.game && item.game.at <= now && !item.at"
                @update:model-value="emit('toggle')"
            />
        </div>
        <h3 :title="item.name">{{ item.name }}</h3>
        <small class="details"
            ><span v-for="(part, index) in description(item)" :key="index">{{ part }}</span></small
        >
        <div class="actions">
            <Button v-if="item.game" size="sm" variant="ghost" @click="emit('activity', item.game.date)">{{
                t('reminders.activity')
            }}</Button>
            <Button
                v-if="item.source?.move && reminderDate(item.rule, item.source) !== shift(today, 1)"
                size="sm"
                variant="ghost"
                @click="emit('act', 'move')"
                >{{ t('reminders.move') }}</Button
            >
            <Button v-if="item.source" size="sm" @click="emit('act', 'complete')">{{
                item.source.minutes
                    ? t('reminders.notifyHabit', { amount: item.source.minutes })
                    : t(item.source.kind === 'task' ? 'reminders.complete' : 'reminders.checkIn')
            }}</Button>
            <span class="spacer" />
            <IconButton
                v-tooltip="t('common.edit')"
                size="sm"
                :label="t('fantasy.alarms.editName', { name: item.name })"
                :icon="ZhijianIcons.PencilIcon"
                :disabled="!!item.game && item.game.at <= now"
                @click="emit('edit')"
            />
            <IconButton
                v-tooltip="t('fantasy.alarms.remove')"
                size="sm"
                :label="t('fantasy.alarms.deleteName', { name: item.name })"
                :icon="ZhijianIcons.TrashIcon"
                @click="emit('remove')"
            />
        </div>
    </SurfacePanel>
</template>

<style scoped>
h3 {
    margin: 0;
    font-weight: 400;
    font-size: var(--zj-text-body);
}
.alarm-card {
    --tone: var(--zj-button-primary-surface);
    --zj-panel-padding: 14px 15px 10px;
    display: flex;
    flex-direction: column;
    block-size: 100%;
    box-sizing: border-box;
}
.alarm-card:not(.off)::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    pointer-events: none;
    background: radial-gradient(ellipse at top left, color-mix(in srgb, var(--tone) 9%, transparent), transparent 70%);
}
.alarm-card.task {
    --tone: var(--zj-chart-time-event);
}
.alarm-card.habit {
    --tone: var(--zj-status-success-ink);
}
.alarm-card.game {
    --tone: var(--zj-status-warning-ink);
}
.alarm-card.off {
    --tone: var(--zj-muted);
    color: var(--zj-muted);
}
.card-top,
.actions {
    display: flex;
    align-items: center;
    gap: 10px;
}
.card-top {
    /* 日期文字与时间底部对齐，开关保持垂直居中。 */
    gap: 8px;
    align-items: baseline;
}
.card-top :deep(.switch-field) {
    align-self: center;
    margin-inline-start: auto;
}
.alarm-time {
    font-size: 25px;
    font-variant-numeric: tabular-nums;
    line-height: 1.15;
}
/* 日期跟在时间后面，用浅色文字而不是带底色的标签。 */
.day-mark {
    color: var(--zj-muted);
    white-space: nowrap;
    font-size: var(--zj-text-body);
    line-height: 1.15;
}
h3 {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    margin-block: 10px 3px;
}
small {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    overflow-wrap: anywhere;
}
.details {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-content: start;
    gap: 2px 6px;
}
.details span {
    max-inline-size: 100%;
    text-wrap: pretty;
}
.details span + span::before {
    content: '·';
    margin-inline-end: 6px;
}
.actions {
    margin-block-start: 9px;
    gap: 4px;
    flex-wrap: wrap;
}
.spacer {
    flex: 1;
}
.alarm-card.alarm {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto auto 1fr;
}
.alarm .card-top,
.alarm h3 {
    grid-column: 1 / -1;
}
.alarm small {
    align-self: end;
    padding-block: 6px;
}
.alarm .actions {
    margin: 0 -4px 0 4px;
    align-self: end;
}
.alarm .actions .spacer {
    display: none;
}
@media (max-height: 700px) {
    .alarm-card {
        --zj-panel-padding: 12px 14px 8px;
    }
    h3 {
        margin-block-start: 7px;
    }
}
</style>
