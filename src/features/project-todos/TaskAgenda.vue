<script setup lang="ts">
import { CalendarDays, Check, Inbox, Plus } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, EmptyState, InlineNotice, SurfacePanel } from '../../ui'
import { createProjectTodoId } from './local-project-todos'
import { editTaskCommand, inboxProjectId, inboxTitle, localDate, planProgress, taskPlan } from './task-planning'

const props = defineProps<{
  view: 'today' | 'inbox'
  projects: TodoProject[]
  busy: boolean
  save: (command: ProjectTodoCommand) => Promise<string>
}>()
const emit = defineEmits<{ openTask: [project: TodoProject, task: ProjectTask] }>()
const entry = useTemplateRef<HTMLInputElement>('entry')
const title = ref('')
const error = ref('')
const feedback = ref('')
const now = ref(new Date())
let draftId: string | undefined
let timer: ReturnType<typeof setInterval>

const today = computed(() => localDate(now.value))
const dateLabel = computed(() => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(now.value))
const midnightCheck = () => { now.value = new Date() }
onMounted(() => {
  timer = setInterval(midnightCheck, 30_000)
  window.addEventListener('focus', midnightCheck)
})
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('focus', midnightCheck)
})

const sections = computed(() => {
  const overdue = []
  const scheduled = []
  const inbox = []
  const completed = []
  for (const project of props.projects) {
    if (project.archived || (props.view === 'inbox' && project.id !== inboxProjectId)) continue
    for (const task of project.tasks) {
      const row = { project, task, progress: planProgress(task) }
      if (props.view === 'inbox') {
        if (task.completed) completed.push(row)
        else inbox.push(row)
      } else if (!task.completed) {
        if (task.dueDate && task.dueDate < today.value) overdue.push(row)
        else if (task.dueDate === today.value || (task.plan?.date && task.plan.date <= today.value)) scheduled.push(row)
      }
    }
  }
  overdue.sort((a, b) => (a.task.dueDate ?? '').localeCompare(b.task.dueDate ?? ''))
  return (props.view === 'today'
    ? [{ id: 'overdue', label: '已逾期', rows: overdue }, { id: 'scheduled', label: '今天要做', rows: scheduled }]
    : [{ id: 'inbox', label: '待整理', rows: inbox }, { id: 'completed', label: '已完成', rows: completed }])
    .filter(section => section.rows.length)
})

async function addTask() {
  const value = title.value.trim()
  if (!value || props.busy) return
  draftId ??= createProjectTodoId()
  const date = props.view === 'today' ? localDate() : null
  feedback.value = ''
  error.value = await props.save({ type: 'task.create', projectId: inboxProjectId, id: draftId, title: value,
    ...(date && { plan: { date, checklist: [], link: null } }) })
  if (error.value) return
  title.value = ''
  draftId = undefined
  feedback.value = `已添加：${value}`
  entry.value?.focus()
}

async function complete(project: TodoProject, task: ProjectTask, event: MouseEvent) {
  if (props.busy) return
  const trigger = event.currentTarget
  feedback.value = ''
  error.value = await props.save({ type: 'task.complete', projectId: project.id, id: task.id, completed: !task.completed })
  if (error.value) return
  feedback.value = task.completed ? `已恢复：${task.title}` : `已完成：${task.title}`
  await nextTick()
  if (trigger instanceof HTMLElement && !trigger.isConnected && document.activeElement === document.body) entry.value?.focus()
}

async function scheduleTomorrow(project: TodoProject, task: ProjectTask, event: MouseEvent) {
  if (props.busy) return
  const trigger = event.currentTarget
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  feedback.value = ''
  error.value = await props.save({ ...editTaskCommand(project.id, task),
    plan: taskPlan(localDate(tomorrow), task.plan?.checklist ?? [], task.plan?.link ?? null) })
  if (error.value) return
  feedback.value = `已安排到明天：${task.title}`
  await nextTick()
  if (trigger instanceof HTMLElement && !trigger.isConnected && document.activeElement === document.body) entry.value?.focus()
}
</script>

