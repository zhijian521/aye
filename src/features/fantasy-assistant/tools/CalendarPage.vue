<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, PageHeading, SurfacePanel, TextField } from '../../../ui'
import { activitySchedule, chinaDay, dayTime, shiftDay } from './calendar'
import type { Alarms } from './alarms'

const { alarms } = defineProps<{ alarms: Alarms }>()
const selected = ref(chinaDay())
const search = ref('')
const message = ref('')
const validDay = computed(() => Number.isFinite(dayTime(selected.value)))
const upcoming = computed(() => activitySchedule(selected.value).filter(({ name }) => name.includes(search.value.trim())))
const sources = computed(() => new Set(alarms.records.value.map(({ source }) => source)))
function changeDay(day: string) {
  selected.value = day
  message.value = ''
}
function add(item: ReturnType<typeof activitySchedule>[number]) {
  if (alarms.save({ id: crypto.randomUUID(), name: item.name, at: item.at, repeat: 'once', enabled: true, source: item.id })) {
    message.value = `已添加 ${item.start} ${item.name} 闹钟。`
  } else message.value = alarms.error.value || '无法添加：活动已开始、闹钟已存在或本机闹钟数量已达上限。'
}
</script>

<template>
  <div class="workbench-view mh-tool">
    <PageHeading title="活动日历" description="北京时间（UTC+8） · 历史常规排期，不含临时调休、维护或服务器调整。随机活动仅供参考。" />
    <SurfacePanel class="mh-tool-panel">
      <div class="mh-tool-fields">
        <label class="zj-field"><span class="zj-field-label">查看日期</span><input :value="selected" class="zj-field-control" type="date" @input="changeDay(($event.target as HTMLInputElement).value)" /></label>
        <TextField v-model="search" label="筛选活动" maxlength="60" />
      </div>
      <div class="mh-tool-actions">
        <Button :disabled="!validDay || selected <= '0001-01-01'" @click="changeDay(shiftDay(selected, -1))">前一天</Button>
        <Button @click="changeDay(chinaDay())">今天</Button>
        <Button :disabled="!validDay || selected >= '9999-12-31'" @click="changeDay(shiftDay(selected, 1))">后一天</Button>
      </div>
      <p role="status">{{ message }}</p>
    </SurfacePanel>
    <SurfacePanel class="mh-tool-panel">
      <h2>{{ selected || '请选择日期' }} · 活动时段</h2>
      <ol v-if="upcoming.length" class="mh-tool-lines">
        <li v-for="item in upcoming" :key="item.id">
          <div><time class="mh-tool-time">{{ item.start }}{{ item.end ? `–${item.nextDay ? '次日 ' : ''}${item.end}` : '' }}</time> {{ item.name }} <small v-if="item.approximate">随机／待核对</small></div>
          <Button v-if="!item.approximate && item.at > alarms.now.value" :disabled="sources.has(item.id)" :aria-label="sources.has(item.id) ? `已添加 ${item.start} ${item.name}` : `提醒 ${item.start} ${item.name}`" @click="add(item)">{{ sources.has(item.id) ? '已添加' : '提醒我' }}</Button>
        </li>
      </ol>
      <p v-else>{{ validDay ? '没有符合条件的活动。' : '请选择有效日期。' }}</p>
    </SurfacePanel>
  </div>
</template>
<style src="./tools.css" scoped></style>
