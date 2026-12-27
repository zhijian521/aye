<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '../../localization'

import {
    ActivityStrip,
    Button,
    DotDistributionChart,
    IconButton,
    IndicatorDot,
    InlineNotice,
    IsometricBarChart,
    MessageHost,
    QueueItem,
    SectionHeader,
    SegmentedControl,
    StatusRow,
    TrendChart,
    ZhijianIcons,
    createMessageQueue,
} from '../../ui'
import { chartLabels, dotChartLabels, sampleActivity, sampleDotPoints, sampleEventId } from './examples'

defineProps<{ kind: string }>()
const revision = ref(1)
const unread = ref(true)
const queueFinishes = computed(
    () =>
        [
            { variant: 'quiet', label: t('components.pattern.quiet') },
            { variant: 'raised', label: t('components.pattern.raised') },
            { variant: 'glass', label: t('components.pattern.glass') },
        ] as const,
)
const details = ref({ quiet: false, raised: false, glass: false })
const opened = ref(false)
const messages = createMessageQueue()
const alarmMessages = createMessageQueue()
function previewUndo() {
    const id = messages.show(t('components.pattern.removed'), {
        tone: 'success',
        duration: 10_000,
        action: {
            label: t('components.pattern.undo'),
            onClick: () => {
                if (id !== undefined) messages.dismiss(id)
                messages.success(t('components.pattern.restored'))
            },
        },
    })
}
function previewAlarm() {
    alarmMessages.clear()
    alarmMessages.show(t('components.pattern.alarmMessage'), {
        duration: 30_000,
        action: { label: t('reminders.later', { minutes: 10 }), onClick: alarmMessages.clear },
        secondaryAction: { label: t('reminders.complete'), onClick: alarmMessages.clear },
    })
}
const range = ref('default')
const recent = computed(() => sampleActivity('111101-01111'))
const ranges = computed(() => [
    { value: 'default', label: t('components.chart.defaultRange') },
    { value: 'alternate', label: t('components.chart.largeRange') },
    { value: 'empty', label: t('components.chart.emptyRange') },
])
const trendPoints = computed(() => {
    const scale = range.value === 'alternate' ? 1000 : 1
    return range.value === 'empty'
        ? []
        : [35, 41, 36, 59, 52, 47, 64, 76, 65, 71, 49, 58, 80, 75].map((value, i) => ({
              id: String(i),
              label: '12/' + (10 + i),
              line: value * scale,
              bar: i === 5 ? null : [5, 7, 12, 8, 16, 0, 21, 29, 13, 19, 8, 14, 24, 28][i] * scale,
          }))
})
const dotPoints = computed(() =>
    range.value === 'empty'
        ? []
        : range.value === 'default'
          ? sampleDotPoints.value
          : sampleDotPoints.value.map((point) => ({
                ...point,
                actual: point.actual === null ? null : point.actual * 9,
                planned: point.planned === null ? null : point.planned * 7,
            })),
)
</script>

