<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  ActivityStrip, Button, DotDistributionChart, IconButton, IndicatorDot, InlineNotice, IsometricBarChart,
  MessageHost, QueueItem, SectionHeader, SegmentedControl, StatusRow, ZhijianIcons, createMessageQueue,
} from '../../ui'
import { sampleActivity, sampleCurrentTime, sampleDotPoints, sampleEventId } from './examples'

defineProps<{ kind: string }>()
const revision = ref(1)
const unread = ref(true)
const queueFinishes = [{ variant: 'quiet', label: '浅底' }, { variant: 'raised', label: '浮起' }, { variant: 'glass', label: '反光' }] as const
const details = ref({ quiet: false, raised: false, glass: false })
const opened = ref(false)
const messages = createMessageQueue()
function previewUndo() {
  const id = messages.show('已移除示例', { tone: 'success', duration: 10_000, action: {
    label: '撤销', onClick: () => {
      if (id !== undefined) messages.dismiss(id)
      messages.success('已恢复示例')
    },
  } })
}
const range = ref('default')
const recent = sampleActivity('111101-01111')
const ranges = [
  { value: 'default', label: '常规数据' },
  { value: 'alternate', label: '大计数' },
  { value: 'empty', label: '无数据' },
]
const dotPoints = computed(() => range.value === 'empty' ? [] : range.value === 'default' ? sampleDotPoints : sampleDotPoints.map((point) => ({
  ...point, actual: point.actual === null ? null : point.actual * 9, planned: point.planned === null ? null : point.planned * 7,
})))
</script>

<template>
  <div v-if="kind === 'IconButton'" class="pattern-example compact">
    <div class="example-line">
      <IconButton :label="unread ? '通知，有未读消息' : '通知，无未读消息'" :icon="ZhijianIcons.UpdatesIcon"
        variant="secondary" @click="unread = !unread">
        <template v-if="unread" #indicator><IndicatorDot /></template>
      </IconButton>
      <IconButton label="搜索（小号示例）" :icon="ZhijianIcons.ExploreIcon" size="sm" variant="outline" @click="opened = !opened" />
      <IconButton label="设置（禁用）" :icon="ZhijianIcons.SettingsIcon" disabled />
    </div>
    <p role="status">{{ unread ? '有未读通知' : '没有未读通知' }}{{ opened ? ' · 已触发搜索示例' : '' }}</p>
  </div>
  <div v-else-if="kind === 'IndicatorDot'" class="example-line indicator-sample">
    <span><IndicatorDot />有更新</span><span><IndicatorDot tone="warning" />待确认</span><span><IndicatorDot tone="danger" />出现异常</span>
  </div>
  <div v-else-if="kind === 'SectionHeader'" class="pattern-example compact">
    <SectionHeader title="同步记录" description="查看同步结果与需要处理的记录。" as="h3">
      <template #actions><Button size="sm" variant="outline" @click="revision++">刷新示例</Button></template>
    </SectionHeader>
    <div class="example-well" role="status">当前为第 {{ revision }} 版示例数据。</div>
  </div>
  <div v-else-if="kind === 'InlineNotice'" class="pattern-example compact">
    <InlineNotice>计划记录不计入已完成统计。</InlineNotice>
    <InlineNotice :tone="opened ? 'success' : 'warning'">
      <span role="status">{{ opened ? '示例已确认。' : '有 1 项记录需要复查。' }}</span>
      <template #actions><Button size="sm" variant="outline" @click="opened = !opened">{{ opened ? '重置示例' : '确认示例' }}</Button></template>
    </InlineNotice>
  </div>
  <div v-else-if="kind === 'MessageHost'" class="pattern-example compact">
    <Button size="sm" @click="messages.success('已保存示例')">显示成功提示</Button>
    <Button size="sm" @click="messages.warning('请核对后重试')">显示警告提示</Button>
    <Button size="sm" @click="messages.error('保存示例失败')">显示错误提示</Button>
    <Button size="sm" @click="previewUndo">显示撤销提示</Button>
    <MessageHost :queue="messages" :dismiss-label="text => `关闭消息示例：${text}`" />
  </div>
  <div v-else-if="kind === 'QueueItem'" class="pattern-example compact">
    <div v-for="finish in queueFinishes" :key="finish.variant" class="finish-example">
      <span class="finish-label">{{ finish.label }}</span>
      <QueueItem :variant="finish.variant" title="检查同步范围" summary="发现两个尚未纳入备份的目录。" reference="RQ-021" time="8 分钟前">
        新加入的资料可在确认范围后纳入下一次同步。
        <template #actions>
          <Button size="sm" variant="primary" @click="details[finish.variant] = !details[finish.variant]">{{ details[finish.variant] ? '隐藏详情' : '查看详情' }}</Button>
        </template>
        <div v-if="details[finish.variant]" role="status">本次示例包含文档和备份两个目录。</div>
      </QueueItem>
    </div>
  </div>
  <div v-else-if="kind === 'ActivityStrip'" class="pattern-example compact">
    <div class="example-line"><span>最近 12 次运行</span><ActivityStrip label="从旧到新" :items="recent" /></div>
    <p>完整刻度为正常，短刻度为异常，空心刻度为缺失。</p>
  </div>
  <ul v-else-if="kind === 'StatusRow'" class="pattern-example compact example-list">
    <StatusRow as="li" title="资料索引" description="工作区 · 每 2 小时" status="正常" tone="success" :icon="ZhijianIcons.LibraryIcon">
      <template #activity><ActivityStrip label="最近 12 次运行，从旧到新" :items="sampleActivity('111111111111')" /></template>
    </StatusRow>
    <StatusRow as="li" title="本地备份" description="数据库 · 每日" status="待复查" tone="warning" :icon="ZhijianIcons.ArchiveIcon">
      <template #activity><ActivityStrip label="最近 12 次运行，从旧到新" :items="recent" /></template>
    </StatusRow>
  </ul>
  <div v-else class="pattern-example chart-example">
    <SegmentedControl v-model="range" label="图表数据场景" :options="ranges" />
    <div class="example-well chart-well">
      <IsometricBarChart v-if="kind === 'IsometricBarChart'" label="时段运行分布" :points="dotPoints"
        actual-label="已运行" :current-marker="`当前 ${sampleCurrentTime}`" :highlighted-event-id="sampleEventId" />
      <DotDistributionChart v-else label="时段运行分布" :points="dotPoints" actual-label="已运行" :current-marker="`当前 ${sampleCurrentTime}`" :highlighted-event-id="sampleEventId" />
    </div>
  </div>
</template>

<style scoped>
.pattern-example { display: grid; gap: 12px; min-inline-size: 0; }
.finish-example { display: grid; gap: 5px; }
.finish-label { font-size: 12px; color: var(--zj-ui-muted); }
.pattern-example.compact { inline-size: min(100%, 540px); }
.pattern-example > p { margin: 0; color: var(--zj-ui-muted); font-size: 12px; }
.example-line { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.indicator-sample > span { display: inline-flex; align-items: center; gap: 5px; }
.example-well { min-inline-size: 0; padding: 12px; border-radius: var(--zj-radius); background: #ecf2ed9c; color: var(--zj-ui-muted); font-size: 12px; }
.example-list { gap: 0; padding: 0; margin: 0; list-style: none; }
.chart-example { justify-items: start; }
.chart-well { inline-size: 100%; background: var(--zj-chart-reference-surface, #f2f4f5); }
</style>
