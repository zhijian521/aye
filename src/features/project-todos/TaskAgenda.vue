<script setup lang="ts">
import { CalendarArrowDown, CalendarPlus, Check } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Checkbox, EmptyState, IconButton, InlineNotice, SurfacePanel, vTooltip } from '../../ui'
import TodoCardGrid from './TodoCardGrid.vue'
import { editTaskCommand, inboxProjectId, localDate, localDateAfter, planProgress, projectDisplayName, taskPlan } from './task-planning'

const props = defineProps<{
  view: 'today' | 'inbox' | 'upcoming' | 'search'
  query?: string
  projects: TodoProject[]
  busy: boolean
  save: (command: ProjectTodoCommand) => Promise<string>
}>()
const emit = defineEmits<{ openTask: [project: TodoProject, task: ProjectTask]; returnFocus: [] }>()
const agenda = useTemplateRef<HTMLElement>('agenda')
const error = ref('')
const feedback = ref('')
const now = ref(new Date())
let timer: ReturnType<typeof setInterval>

const today = computed(() => localDate(now.value))
const midnightCheck = () => { now.value = new Date() }
onMounted(() => {
  timer = setInterval(midnightCheck, 30_000)
  window.addEventListener('focus', midnightCheck)
})
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('focus', midnightCheck)
})

type AgendaRow = { project: TodoProject; task: ProjectTask; progress: string | undefined }
const sections = computed(() => {
  const overdue: AgendaRow[] = []
  const scheduled: AgendaRow[] = []
  const inbox: AgendaRow[] = []
  const completed: AgendaRow[] = []
  const matches: AgendaRow[] = []
  const upcoming = new Map<string, AgendaRow[]>()
  const limit = localDateAfter(7, now.value)
  const query = props.query?.trim().toLocaleLowerCase()
  for (const project of props.projects) {
    if ((project.archived && props.view !== 'search') || (props.view === 'inbox' && project.id !== inboxProjectId)) continue
    for (const task of project.tasks) {
      const row = { project, task, progress: planProgress(task) }
      if (props.view === 'search') {
        if (query && [task.title, task.description].some(value => value.toLocaleLowerCase().includes(query))) matches.push(row)
      } else if (props.view === 'inbox') {
        if (task.completed) completed.push(row)
        else inbox.push(row)
      } else if (!task.completed && props.view === 'upcoming') {
        const date = [task.plan?.date, task.dueDate].filter((value): value is string => !!value && value > today.value && value <= limit).sort()[0]
        if (date) {
          const rows = upcoming.get(date)
          if (rows) rows.push(row)
          else upcoming.set(date, [row])
        }
      } else if (!task.completed) {
        if (task.dueDate && task.dueDate < today.value) overdue.push(row)
        else if (task.dueDate === today.value || (task.plan?.date && task.plan.date <= today.value)) scheduled.push(row)
      }
    }
  }
  if (props.view === 'search') return matches.length ? [{ id: 'matches', label: '匹配的任务', rows: matches }] : []
  if (props.view === 'upcoming') return [...upcoming.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => ({ id: date, label: date, rows }))
  overdue.sort((a, b) => (a.task.dueDate ?? '').localeCompare(b.task.dueDate ?? ''))
  return (props.view === 'today'
    ? [{ id: 'overdue', label: '已逾期', rows: overdue }, { id: 'scheduled', label: '今天要做', rows: scheduled }]
    : [{ id: 'inbox', label: '待整理', rows: inbox }, { id: 'completed', label: '已完成', rows: completed }])
    .filter(section => section.rows.length)
})

const empty = computed(() => ({
  today: ['今天暂无任务', '添加一条任务，或在项目里选一个计划处理日。'],
  inbox: ['暂无代办任务', '先记下任务，也可以之后再移入项目。'],
  upcoming: ['未来 7 天暂无已安排的任务', '给任务设置计划日或截止日，就能在此查看近期安排。'],
  search: ['没有匹配的任务', '试试其他标题或说明关键词。'],
})[props.view])

function taskKey(project: TodoProject, task: ProjectTask) {
  return `${project.id}:${task.id}`
}

async function runCardAction(event: MouseEvent, key: string, command: ProjectTodoCommand, confirmation: string) {
  if (props.busy) return
  const trigger = event.currentTarget
  const wasFocused = trigger === document.activeElement
  const cards = Array.from(agenda.value?.querySelectorAll<HTMLElement>('[data-task-key]') ?? [])
  const index = cards.findIndex(card => card.dataset.taskKey === key)
  feedback.value = ''
  error.value = await props.save(command)
  if (!error.value) feedback.value = confirmation
  await nextTick()
  // 某些操作会移除按钮或整张卡片。用户已移走焦点时，不抢回焦点。
  if (!wasFocused || !(trigger instanceof HTMLElement) || trigger.isConnected || document.activeElement !== document.body || !agenda.value) return
  const updated = agenda.value.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"]`)
  const closest = updated ?? cards.slice(index + 1).find(card => card.isConnected) ?? cards.slice(0, index).reverse().find(card => card.isConnected)
  const selector = command.type === 'task.complete' ? 'input[type="checkbox"], .agenda-title' : '.agenda-title'
  const target = closest?.querySelector<HTMLElement>(selector)
  if (target) target.focus()
  else emit('returnFocus')
}

