<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, Dialog, SurfacePanel, TextField } from '../../../ui'
import ToolHeading from './ToolHeading.vue'
import { activitySchedule, chinaDay, dayTime, shiftDay } from './calendar'
import type { Alarms } from './alarms'

const { alarms } = defineProps<{ title: string; back: () => void; alarms: Alarms }>()
const selected = ref(chinaDay())
const search = ref('')
const message = ref('')
const validDay = computed(() => Number.isFinite(dayTime(selected.value)))
const upcoming = computed(() => activitySchedule(selected.value).filter(({ name }) => name.includes(search.value.trim())))
type Slot = ReturnType<typeof activitySchedule>[number]
const picked = ref<Slot[]>()
const reminderOpen = ref(false)
const groups = computed(() => {
  const byActivity = new Map<string, Slot[]>()
  for (const item of upcoming.value) {
    const slots = byActivity.get(item.activityId) ?? []
    slots.push(item)
    byActivity.set(item.activityId, slots)
  }
  const daily = (slots: Slot[]) => slots[0].frequency === 'daily' || slots[0].frequency === 'hourly'
  return [{ label: '日常活动', cards: [...byActivity.values()].filter(daily) }, { label: '周常与限时活动', cards: [...byActivity.values()].filter((slots) => !daily(slots)) }]
})
const timeText = ({ start, end, nextDay }: Slot) => `${start}${end ? `–${nextDay ? '次日 ' : ''}${end}` : ''}`
function showReminder(slots: Slot[]) {
  picked.value = slots
  message.value = ''
  reminderOpen.value = true
}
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
  <div class="mh-tool">
    <ToolHeading :title="title" :back="back" description="北京时间 · 常规排期，仅供参考。">
      <template #actions>
        <Button :disabled="!validDay || selected <= '0001-01-01'" @click="changeDay(shiftDay(selected, -1))">前一天</Button>
        <Button @click="changeDay(chinaDay())">今天</Button>
        <Button :disabled="!validDay || selected >= '9999-12-31'" @click="changeDay(shiftDay(selected, 1))">后一天</Button>
      </template>
    </ToolHeading>
    <SurfacePanel class="mh-tool-panel" variant="quiet">
      <div class="mh-tool-fields">
        <label class="zj-field"><span class="zj-field-label">查看日期</span><input :value="selected" class="zj-field-control" type="date" @input="changeDay(($event.target as HTMLInputElement).value)" /></label>
        <TextField v-model="search" label="筛选活动" maxlength="60" />
      </div>
    </SurfacePanel>
    <section v-for="group in groups.filter(({ cards }) => cards.length)" :key="group.label" class="mh-tool-stack" :aria-label="group.label">
      <h2 class="mh-tool-group-title">{{ group.label }} <small>{{ group.cards.length }}</small></h2>
      <div class="mh-tool-cards">
        <SurfacePanel v-for="slots in group.cards" :key="slots[0].activityId" as="article" variant="quiet" class="mh-tool-panel">
          <header class="mh-tool-head"><h3>{{ slots[0].name }}</h3><small v-if="slots[0].approximate">随机／待核对</small></header>
          <p class="mh-tool-time">{{ timeText(slots.find(({ at }) => at > alarms.now.value) ?? slots[0]) }}</p>
          <div class="mh-tool-head">
            <small>{{ slots.length }} 个时段</small>
            <Button size="sm" aria-haspopup="dialog" :aria-label="`查看${slots[0].name}场次`" @click="showReminder(slots)">场次与提醒</Button>
          </div>
        </SurfacePanel>
      </div>
    </section>
    <p v-if="!upcoming.length">{{ validDay ? '没有符合条件的活动。' : '请选择有效日期。' }}</p>
    <Dialog v-model:open="reminderOpen" :title="picked?.[0].name || '活动场次'" description="选择一个尚未开始的场次添加开场提醒。" size="lg">
      <ol v-if="picked" class="mh-tool-lines" aria-label="活动场次">
        <li v-for="item in picked" :key="item.id">
          <time class="mh-tool-time">{{ timeText(item) }}</time>
          <small v-if="item.approximate">该时段未确认</small>
          <small v-else-if="item.at <= alarms.now.value">已开始</small>
          <Button v-else :disabled="sources.has(item.id)" :aria-label="sources.has(item.id) ? `已添加 ${item.start} ${item.name}` : `提醒 ${item.start} ${item.name}`" @click="add(item)">{{ sources.has(item.id) ? '已添加' : '提醒我' }}</Button>
        </li>
      </ol>
      <p role="status">{{ message }}</p>
    </Dialog>
  </div>
</template>
<style src="./tools.css" scoped></style>
