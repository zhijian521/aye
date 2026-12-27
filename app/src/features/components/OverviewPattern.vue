<script setup lang="ts">
import { ArrowRightIcon, CheckIcon, RecentIcon, RefreshIcon } from '../../ui/icons'
import { computed, ref, useId, useTemplateRef } from 'vue'
import { t } from '../../localization'

import {
    ActivityStrip,
    Button,
    CountBadge,
    Dialog,
    DotDistributionChart,
    IsometricBarChart,
    Kbd,
    MetricBreakdown,
    MetricCard,
    QueueItem,
    SectionHeader,
    SegmentedControl,
    StatusRow,
    SurfacePanel,
    ZhijianIcons,
} from '../../ui'
import { chartLabels, dotChartLabels, sampleActivity, sampleDotPoints, sampleEventId, sampleWeekdays } from './examples'
import type { StatusTone } from '../../ui'

const ranges = computed(() => [
    { value: 'today', label: t('components.overview.today') },
    { value: 'week', label: t('components.overview.week') },
])
const range = ref('today')
const view = ref('dots')
const views = computed(() => [
    { value: 'dots', label: t('components.overview.dots'), icon: ZhijianIcons.BlocksIcon },
    { value: 'columns', label: t('components.overview.columns'), icon: ZhijianIcons.OverviewIcon },
])
const workflowList = useTemplateRef<HTMLUListElement>('workflowList')
const weekly = [3, 6, 5, 9, 7, 10, 4]
const buckets = computed(() =>
    range.value === 'today'
        ? sampleDotPoints.value
        : weekly.map((actual, index) => ({
              id: String(index),
              label: sampleWeekdays.value[index],
              actual,
              planned: 0,
          })),
)
const total = computed(() => buckets.value.reduce((sum, { actual }) => sum + (actual ?? 0), 0))
const planned = computed(() => buckets.value.reduce((sum, { planned }) => sum + (planned ?? 0), 0))
const previousTotal = computed(() => (range.value === 'today' ? 30 : 39))
const readings = computed(() => {
    const peak = buckets.value.reduce((best, point) => ((point.actual ?? -1) > (best.actual ?? -1) ? point : best))
    return [
        { id: 'peak', label: t('components.overview.peakTime'), value: peak.label },
        {
            id: 'volume',
            label: t('components.overview.peakRuns'),
            value: t('components.demo.comparison', { value: peak.actual ?? 0 }),
        },
    ]
})
const workflows = computed(
    () =>
        [
            {
                id: 'index',
                name: t('components.pattern.indexing'),
                detail: t('components.pattern.indexingSchedule'),
                icon: RefreshIcon,
                status: t('components.chart.normal'),
                tone: 'success',
                runs: '111111111011',
            },
            {
                id: 'backup',
                name: t('components.pattern.backup'),
                detail: t('components.pattern.backupSchedule'),
                icon: RecentIcon,
                status: t('components.overview.review'),
                tone: 'pending',
                runs: '111111110011',
            },
            {
                id: 'validation',
                name: t('components.overview.validation'),
                detail: t('components.overview.validationSchedule'),
                icon: CheckIcon,
                status: t('components.overview.retry'),
                tone: 'warning',
                runs: '11111111110-',
            },
        ] as const satisfies readonly {
            id: string
            name: string
            detail: string
            icon: typeof CheckIcon
            status: string
            tone: StatusTone
            runs: string
        }[],
)
const queue = computed(() => [
    {
        id: 'RQ-014',
        age: t('components.overview.conflictAge'),
        name: t('components.overview.conflict'),
        summary: t('components.overview.conflictSummary'),
        detail: t('components.overview.conflictDetail'),
        guidance: t('components.overview.conflictGuidance'),
    },
    {
        id: 'RQ-013',
        age: t('components.overview.backupAge'),
        name: t('components.overview.backup'),
        summary: t('components.overview.backupSummary'),
        detail: t('components.overview.backupDetail'),
        guidance: t('components.overview.backupGuidance'),
    },
    {
        id: 'RQ-012',
        age: t('components.overview.archiveAge'),
        name: t('components.overview.archive'),
        summary: t('components.overview.archiveSummary'),
        detail: t('components.overview.archiveDetail'),
        guidance: t('components.overview.archiveGuidance'),
    },
])
const openItem = ref(queue.value[0].id)
const inspectorOpen = ref(false)
const inspectedId = ref(queue.value[0].id)
const inspected = computed(() => queue.value.find((item) => item.id === inspectedId.value) ?? queue.value[0])
const changedItem = ref('')
const deferred = ref(new Set<string>())
const id = useId()
const message = computed(() =>
    changedItem.value
        ? t(
              deferred.value.has(changedItem.value)
                  ? 'components.overview.deferMessage'
                  : 'components.overview.resumeMessage',
              { id: changedItem.value },
          )
        : '',
)