<template>
  <div class="task-agenda">
    <SurfacePanel as="section" variant="quiet" class="agenda-entry" :aria-label="view === 'today' ? '安排今天' : '快速收集'">
      <header class="agenda-heading">
        <component :is="view === 'today' ? CalendarDays : Inbox" class="zj-icon" aria-hidden="true" />
        <h2>{{ view === 'today' ? dateLabel : inboxTitle }}</h2>
      </header>
      <form class="quick-capture" @submit.prevent="addTask">
        <input ref="entry" v-model="title" class="zj-field-control" maxlength="80"
          :aria-label="view === 'today' ? '今天的任务标题' : '收件箱任务标题'"
          :placeholder="view === 'today' ? '添加今天要做的事' : '记下一件待办'"
          :readonly="busy" required @input="draftId = undefined" />
        <Button type="submit" variant="primary" size="sm" :disabled="busy || !title.trim()">
          <template #icon><Plus class="zj-icon" aria-hidden="true" /></template>
          添加任务
        </Button>
      </form>
      <InlineNotice v-if="error" role="alert" tone="warning">未保存 · {{ error }}</InlineNotice>
      <p v-if="feedback" class="agenda-feedback" role="status"><Check class="zj-icon" aria-hidden="true" />{{ feedback }}</p>
    </SurfacePanel>

    <EmptyState v-if="!sections.length" :title="view === 'today' ? '今天暂无待办' : '收件箱是空的'"
      :description="view === 'today' ? '添加一条任务，或在项目里选一个计划处理日。' : '先记下标题，整理时再选所属项目。'" />
    <SurfacePanel v-for="section in sections" :key="section.id" as="section" variant="quiet" class="agenda-section" :aria-label="section.label">
      <h2>{{ section.label }} <span>{{ section.rows.length }}</span></h2>
      <ul class="agenda-list">
        <li v-for="{ project, task, progress } in section.rows" :key="`${project.id}:${task.id}`" class="agenda-row">
          <Checkbox label="" :model-value="task.completed" :aria-disabled="busy"
            :aria-label="`${task.completed ? '恢复' : '完成'}任务：${task.title}`" @click.prevent="complete(project, task, $event)" />
          <div class="agenda-task">
            <button class="agenda-title" type="button" aria-haspopup="dialog" :aria-disabled="busy"
              @click="!busy && emit('openTask', project, task)">{{ task.title }}</button>
            <span v-if="view === 'today'">{{ project.title }}</span>
          </div>
          <div class="agenda-meta">
            <span v-if="progress" :aria-label="`检查项 ${progress}`">{{ progress }}</span>
            <time v-if="task.dueDate" :datetime="task.dueDate" :class="{ 'is-overdue': section.id === 'overdue' }">截止 {{ task.dueDate }}</time>
            <time v-if="task.plan?.date && view === 'inbox'" :datetime="task.plan.date">计划 {{ task.plan.date }}</time>
            <Button v-if="section.id === 'scheduled' && task.plan?.date && task.plan.date <= today && task.dueDate !== today"
              size="sm" variant="ghost" :aria-disabled="busy" @click="scheduleTomorrow(project, task, $event)">移到明天</Button>
          </div>
        </li>
      </ul>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.task-agenda { display: grid; align-content: start; gap: 12px; inline-size: min(100%, 58rem); min-inline-size: 0; }
.agenda-entry, .agenda-section { --zj-panel-padding: clamp(12px, 2.5vw, 20px); display: grid; gap: 12px; min-inline-size: 0; }
.agenda-heading, .agenda-feedback { display: flex; align-items: center; gap: 9px; }
.agenda-heading .zj-icon { --zj-icon-size: 18px; color: var(--zj-muted); }
.agenda-heading h2, .agenda-section h2 { font-size: 15px; font-weight: 400; margin: 0; }
.agenda-section h2 span { margin-inline-start: 5px; color: var(--zj-muted); font-size: 12px; }
.quick-capture { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.quick-capture input { min-inline-size: 0; }
.agenda-feedback { font-size: 12px; color: var(--zj-muted); margin: 0; overflow-wrap: anywhere; }
.agenda-list { list-style: none; margin: 0; padding: 0; }
.agenda-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding-block: 8px; border-block-start: 1px solid var(--zj-border); }
.agenda-task { display: grid; gap: 2px; min-inline-size: 0; }
.agenda-title { justify-self: start; text-align: start; border: 0; border-radius: 3px; padding: 3px 0; color: inherit; background: transparent; overflow-wrap: anywhere; }
.agenda-title:hover { text-decoration: underline; }
.agenda-task span, .agenda-meta { color: var(--zj-muted); font-size: 12px; }
.agenda-meta { display: flex; align-items: center; justify-content: end; gap: 4px 9px; flex-wrap: wrap; }
.is-overdue { color: var(--zj-status-danger-ink, #772c31); }
@media (max-width: 540px) {
  .agenda-row { grid-template-columns: auto minmax(0, 1fr); gap: 3px 8px; }
  .agenda-meta { grid-column: 2; justify-content: start; }
}
</style>