<template>
    <div v-if="kind === 'IconButton'" class="pattern-example compact">
        <div class="example-line">
            <IconButton
                :label="unread ? t('components.pattern.notificationUnread') : t('components.pattern.notificationRead')"
                :icon="ZhijianIcons.UpdatesIcon"
                variant="secondary"
                @click="unread = !unread"
            >
                <template v-if="unread" #indicator><IndicatorDot /></template>
            </IconButton>
            <IconButton
                :label="t('components.pattern.smallSearch')"
                :icon="ZhijianIcons.ExploreIcon"
                size="sm"
                variant="outline"
                @click="opened = !opened"
            />
            <IconButton :label="t('components.pattern.disabledSettings')" :icon="ZhijianIcons.SettingsIcon" disabled />
        </div>
        <p role="status">
            {{ unread ? t('components.pattern.unread') : t('components.pattern.read')
            }}{{ opened ? t('components.pattern.searchTriggered') : '' }}
        </p>
    </div>
    <div v-else-if="kind === 'IndicatorDot'" class="example-line indicator-sample">
        <span><IndicatorDot />{{ t('components.pattern.updates') }}</span
        ><span><IndicatorDot tone="warning" />{{ t('components.pattern.pending') }}</span
        ><span><IndicatorDot tone="danger" />{{ t('components.pattern.issue') }}</span>
    </div>
    <div v-else-if="kind === 'SectionHeader'" class="pattern-example compact">
        <SectionHeader
            :title="t('components.pattern.syncHistory')"
            :description="t('components.pattern.syncHistoryHint')"
            as="h3"
        >
            <template #actions
                ><Button size="sm" variant="outline" @click="revision++">{{
                    t('components.pattern.refresh')
                }}</Button></template
            >
        </SectionHeader>
        <div class="example-well" role="status">{{ t('components.pattern.revision', { revision }) }}</div>
    </div>
    <div v-else-if="kind === 'InlineNotice'" class="pattern-example compact">
        <InlineNotice>{{ t('components.pattern.plannedExcluded') }}</InlineNotice>
        <InlineNotice :tone="opened ? 'success' : 'warning'">
            <span role="status">{{
                opened ? t('components.pattern.confirmed') : t('components.pattern.reviewOne')
            }}</span>
            <template #actions
                ><Button size="sm" variant="outline" @click="opened = !opened">{{
                    opened ? t('components.pattern.reset') : t('components.pattern.confirm')
                }}</Button></template
            >
        </InlineNotice>
    </div>
    <div v-else-if="kind === 'MessageHost'" class="pattern-example compact">
        <Button size="sm" @click="messages.success(t('components.pattern.saved'))">{{
            t('components.pattern.showSuccess')
        }}</Button>
        <Button size="sm" @click="messages.warning(t('components.pattern.retry'))">{{
            t('components.pattern.showWarning')
        }}</Button>
        <Button size="sm" @click="messages.error(t('components.pattern.saveError'))">{{
            t('components.pattern.showError')
        }}</Button>
        <Button size="sm" @click="previewUndo">{{ t('components.pattern.showUndo') }}</Button>
        <Button size="sm" @click="previewAlarm">{{ t('components.pattern.showAlarm') }}</Button>
        <MessageHost :queue="messages" :dismiss-label="(text) => t('components.pattern.dismiss', { text })" />
        <Teleport to="#workspace-alarm-stack">
            <MessageHost
                class="workspace-alarm-notice"
                :queue="alarmMessages"
                placement="top-end"
                :icon="ZhijianIcons.AlarmClockIcon"
                :dismiss-label="(text) => t('components.pattern.dismiss', { text })"
            />
        </Teleport>
    </div>
    <div v-else-if="kind === 'QueueItem'" class="pattern-example compact">
        <div v-for="finish in queueFinishes" :key="finish.variant" class="finish-example">
            <span class="finish-label">{{ finish.label }}</span>
            <QueueItem
                :variant="finish.variant"
                :title="t('components.pattern.syncScope')"
                :summary="t('components.pattern.syncScopeSummary')"
                reference="RQ-021"
                :time="t('components.pattern.queueAge')"
            >
                {{ t('components.pattern.syncScopeDetail') }}
                <template #actions>
                    <Button size="sm" variant="primary" @click="details[finish.variant] = !details[finish.variant]">{{
                        details[finish.variant] ? t('components.pattern.hideDetails') : t('components.pattern.details')
                    }}</Button>
                </template>
                <div v-if="details[finish.variant]" role="status">{{ t('components.pattern.syncScopeStatus') }}</div>
            </QueueItem>
        </div>
    </div>
    <div v-else-if="kind === 'ActivityStrip'" class="pattern-example compact">
        <div class="example-line">
            <span>{{ t('components.pattern.recentRuns') }}</span><ActivityStrip
                :label="t('components.pattern.oldestFirst')"
                :items="recent"
            />
        </div>
        <p>{{ t('components.pattern.activityLegend') }}</p>
    </div>
    <ul v-else-if="kind === 'StatusRow'" class="pattern-example compact example-list">
        <StatusRow
            as="li"
            :title="t('components.pattern.indexing')"
            :description="t('components.pattern.indexingSchedule')"
            :status="t('components.chart.normal')"
            tone="success"
            :icon="ZhijianIcons.LibraryIcon"
        >
            <template #activity
                ><ActivityStrip
                    :label="t('components.pattern.recentRunsOrdered')"
                    :items="sampleActivity('111111111111')"
            /></template>
        </StatusRow>
        <StatusRow
            as="li"
            :title="t('components.pattern.backup')"
            :description="t('components.pattern.backupSchedule')"
            :status="t('components.pattern.reviewPending')"
            tone="warning"
            :icon="ZhijianIcons.ArchiveIcon"
        >
            <template #activity
                ><ActivityStrip :label="t('components.pattern.recentRunsOrdered')" :items="recent"
            /></template>
        </StatusRow>
    </ul>
    <div v-else class="pattern-example chart-example">
        <SegmentedControl v-model="range" :label="t('components.chart.dataScenario')" :options="ranges" />
        <div class="example-well chart-well">
            <TrendChart
                v-if="kind === 'TrendChart'"
                :label="t('components.chart.conversion')"
                :points="trendPoints"
                :line-label="t('components.chart.visits')"
                :bar-label="t('components.chart.orders')"
                :category-label="chartLabels.categoryLabel"
                :data-label="chartLabels.dataLabel"
                :missing-label="chartLabels.missingLabel"
                :empty-label="chartLabels.emptyLabel"
            />
            <IsometricBarChart
                v-else-if="kind === 'IsometricBarChart'"
                :label="t('components.chart.runDistribution')"
                :points="dotPoints"
                v-bind="chartLabels"
                :highlighted-event-id="sampleEventId"
            />
            <DotDistributionChart
                v-else
                :label="t('components.chart.runDistribution')"
                :points="dotPoints"
                v-bind="dotChartLabels"
                :highlighted-event-id="sampleEventId"
            />
        </div>
    </div>
</template>

<style scoped>
.pattern-example {
    display: grid;
    gap: 12px;
    min-inline-size: 0;
}
.finish-example {
    display: grid;
    gap: 5px;
}
.finish-label {
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-ui-muted);
}
.pattern-example.compact {
    inline-size: min(100%, 540px);
}
.pattern-example > p {
    margin: 0;
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption, 12px);
}
.example-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
}
.indicator-sample > span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
}
.example-well {
    min-inline-size: 0;
    padding: 12px;
    border-radius: var(--zj-radius);
    background: var(--zj-panel-quiet-background);
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption, 12px);
}
.example-list {
    gap: 0;
    padding: 0;
    margin: 0;
    list-style: none;
}
.chart-example {
    justify-items: start;
}
.chart-well {
    inline-size: 100%;
    background: var(--zj-chart-reference-surface, #f2f4f5);
}
</style>
