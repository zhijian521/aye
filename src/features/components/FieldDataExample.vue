<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { Button, ConfirmDialog, DataTable, DateTimeField, Disclosure, FileField, ProgressIndicator, TextareaField } from '../../ui'

defineProps<{ kind: string }>()
const day = ref('2026-12-05')
const month = ref('2026-12')
const time = ref('09:30')
const note = ref('')
const file = shallowRef<File | null>(null)
const open = ref(false)
const confirmed = ref(false)
const percent = ref(65)
const columns = [{ key: 'period', label: '时段' }, { key: 'count', label: '次数', numeric: true }, { key: 'change', label: '变化', numeric: true }]
const rows = [{ id: 'am', cells: { period: '上午', count: 16, change: '+4' } }, { id: 'pm', cells: { period: '下午', count: 0, change: -2 } }]
</script>

<template>
  <div v-if="kind === 'DateTimeField'" class="date-fields">
    <DateTimeField v-model="day" label="日期" min="2026-12-01" max="2027-01-31" step="2" description="每隔两天可选一次" /><DateTimeField v-model="month" type="month" label="月份" /><DateTimeField v-model="time" type="time" label="时间" />
  </div>
  <TextareaField v-else-if="kind === 'TextareaField'" v-model="note" label="示例备注" maxlength="120" :description="`${note.length} / 120 字`" />
  <FileField v-else-if="kind === 'FileField'" v-model="file" label="示例文件" choose-label="选取示例" empty-label="未选取示例文件" clear-aria-label="清除示例文件" description="只显示本地选择，不会上传。" />
  <Disclosure v-else-if="kind === 'Disclosure'" summary="查看统计口径">仅统计当前范围内已完成的记录。</Disclosure>
  <template v-else-if="kind === 'ConfirmDialog'">
    <Button @click="confirmed = false; open = true">打开确认弹窗</Button>
    <ConfirmDialog v-model:open="open" title="清除示例记录" description="仅演示确认操作，不会删除本机记录。" confirm-label="确认清除" cancel-label="保留示例" @confirm="confirmed = true; open = false" />
    <p v-if="confirmed" role="status">已确认示例操作。</p>
  </template>
  <DataTable v-else-if="kind === 'DataTable'" label="示例时段统计" :columns="columns" :rows="rows" />
  <div v-else class="progress-demo">
    <ProgressIndicator shape="ring" label="示例总体进度" :percent="percent" />
    <div><ProgressIndicator label="示例刻度进度" :percent="percent" /><label>调整进度 <input v-model.number="percent" type="range" min="0" max="100" /></label></div>
  </div>
</template>

<style scoped>
.date-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); gap: 10px; }
.progress-demo { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; }
.progress-demo label { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-block-start: 8px; font-size: 12px; }
.progress-demo input { accent-color: var(--zj-focus); }
</style>
