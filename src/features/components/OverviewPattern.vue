<script setup lang="ts">
import { ArrowRightIcon, CheckIcon, RecentIcon, RefreshIcon } from '../../ui/icons'
import { computed, ref, useId, useTemplateRef } from 'vue'

import {
  ActivityStrip, Button, CountBadge, Dialog, DotDistributionChart, IsometricBarChart, Kbd, MetricBreakdown, MetricCard,
  QueueItem, SectionHeader, SegmentedControl, StatusRow, SurfacePanel, ZhijianIcons,
} from '../../ui'
import { sampleActivity, sampleCurrentTime, sampleDotPoints, sampleEventId } from './examples'
import type { StatusTone } from '../../ui'

const ranges = [{ value: 'today', label: '今日' }, { value: 'week', label: '近 7 天' }]
const range = ref('today')
const view = ref('dots')
const views = [{ value: 'dots', label: '点阵图', icon: ZhijianIcons.BlocksIcon }, { value: 'columns', label: '等距柱图', icon: ZhijianIcons.OverviewIcon }]
const workflowList = useTemplateRef<HTMLUListElement>('workflowList')
const weekly = [3, 6, 5, 9, 7, 10, 4].map((actual, index) => ({ id: String(index), label: `周${'一二三四五六日'[index]}`, actual, planned: 0 }))
const buckets = computed(() => range.value === 'today' ? sampleDotPoints : weekly)
const total = computed(() => buckets.value.reduce((sum, { actual }) => sum + (actual ?? 0), 0))
const planned = computed(() => buckets.value.reduce((sum, { planned }) => sum + (planned ?? 0), 0))
const previousTotal = computed(() => range.value === 'today' ? 30 : 39)
const readings = computed(() => {
  const peak = buckets.value.reduce((best, point) => (point.actual ?? -1) > (best.actual ?? -1) ? point : best)
  return [
    { id: 'peak', label: '高峰时段', value: peak.label },
    { id: 'volume', label: '峰值次数', value: `${peak.actual} 次` },
  ]
})
const workflows = [
  { name: '资料索引', detail: '工作区 · 每 2 小时', icon: RefreshIcon, status: '正常', tone: 'success', runs: '111111111011' },
  { name: '本地备份', detail: '数据库 · 每日', icon: RecentIcon, status: '待确认', tone: 'pending', runs: '111111110011' },
  { name: '条目校验', detail: '数据同步 · 手动', icon: CheckIcon, status: '需重试', tone: 'warning', runs: '11111111110-' },
] as const satisfies readonly { name: string; detail: string; icon: typeof CheckIcon; status: string; tone: StatusTone; runs: string }[]
const queue = [
  { id: 'RQ-014', age: '12 分钟', name: '确认同步冲突', summary: '两端同时编辑了同一条记录。', detail: '本地版本与远端版本不同，请核对后再决定保留哪一版。', guidance: '先对照两端的修改时间与内容，再确认是否需要合并。' },
  { id: 'RQ-013', age: '34 分钟', name: '检查备份范围', summary: '新增目录尚未纳入备份。', detail: '现有备份清单未覆盖新加入的资料目录。', guidance: '对照目录清单与备份范围，确认新目录是否需要保留副本。' },
  { id: 'RQ-012', age: '1 小时', name: '确认归档规则', summary: '3 项工作流已达到归档阈值。', detail: '工作流检测到 3 项长期未更新的条目。', guidance: '核对最后更新时间与归档阈值，再决定是否继续保留。' },
]
const openItem = ref(queue[0].id)
const inspectorOpen = ref(false)
const inspected = ref(queue[0])
const message = ref('')
const deferred = ref(new Set<string>())
const id = useId()

function inspect(item: typeof queue[number]) {
  inspected.value = item
  inspectorOpen.value = true
}

function toggleDeferred(itemId: string) {
  if (deferred.value.has(itemId)) deferred.value.delete(itemId)
  else deferred.value.add(itemId)
  message.value = `${itemId} ${deferred.value.has(itemId) ? '已标记为稍后处理' : '已取消稍后处理'}（仅本示例）。`
}

function setExpanded(itemId: string, expanded: boolean) {
  openItem.value = expanded ? itemId : ''
  message.value = ''
}
</script>