function inspect(itemId: string) {
    inspectedId.value = itemId
    inspectorOpen.value = true
}

function toggleDeferred(itemId: string) {
    if (deferred.value.has(itemId)) deferred.value.delete(itemId)
    else deferred.value.add(itemId)
    changedItem.value = itemId
}

function setExpanded(itemId: string, expanded: boolean) {
    openItem.value = expanded ? itemId : ''
    changedItem.value = ''
}
</script>

<template>
    <section class="overview-pattern" :aria-label="t('components.overview.preview')">
        <div class="sample-heading">
            <span>{{ t('components.overview.sampleData') }}</span>
            <SegmentedControl v-model="range" :label="t('components.overview.timeRange')" :options="ranges" />
        </div>
        <SurfacePanel as="section" variant="quiet" class="sample-card main-card" :aria-labelledby="`${id}-runs`">
            <SectionHeader :heading-id="`${id}-runs`" :title="t('components.overview.runDistribution')">
                <template #actions>
                    <SegmentedControl
                        v-model="view"
                        :label="t('components.overview.chartView')"
                        :options="views"
                        presentation="icon"
                    />
                    <Button variant="outline" size="sm" @click="workflowList?.focus()"
                        >{{ t('components.overview.viewWorkflows') }}<ArrowRightIcon class="zj-icon" aria-hidden="true"
                    /></Button>
                </template>
            </SectionHeader>
            <div class="chart-layout">
                <div class="metric-column">
                    <MetricCard
                        class="sample-metric"
                        variant="plain"
                        :label="t('components.overview.recordedRuns')"
                        :value="total"
                        :unit="t('components.demo.runUnit')"
                        :comparison="{
                            value: t('components.demo.comparison', { value: `+${total - previousTotal}` }),
                            direction: 'up',
                            baseline:
                                range === 'today'
                                    ? t('components.overview.yesterday')
                                    : t('components.overview.previousPeriod'),
                        }"
                    />
                    <p class="plan-caption">
                        {{
                            planned
                                ? t('components.overview.planned', { count: planned })
                                : t('components.overview.nonePlanned')
                        }}
                    </p>
                    <MetricBreakdown :label="t('components.overview.runMetrics')" :items="readings" />
                </div>
                <component
                    :is="view === 'dots' ? DotDistributionChart : IsometricBarChart"
                    :label="t('components.overview.chart')"
                    :points="buckets"
                    v-bind="view === 'dots' ? dotChartLabels : chartLabels"
                    :category-label="
                        range === 'today' ? t('components.overview.startTime') : t('components.overview.weekday')
                    "
                    :highlighted-event-id="range === 'today' ? sampleEventId : undefined"
                />
            </div>
        </SurfacePanel>
        <div class="sample-columns">
            <SurfacePanel as="section" variant="quiet" class="sample-card" :aria-labelledby="`${id}-workflows`">
                <SectionHeader :heading-id="`${id}-workflows`" :title="t('components.overview.workflows')">
                    <template #badge><CountBadge :count="workflows.length" /></template>
                </SectionHeader>
                <ul
                    ref="workflowList"
                    class="sample-list workflow-list"
                    tabindex="-1"
                    :aria-label="t('components.overview.workflowList')"
                >
                    <StatusRow
                        v-for="workflow in workflows"
                        :key="workflow.id"
                        as="li"
                        :title="workflow.name"
                        :description="workflow.detail"
                        :icon="workflow.icon"
                        :status="workflow.status"
                        :tone="workflow.tone"
                    >
                        <template #activity
                            ><ActivityStrip
                                :label="t('components.pattern.recentRunsOrdered')"
                                :items="sampleActivity(workflow.runs)"
                        /></template>
                    </StatusRow>
                </ul>
            </SurfacePanel>
            <SurfacePanel as="section" variant="quiet" class="sample-card" :aria-labelledby="`${id}-queue`">
                <SectionHeader :heading-id="`${id}-queue`" :title="t('components.overview.pending')">
                    <template #badge><CountBadge class="pending-count" :count="queue.length" /></template>
                </SectionHeader>
                <ul class="sample-list queue-list">
                    <QueueItem
                        v-for="item in queue"
                        :key="item.id"
                        as="li"
                        :title="item.name"
                        :summary="item.summary"
                        :reference="item.id"
                        :time="item.age"
                        :model-value="openItem === item.id"
                        @update:model-value="setExpanded(item.id, $event)"
                    >
                        {{ item.detail }}
                        <template #actions>
                            <Button variant="primary" size="sm" @click="inspect(item.id)">
                                {{ t('components.pattern.details')
                                }}<ArrowRightIcon class="zj-icon" aria-hidden="true" />
                            </Button>
                            <Button variant="secondary" size="sm" @click="toggleDeferred(item.id)">{{
                                deferred.has(item.id) ? t('components.overview.resume') : t('components.overview.defer')
                            }}</Button>
                        </template>
                    </QueueItem>
                </ul>
                <p class="queue-footer" role="status">
                    <template v-if="message">{{ message }}</template>
                    <i18n-t
                        v-else
                        keypath="components.overview.keyboardHint"
                        scope="global"
                        tag="span"
                        class="queue-keys"
                    >
                        <template #tab><Kbd>Tab</Kbd></template>
                        <template #enter><Kbd>Enter</Kbd></template>
                    </i18n-t>
                </p>
            </SurfacePanel>
        </div>
        <Dialog
            v-model:open="inspectorOpen"
            size="sm"
            :close-label="t('common.closeDialog')"
            :title="inspected.name"
            :description="t('components.overview.reference', { id: inspected.id })"
        >
            <MetricBreakdown
                :label="t('components.overview.itemDetails')"
                :items="[
                    { id: 'age', label: t('components.overview.waitingTime'), value: inspected.age },
                    {
                        id: 'status',
                        label: t('components.overview.status'),
                        value: deferred.has(inspected.id)
                            ? t('components.overview.defer')
                            : t('components.overview.pending'),
                    },
                ]"
            />
            <p class="inspection-guidance">{{ inspected.guidance }}</p>
        </Dialog>
    </section>
