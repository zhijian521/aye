<script setup lang="ts">
import { computed, reactive, ref } from 'vue'

import type { ProjectTodoCommand } from '../../contracts/project-todos'
import { Button, DateTimeField, Dialog, InlineNotice, SelectField, TextareaField, TextField } from '../../ui'
import { createProjectTodoId } from './local-project-todos'
import { inboxProjectId, localDate, localDateAfter, taskCaptureTitles, taskLink, taskLinkLimit, taskPlan } from './task-planning'

const props = defineProps<{
  busy: boolean
  destinations: { value: string; label: string }[]
  save: (command: ProjectTodoCommand) => Promise<string>
}>()
type CaptureView = keyof typeof taskCaptureTitles
type Draft = {
  title: string; date?: string; dueDate: string; projectId: string; description: string; link: string
  attempt?: { id: string; key: string }
}
const titleLabels = { today: '今天的任务标题', upcoming: '计划任务标题', inbox: '代办任务标题' }
const drafts = new Map<CaptureView, Draft>()
const draft = ref<Draft>()
const view = ref<CaptureView>('today')
const suggestedDate = ref('')
const plannedDate = computed({
  get: () => draft.value?.date ?? suggestedDate.value,
  set: date => { if (draft.value) draft.value.date = date },
})
const firstDay = ref('')
const lastDay = ref('')
const open = ref(false)
const error = ref('')
const linkError = ref('')
const announcement = ref('')

function setDateRange(now: Date) {
  firstDay.value = localDateAfter(1, now)
  lastDay.value = localDateAfter(7, now)
}

function show(target: CaptureView) {
  if (props.busy) return
  const saved = drafts.get(target)
  view.value = target
  error.value = ''
  linkError.value = ''
  announcement.value = ''
  const now = new Date()
  setDateRange(now)
  suggestedDate.value = target === 'upcoming' ? firstDay.value : target === 'today' ? localDate(now) : ''
  draft.value = saved ?? reactive({ title: '', dueDate: '', projectId: inboxProjectId, description: '', link: '' })
  if (!saved) drafts.set(target, draft.value)
  open.value = true
}

function reset() {
  drafts.clear()
  draft.value = undefined
  announcement.value = ''
  open.value = false
}

defineExpose({ show, reset, isOpen: open })

async function submit() {
  const target = view.value
  const current = draft.value
  const title = current?.title.trim()
  if (props.busy || !current || !title) return
  const { dueDate, projectId } = current
  const date = plannedDate.value
  if (target === 'upcoming') {
    setDateRange(new Date())
    if (!date || date < firstDay.value || date > lastDay.value) {
      error.value = '请选择未来 7 天内的日期。'
      return
    }
  }
  if (!props.destinations.some(option => option.value === projectId)) {
    error.value = '所选项目已归档或不存在，请重新选择。'
    return
  }
  const link = current.link.trim()
  if (link && !taskLink(link)) {
    linkError.value = '请输入完整的 HTTP 或 HTTPS 链接。'
    return
  }
  const description = current.description.trim()
  const plan = taskPlan(date || null, [], link || null)
  const key = JSON.stringify([title, projectId, plan, dueDate, description])
  const id = current.attempt?.key === key ? current.attempt.id : createProjectTodoId()
  current.date = date
  current.attempt = { id, key }
  error.value = ''
  linkError.value = ''
  const result = await props.save({ type: 'task.create', projectId, id, title,
    ...(description && { description }), ...(dueDate && { dueDate }), ...(plan && { plan }) })
  if (drafts.get(target) !== current) return
  if (result) {
    error.value = result
    return
  }
  drafts.delete(target)
  open.value = false
  announcement.value = `已添加：${title}`
}
</script>

<template>
  <Dialog v-if="draft" v-model:open="open" :title="taskCaptureTitles[view]" :dismissible="!busy">
    <form v-if="draft" class="capture-form" @submit.prevent="submit">
      <TextField v-model="draft.title" :label="titleLabels[view]" maxlength="80" :readonly="busy" autofocus required />
      <SelectField v-if="destinations.length > 1 || draft.projectId !== inboxProjectId" v-model="draft.projectId" label="所属项目" :options="destinations" :disabled="busy" required />
      <div class="capture-dates">
        <DateTimeField v-model="plannedDate" label="计划处理日" :min="view === 'upcoming' ? firstDay : '0001-01-01'"
          :max="view === 'upcoming' ? lastDay : '9999-12-31'" :readonly="busy" :required="view === 'upcoming'" />
        <DateTimeField v-model="draft.dueDate" label="截止日期（可选）" min="0001-01-01" max="9999-12-31" :readonly="busy" />
      </div>
      <TextareaField v-model="draft.description" label="待办说明" :rows="3" maxlength="1500" placeholder="记录背景、要求或下一步" :readonly="busy" />
      <TextField v-model="draft.link" type="url" label="关联链接（可选）" placeholder="https://…" :maxlength="taskLinkLimit"
        :readonly="busy" :error="linkError" @update:model-value="linkError = ''" />
      <InlineNotice v-if="error" role="alert" tone="warning">未保存 · {{ error }}</InlineNotice>
      <div class="capture-actions">
        <Button size="sm" :disabled="busy" @click="open = false">取消</Button>
        <Button size="sm" variant="primary" type="submit" :aria-disabled="busy || !draft.title.trim()">保存待办</Button>
      </div>
    </form>
  </Dialog>
  <p class="capture-announcement" role="status">{{ announcement }}</p>
</template>

<style scoped>
.capture-form, .capture-dates { display: grid; gap: 12px; }
.capture-dates { grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); }
.capture-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.capture-announcement { position: absolute; inline-size: 1px; block-size: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); }
</style>