<template>
  <section class="overview-pattern" aria-label="总览样板预览">
    <div class="sample-heading">
      <span>工作流 · 示例数据</span>
      <SegmentedControl v-model="range" label="运行统计范围" :options="ranges" />
    </div>
    <SurfacePanel as="section" variant="quiet" class="sample-card main-card" :aria-labelledby="`${id}-runs`">
      <SectionHeader :heading-id="`${id}-runs`" title="运行分布">
        <template #actions>
          <SegmentedControl v-model="view" label="图表视图" :options="views" presentation="icon" />
          <Button variant="outline" size="sm" @click="workflowList?.focus()">查看工作流<ArrowRightIcon class="zj-icon" aria-hidden="true" /></Button>
        </template>
      </SectionHeader>
      <div class="chart-layout">
        <div class="metric-column">
          <MetricCard class="sample-metric" variant="plain" label="已记录运行" :value="total" unit="次"
            :comparison="{ value: `+${total - previousTotal} 次`, direction: 'up', baseline: range === 'today' ? '较昨日' : '较上一周期' }" />
          <p class="plan-caption">{{ planned ? `另有 ${planned} 次计划，未计入总数。` : '本时段没有计划运行。' }}</p>
          <MetricBreakdown label="运行指标明细" :items="readings" />
        </div>
        <component :is="view === 'dots' ? DotDistributionChart : IsometricBarChart" label="各时段的运行次数" :points="buckets"
          actual-label="已运行" :category-label="range === 'today' ? '起始时刻' : '星期'"
          :current-marker="'当前 ' + sampleCurrentTime" :highlighted-event-id="range === 'today' ? sampleEventId : undefined" />
      </div>
    </SurfacePanel>
    <div class="sample-columns">
      <SurfacePanel as="section" variant="quiet" class="sample-card" :aria-labelledby="`${id}-workflows`">
        <SectionHeader :heading-id="`${id}-workflows`" title="工作流">
          <template #badge><CountBadge :count="workflows.length" /></template>
        </SectionHeader>
        <ul ref="workflowList" class="sample-list workflow-list" tabindex="-1" aria-label="工作流列表">
          <StatusRow v-for="workflow in workflows" :key="workflow.name" as="li" :title="workflow.name" :description="workflow.detail"
            :icon="workflow.icon" :status="workflow.status" :tone="workflow.tone">
            <template #activity><ActivityStrip label="最近 12 次运行，从旧到新" :items="sampleActivity(workflow.runs)" /></template>
          </StatusRow>
        </ul>
      </SurfacePanel>
      <SurfacePanel as="section" variant="quiet" class="sample-card" :aria-labelledby="`${id}-queue`">
        <SectionHeader :heading-id="`${id}-queue`" title="待处理">
          <template #badge><CountBadge class="pending-count" :count="queue.length" /></template>
        </SectionHeader>
        <ul class="sample-list queue-list">
          <QueueItem v-for="item in queue" :key="item.id" as="li" :title="item.name" :summary="item.summary" :reference="item.id" :time="item.age"
            :model-value="openItem === item.id" @update:model-value="setExpanded(item.id, $event)">
            {{ item.detail }}
            <template #actions>
              <Button variant="primary" size="sm" @click="inspect(item)">
                查看详情<ArrowRightIcon class="zj-icon" aria-hidden="true" />
              </Button>
              <Button variant="secondary" size="sm" @click="toggleDeferred(item.id)">{{ deferred.has(item.id) ? '取消稍后处理' : '稍后处理' }}</Button>
            </template>
          </QueueItem>
        </ul>
        <p class="queue-footer" role="status"><template v-if="message">{{ message }}</template><template v-else>用 <Kbd>Tab</Kbd> 移动焦点，按 <Kbd>Enter</Kbd> 展开</template></p>
      </SurfacePanel>
    </div>
    <Dialog v-model:open="inspectorOpen" size="sm" :title="inspected.name" :description="`${inspected.id} · 示例详情`">
      <MetricBreakdown label="条目详情" :items="[
        { id: 'age', label: '等待时间', value: inspected.age },
        { id: 'status', label: '处理状态', value: deferred.has(inspected.id) ? '稍后处理' : '待处理' },
      ]" />
      <p class="inspection-guidance">{{ inspected.guidance }}</p>
    </Dialog>
  </section>
</template>

<style scoped>
.overview-pattern { --sample-gap: 12px; display: grid; gap: var(--sample-gap); color: var(--zj-ink); container-type: inline-size; }
.sample-heading { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; color: var(--zj-ui-muted); font-size: 12px; }
.sample-card { --zj-panel-padding: clamp(12px, 3cqi, 22px); --zj-panel-radius: 16px; display: grid; min-inline-size: 0; gap: 12px; align-content: start; }
.main-card { box-shadow: inset 0 1px #ffffffa6, 0 5px 12px -8px #171b1d42; }
.metric-column { align-self: center; display: grid; gap: 10px; min-inline-size: 0; }
.plan-caption { margin: 0; color: var(--zj-ui-muted); font-size: 12px; line-height: 1.5; }
.pending-count { --zj-badge-surface: var(--zj-chart-current-accent, #d3e778); color: #252a1d; }
.chart-layout { display: grid; gap: 10px 20px; min-inline-size: 0; }
.sample-metric { --zj-metric-number-size: clamp(36px, 7cqi, 58px); align-self: center; }
.sample-columns { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sample-gap); }
.sample-list { display: grid; margin: 0; padding: 0; list-style: none; }
.workflow-list { --zj-status-row-badge-width: 62px; }
.inspection-guidance { margin: 10px 0 0; font-size: 13px; line-height: 1.6; }
.queue-list { gap: 6px; }
.queue-footer { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; min-block-size: 20px; margin: 0; color: var(--zj-ui-muted); font-size: 11px; }
@container (min-width: 640px) { .chart-layout { grid-template-columns: minmax(145px, 1fr) minmax(0, 3.5fr); } }
@container (min-width: 680px) { .sample-columns { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); } }
</style>
