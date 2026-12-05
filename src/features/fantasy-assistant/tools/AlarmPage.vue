<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, Dialog, SelectField, SurfacePanel, Switch, TextField } from '../../../ui'
import { chinaDay, chinaMoment } from './calendar'
import type { Alarm, Alarms, Repeat } from './alarms'
import ToolHeading from './ToolHeading.vue'

const { alarms } = defineProps<{ back?: () => void; alarms: Alarms }>()
const { records, now, error } = alarms
const formatted = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
const repeats = [{ value: 'once', label: '仅一次' }, { value: 'daily', label: '每天' }, { value: 'weekly', label: '每周' }]
const rows = computed(() => [...records.value].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.at - b.at))
const open = ref(false)
const editing = ref<Alarm>()
const removing = ref<Alarm>()
const name = ref('')
const day = ref('')
const time = ref('')
const repeat = ref<Repeat>('once')
const enableOnSave = ref(false)
const message = ref('')
function edit(item?: Alarm, enable = false) {
  enableOnSave.value = enable
  editing.value = item
  removing.value = undefined
  name.value = item?.name ?? ''
  const next = item?.at ?? Date.now() + 60_000
  day.value = chinaDay(next)
  time.value = formatted.format(next).slice(-5)
  repeat.value = item?.repeat ?? 'once'
  message.value = ''
  open.value = true
}
function submit() {
  if (removing.value) {
    if (alarms.remove(removing.value.id)) open.value = false
    return
  }
  const at = chinaMoment(day.value, time.value)
  if (!name.value.trim() || !Number.isFinite(at) || at <= Date.now()) {
    message.value = '请输入名称和未来的北京时间。'
    return
  }
  if (alarms.save({ id: editing.value?.id ?? crypto.randomUUID(), source: editing.value?.source, name: name.value.trim(), at, repeat: repeat.value, enabled: enableOnSave.value || (editing.value?.enabled ?? true) })) open.value = false
  else message.value = error.value || '最多保存 100 条闹钟，已存在的活动不会重复添加。'
}
function toggle(item: Alarm) {
  if (!item.enabled && item.at <= Date.now()) return edit(item, true)
  if (!alarms.save({ ...item, enabled: !item.enabled })) message.value = error.value || '闹钟已过期，请编辑时间。'
}
function countdown(at: number) {
  const minutes = Math.max(0, Math.ceil((at - now.value) / 60_000))
  if (minutes >= 1440) return `还有 ${Math.floor(minutes / 1440)} 天 ${Math.floor(minutes % 1440 / 60)} 小时`
  if (minutes >= 60) return `还有 ${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
  return `还有 ${minutes} 分`
}
</script>

<template>
  <div class="workbench-view mh-tool">
    <ToolHeading :back="back" title="闹钟" description="按北京时间设置。Aye 开启时在工作台横幅提醒；关闭应用不会发出通知。">
      <template #actions><Button variant="primary" @click="edit()">新增闹钟</Button></template>
    </ToolHeading>
    <p v-if="error || (!open && message)" role="alert">{{ error || message }}</p>
    <ul v-if="rows.length" class="mh-tool-cards mh-tool-list" aria-label="我的提醒">
      <li v-for="item in rows" :key="item.id">
        <SurfacePanel as="article" variant="quiet" class="mh-tool-panel">
          <header class="mh-tool-head">
            <time class="alarm-time" :datetime="new Date(item.at).toISOString()">{{ formatted.format(item.at).slice(-5) }}</time>
            <Switch :label="`启用 ${item.name}`" :model-value="item.enabled" @update:model-value="toggle(item)" />
          </header>
          <h2>{{ item.name }}</h2>
          <small>{{ formatted.format(item.at) }} · {{ repeats.find(({ value }) => value === item.repeat)?.label }}</small>
          <footer class="mh-tool-head">
            <span>{{ item.enabled ? countdown(item.at) : '已暂停' }}</span>
            <div class="mh-tool-actions">
              <Button size="sm" variant="ghost" :aria-label="`编辑 ${item.name}`" @click="edit(item)">编辑</Button>
              <Button size="sm" variant="ghost" :aria-label="`删除 ${item.name}`" @click="removing = item; message = ''; open = true">删除</Button>
            </div>
          </footer>
        </SurfacePanel>
      </li>
    </ul>
    <SurfacePanel v-else class="mh-tool-panel" variant="quiet">没有闹钟。可在这里添加，也可从活动日历添加开场提醒。</SurfacePanel>
    <Dialog v-model:open="open" :title="removing ? '删除闹钟' : editing ? '编辑闹钟' : '新增闹钟'">
      <form class="mh-tool-stack" @submit.prevent="submit">
        <p v-if="removing">删除「{{ removing.name }}」？</p>
        <template v-else>
          <TextField v-model="name" label="闹钟名称" maxlength="80" required autofocus />
          <div class="mh-tool-fields">
            <label class="zj-field"><span class="zj-field-label">日期（北京时间）</span><input v-model="day" class="zj-field-control" type="date" required /></label>
            <label class="zj-field"><span class="zj-field-label">时间（北京时间）</span><input v-model="time" class="zj-field-control" type="time" required /></label>
          </div>
          <SelectField v-model="repeat" label="重复" :options="repeats" />
        </template>
        <p v-if="message || error" role="alert">{{ message || error }}</p>
        <div class="mh-tool-actions"><Button @click="open = false">取消</Button><Button variant="primary" type="submit">{{ removing ? '确认删除' : '保存闹钟' }}</Button></div>
      </form>
    </Dialog>
  </div>
</template>
<style src="./tools.css" scoped></style>

<style scoped>
.alarm-time { font-size: 25px; font-variant-numeric: tabular-nums; }
</style>