function complete(project: TodoProject, task: ProjectTask, event: MouseEvent) {
  return runCardAction(event, taskKey(project, task), { type: 'task.complete', projectId: project.id, id: task.id, completed: !task.completed },
    task.completed ? `已恢复：${task.title}` : `已完成：${task.title}`)
}

function quickPlanAction(section: string, task: ProjectTask) {
  if (section === 'inbox' && (!task.plan?.date || task.plan.date > today.value) && (!task.dueDate || task.dueDate > today.value)) return '安排今天'
  if (section === 'scheduled' && task.plan?.date && task.plan.date <= today.value && task.dueDate !== today.value) return '移到明天'
}

function quickPlan(section: string, project: TodoProject, task: ProjectTask, event: MouseEvent) {
  const action = quickPlanAction(section, task)
  if (!action || props.busy) return
  const date = localDateAfter(action === '移到明天' ? 1 : 0)
  return runCardAction(event, taskKey(project, task), { ...editTaskCommand(project.id, task),
    plan: taskPlan(date, task.plan?.checklist ?? [], task.plan?.link ?? null) },
  `已安排到${action === '移到明天' ? '明天' : '今天'}：${task.title}`)
}
</script>

<template>
  <div ref="agenda" class="task-agenda">
    <InlineNotice v-if="error" role="alert" tone="warning">未保存 · {{ error }}</InlineNotice>
    <p v-if="feedback" class="agenda-feedback" role="status"><Check class="zj-icon" aria-hidden="true" />{{ feedback }}</p>

    <EmptyState v-if="!sections.length" :title="empty[0]" :description="empty[1]" />
    <section v-for="section in sections" :key="section.id" class="agenda-section" :aria-label="section.label">
      <header class="agenda-section-header">
        <h2>{{ section.label }}</h2>
        <span>{{ section.rows.length }}</span>
      </header>
      <TodoCardGrid as="ul" role="list">
        <SurfacePanel v-for="{ project, task, progress } in section.rows" :key="`${project.id}:${task.id}`" as="li" class="agenda-card" :data-task-key="taskKey(project, task)">
          <div class="agenda-card-heading">
            <Checkbox v-if="!project.archived" label="" :model-value="task.completed" :aria-disabled="busy"
              :aria-label="`${task.completed ? '恢复' : '完成'}任务：${task.title}`" @click.prevent="complete(project, task, $event)" />
            <div class="agenda-task">
              <button class="agenda-title" type="button" aria-haspopup="dialog" :aria-disabled="busy"
                @click="!busy && emit('openTask', project, task)">{{ task.title }}</button>
              <span v-if="view !== 'inbox'">{{ projectDisplayName(project) }}{{ project.archived ? ' · 已归档' : '' }}{{ task.completed ? ' · 已完成' : '' }}</span>
            </div>
            <IconButton v-if="quickPlanAction(section.id, task)" v-tooltip="quickPlanAction(section.id, task)"
              class="agenda-plan-action" size="sm" variant="ghost" :aria-disabled="busy"
              :icon="section.id === 'scheduled' ? CalendarArrowDown : CalendarPlus"
              :label="`${quickPlanAction(section.id, task)}：${task.title}`" @click="quickPlan(section.id, project, task, $event)" />
          </div>
          <div v-if="progress || task.dueDate || (task.plan?.date && view !== 'today')" class="agenda-meta">
            <span v-if="progress" :aria-label="`检查项 ${progress}`">{{ progress }}</span>
            <time v-if="task.dueDate" :datetime="task.dueDate" :class="{ 'is-overdue': section.id === 'overdue' }">截止 {{ task.dueDate }}</time>
            <time v-if="task.plan?.date && view !== 'today'" :datetime="task.plan.date">计划 {{ task.plan.date }}</time>
          </div>
        </SurfacePanel>
      </TodoCardGrid>
    </section>
  </div>
</template>

<style scoped>
.task-agenda, .agenda-section { display: grid; align-content: start; gap: 12px; min-inline-size: 0; }
.task-agenda { gap: 16px; }
.agenda-feedback, .agenda-section-header { display: flex; align-items: center; gap: 8px; }
.agenda-section h2 { font-size: 15px; font-weight: 400; margin: 0; }
.agenda-section-header { padding-block-end: 6px; border-block-end: 1px solid var(--zj-border); }
.agenda-section-header span {
  padding: 1px 7px;
  border-radius: 1rem;
  background: var(--zj-border);
  color: var(--zj-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.agenda-feedback { font-size: 12px; color: var(--zj-muted); margin: 0; overflow-wrap: anywhere; }
.agenda-card { --zj-panel-padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.agenda-card-heading { display: flex; align-items: start; gap: 8px; }
.agenda-card-heading > label { flex: none; margin-block-start: 2px; }
.agenda-task { display: grid; gap: 2px; min-inline-size: 0; overflow-wrap: anywhere; }
.agenda-title { justify-self: start; text-align: start; border: 0; border-radius: 3px; padding: 1px 0; color: inherit; background: transparent; }
.agenda-title:hover { text-decoration: underline; }
.agenda-task span, .agenda-meta { color: var(--zj-muted); font-size: 12px; }
.agenda-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin-block-start: auto; padding-block-start: 6px; border-block-start: 1px solid var(--zj-border); }
.agenda-plan-action { --zj-icon-size: 15px; margin-inline-start: auto; color: var(--zj-muted); }
.agenda-plan-action:is(:hover, :focus-visible) { color: var(--zj-ink); }
.is-overdue { color: var(--zj-status-danger-ink, #772c31); }
</style>