</template>

<style scoped>
.overview-pattern {
    --sample-gap: 12px;
    display: grid;
    gap: var(--sample-gap);
    color: var(--zj-ink);
    container-type: inline-size;
}
.sample-heading {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: center;
    justify-content: space-between;
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption, 12px);
}
.sample-card {
    --zj-panel-padding: clamp(12px, 3cqi, 22px);
    --zj-panel-radius: 16px;
    display: grid;
    min-inline-size: 0;
    gap: 12px;
    align-content: start;
}
.main-card {
    box-shadow: var(--zj-panel-shadow, var(--zj-panel-raised-shadow));
}
.metric-column {
    align-self: center;
    display: grid;
    gap: 10px;
    min-inline-size: 0;
}
.plan-caption {
    margin: 0;
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.5;
}
.pending-count {
    --zj-badge-surface: var(--zj-status-pending-surface);
    color: var(--zj-status-pending-ink);
}
.chart-layout {
    display: grid;
    gap: 10px 20px;
    min-inline-size: 0;
}
.sample-metric {
    --zj-metric-number-size: clamp(36px, 7cqi, 58px);
    align-self: center;
}
.sample-columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--sample-gap);
}
.sample-list {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
}
.workflow-list {
    --zj-status-row-badge-width: 7.5em;
}
.workflow-list:lang(zh) {
    --zj-status-row-badge-width: 62px;
}
.inspection-guidance {
    margin: 10px 0 0;
    font-size: var(--zj-text-control, 13px);
    line-height: 1.6;
}
.queue-list {
    gap: 6px;
}
.queue-footer {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
    min-block-size: 20px;
    margin: 0;
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-fine, 11px);
}
.queue-keys :deep(.zj-keycap) {
    margin-inline: 2px;
}
@container (min-width: 640px) {
    .chart-layout {
        grid-template-columns: minmax(145px, 1fr) minmax(0, 3.5fr);
    }
}
@container (min-width: 680px) {
    .sample-columns {
        grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    }
}
</style>
