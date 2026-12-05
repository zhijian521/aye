<script setup lang="ts">
import { ArrowRight, Check, Clock3, RefreshCw } from '@lucide/vue'
import { computed, ref, useId } from 'vue'

import {
  ActivityStrip, Button, CountBadge, DotDistributionChart, InlineNotice, Kbd, MetricCard,
  QueueItem, SectionHeader, SegmentedControl, StatusBadge, StatusRow, SurfacePanel,
} from '../../ui'
import { sampleActivity, sampleDotPoints } from './examples'
import type { StatusTone } from '../../ui'

const ranges = [{ value: 'today', label: '今日' }, { value: 'week', label: '近 7 天' }]
const range = ref('today')
const weekly = [3, 6, 5, 9, 7, 10, 4].map((actual, index) => ({ id: String(index), label: `周${'一二三四五六日'[index]}`, actual, planned: 0 }))
const buckets = computed(() => range.value === 'today' ? sampleDotPoints : weekly)
const total = computed(() => buckets.value.reduce((sum, { actual }) => sum + (actual ?? 0), 0))
const planned = computed(() => buckets.value.reduce((sum, { planned }) => sum + (planned ?? 0), 0))
const previousTotal = computed(() => range.value === 'today' ? 30 : 39)
const workflows = [
  { name: '资料索引', detail: '工作区 · 每 2 小时', icon: RefreshCw, status: '正常', tone: 'success', runs: '111111111011' },
  { name: '本地备份', detail: '数据库 · 每日', icon: Clock3, status: '待确认', tone: 'pending', runs: '111111110011' },
  { name: '条目校验', detail: '数据同步 · 手动', icon: Check, status: '需重试', tone: 'warning', runs: '11111111110-' },
] as const satisfies readonly { name: string; detail: string; icon: typeof Check; status: string; tone: StatusTone; runs: string }[]
const queue = [
  { id: 'RQ-014', age: '12 分钟', name: '确认同步冲突', detail: '本地版本与远端版本不同，请选择要保留的记录。' },
  { id: 'RQ-013', age: '34 分钟', name: '检查备份范围', detail: '备份包含新加入的资料目录。' },
  { id: 'RQ-012', age: '1 小时', name: '确认归档规则', detail: '工作流检测到 3 项长期未更新的条目。' },
]
const openItem = ref(queue[0].id)
const message = ref('')
const id = useId()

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
    <SurfacePanel as="section" variant="quiet" class="sample-card" :aria-labelledby="`${id}-runs`">
      <SectionHeader :heading-id="`${id}-runs`" title="运行分布" />
      <div class="chart-layout">
        <MetricCard class="sample-metric" variant="plain" label="已记录运行" :value="total" unit="次"
          :comparison="{ value: `+${total - previousTotal} 次`, direction: 'up', baseline: range === 'today' ? '较昨日' : '较上一周期' }" />
        <DotDistributionChart class="sample-chart" label="各时段的运行次数" :points="buckets" actual-label="已运行"
          :category-label="range === 'today' ? '起始时刻' : '星期'" />
      </div>
      <InlineNotice v-if="planned" tone="pending">后续还有 {{ planned }} 次计划运行，计划次数不计入已记录运行数。</InlineNotice>
      <InlineNotice v-else>当前范围没有计划运行。</InlineNotice>
    </SurfacePanel>
    <div class="sample-columns">
      <SurfacePanel as="section" variant="quiet" class="sample-card" :aria-labelledby="`${id}-workflows`">
        <SectionHeader :heading-id="`${id}-workflows`" title="工作流">
          <template #actions><CountBadge :count="workflows.length" /></template>
        </SectionHeader>
        <ul class="sample-list workflow-list">
          <StatusRow v-for="workflow in workflows" :key="workflow.name" as="li" :title="workflow.name" :description="workflow.detail"
            :icon="workflow.icon" :status="workflow.status" :tone="workflow.tone">
            <template #activity><ActivityStrip label="最近 12 次运行，从旧到新" :items="sampleActivity(workflow.runs)" /></template>
          </StatusRow>
        </ul>
      </SurfacePanel>
      <SurfacePanel as="section" variant="quiet" class="sample-card" :aria-labelledby="`${id}-queue`">
        <SectionHeader :heading-id="`${id}-queue`" title="待处理">
          <template #actions><StatusBadge tone="pending" dot>{{ queue.length }} 项</StatusBadge></template>
        </SectionHeader>
        <ul class="sample-list queue-list">
          <QueueItem v-for="item in queue" :key="item.id" as="li" :title="item.name" :reference="item.id" :time="item.age"
            :model-value="openItem === item.id" @update:model-value="setExpanded(item.id, $event)">
            {{ item.detail }}
            <template #actions>
              <Button variant="primary" size="sm" @click="message = `已查看示例 ${item.id}，没有修改数据。`">
                查看详情<ArrowRight class="zj-icon" aria-hidden="true" />
              </Button>
            </template>
          </QueueItem>
        </ul>
        <p class="queue-footer" role="status"><template v-if="message">{{ message }}</template><template v-else>用 <Kbd>Tab</Kbd> 移动焦点，按 <Kbd>Enter</Kbd> 展开</template></p>
      </SurfacePanel>
    </div>
  </section>
</template>

<style scoped>
.overview-pattern { --sample-gap: 12px; display: grid; gap: var(--sample-gap); color: #1b2921; container-type: inline-size; }
.sample-heading { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; color: var(--zj-ui-muted); font-size: 12px; }
.sample-card { --zj-panel-padding: clamp(12px, 3cqi, 22px); --zj-panel-radius: 16px; --zj-panel-quiet-background: #eaf0ebab; display: grid; min-inline-size: 0; gap: 12px; align-content: start; }
.chart-layout { display: grid; gap: 10px 20px; min-inline-size: 0; }
.sample-chart { --zj-dot-column-size: 30px; }
.sample-metric { --zj-metric-number-size: clamp(36px, 7cqi, 58px); align-self: center; }
.sample-columns { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sample-gap); }
.sample-list { display: grid; margin: 0; padding: 0; list-style: none; }
.workflow-list { --zj-status-row-badge-width: 62px; }
.queue-list { gap: 6px; }
.queue-footer { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; min-block-size: 20px; margin: 0; color: var(--zj-ui-muted); font-size: 11px; }
@container (min-width: 640px) { .chart-layout { grid-template-columns: minmax(116px, 1fr) minmax(0, 4fr); } }
@container (min-width: 680px) { .sample-columns { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); } }
</style>
