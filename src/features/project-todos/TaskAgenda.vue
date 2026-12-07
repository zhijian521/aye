<script setup lang="ts">
import { CalendarArrowDown, CalendarPlus } from '@lucide/vue'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue'

import type { ProjectTask, ProjectTodoCommand, TodoProject } from '../../contracts/project-todos'
import { Button, Checkbox, Dialog, EmptyState, IconButton, SurfacePanel, vTooltip } from '../../ui'
import TaskDeleteButton from './TaskDeleteButton.vue'
import TodoCardGrid from './TodoCardGrid.vue'
import { editTaskCommand, inboxProjectId, localDate, localDateAfter, planProgress, projectDisplayName, taskPlan } from './task-planning'

const props = defineProps<{
  view: 'today' | 'inbox' | 'upcoming' | 'search'
  query?: string
  projects: TodoProject[]
  busy: boolean
  save: (command: ProjectTodoCommand, successText?: string) => Promise<string>
}>()
const emit = defineEmits<{ openTask: [project: TodoProject, task: ProjectTask]; deleteTask: [project: TodoProject, task: ProjectTask]; returnFocus: [] }>()
const agenda = useTemplateRef<HTMLElement>('agenda')
const now = ref(new Date())
const pendingPlan = shallowRef<{ projectId: string; taskId: string; title: string; from: string; trigger: EventTarget | null }>()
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

const emptyTitles = {
  today: '今天暂无待办',
  inbox: '暂无待办',
  upcoming: '暂无安排',
  search: '无匹配结果',
}

function taskKey(project: TodoProject, task: ProjectTask) {
  return `${project.id}:${task.id}`
}

async function runCardAction(trigger: EventTarget | null, key: string, command: ProjectTodoCommand, confirmation?: string) {
  if (props.busy) return
  const wasFocused = trigger === document.activeElement
  const cards = Array.from(agenda.value?.querySelectorAll<HTMLElement>('[data-task-key]') ?? [])
  const index = cards.findIndex(card => card.dataset.taskKey === key)
  function restoreFocus() {
    // The card can leave immediately or on rollback. Don't override a new user focus target.
    if (!wasFocused || !(trigger instanceof HTMLElement) || document.activeElement !== document.body || !agenda.value) return
    const updated = agenda.value.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"]`)
    const closest = updated ?? cards.slice(index + 1).find(card => card.isConnected) ?? cards.slice(0, index).reverse().find(card => card.isConnected)
    const selector = command.type === 'task.complete' ? 'input[type="checkbox"], .agenda-title' : '.agenda-title'
    const target = closest?.querySelector<HTMLElement>(selector)
    if (target) target.focus()
    else emit('returnFocus')
  }
  const saving = props.save(command, confirmation)
  await nextTick()
  restoreFocus()
  await saving
  await nextTick()
  restoreFocus()
}

function complete(project: TodoProject, task: ProjectTask, event: MouseEvent) {
  return runCardAction(event.currentTarget, taskKey(project, task),
    { type: 'task.complete', projectId: project.id, id: task.id, completed: !task.completed })
}

function quickPlanAction(section: string, task: ProjectTask) {
  if (section === 'inbox' && (!task.plan?.date || task.plan.date > today.value) && (!task.dueDate || task.dueDate > today.value)) return '安排今天'
  if (section === 'scheduled' && (task.plan?.date ? task.plan.date <= today.value : task.dueDate === today.value)) return '移到明天'
}

function quickPlan(section: string, project: TodoProject, task: ProjectTask, event: MouseEvent) {
  midnightCheck()
  const action = quickPlanAction(section, task)
  if (!action || props.busy) return
  const tomorrow = action === '移到明天'
  if (tomorrow && task.dueDate === today.value) {
    pendingPlan.value = { projectId: project.id, taskId: task.id, title: task.title, from: today.value, trigger: event.currentTarget }
    return
  }
  return savePlan(event.currentTarget, project, task, tomorrow)
}

function closePlan() {
  pendingPlan.value = undefined
}

async function confirmPlan(moveDeadline: boolean) {
  const pending = pendingPlan.value
  if (!pending || props.busy) return
  closePlan()
  await nextTick()
  midnightCheck()
  const project = props.projects.find(item => item.id === pending.projectId)
  const task = project?.tasks.find(item => item.id === pending.taskId)
  if (!project || project.archived || !task || task.completed || today.value !== pending.from || task.dueDate !== pending.from
    || quickPlanAction('scheduled', task) !== '移到明天') return
  await savePlan(pending.trigger, project, task, true, moveDeadline)
}

function savePlan(trigger: EventTarget | null, project: TodoProject, task: ProjectTask, tomorrow: boolean, moveDeadline = false) {
  const date = tomorrow ? localDateAfter(1, now.value) : today.value
  const dueDate = moveDeadline ? date : task.dueDate
  return runCardAction(trigger, taskKey(project, task), { ...editTaskCommand(project.id, task, { dueDate }),
    plan: taskPlan(date, task.plan?.checklist ?? [], task.plan?.link ?? null) },
  moveDeadline ? `已将计划和截止日移到明天：${task.title}` : `已安排到${tomorrow ? '明天' : '今天'}：${task.title}`)
}
</script>

<template>
  <div ref="agenda" class="task-agenda">
    <EmptyState v-if="!sections.length" :title="emptyTitles[view]" />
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
            <TaskDeleteButton v-if="!project.archived" :title="task.title" :busy="busy" @request="emit('deleteTask', project, task)" />
          </div>
          <div v-if="progress || task.completedOn || task.dueDate || task.plan?.date" class="agenda-meta">
            <span v-if="progress" :aria-label="`检查项 ${progress}`">{{ progress }}</span>
            <time v-if="task.completedOn" :datetime="task.completedOn">完成于 {{ task.completedOn }}</time>
            <time v-if="task.dueDate" :datetime="task.dueDate" :class="{ 'is-overdue': section.id === 'overdue' }">截止 {{ task.dueDate }}</time>
            <time v-if="task.plan?.date" :datetime="task.plan.date">计划 {{ task.plan.date }}</time>
          </div>
        </SurfacePanel>
      </TodoCardGrid>
    </section>
    <Dialog v-if="pendingPlan" :open="true" title="移到明天" :description="pendingPlan.title" size="sm" @update:open="closePlan">
      <p class="plan-description">这项待办今天截止。可以只改计划处理日，也可以同时推迟截止日。</p>
      <template #footer>
        <div class="plan-actions">
          <Button size="sm" autofocus @click="closePlan">取消</Button>
          <Button size="sm" :disabled="busy" @click="confirmPlan(false)">只改计划日</Button>
          <Button size="sm" variant="primary" :disabled="busy" @click="confirmPlan(true)">同时改截止日</Button>
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.task-agenda, .agenda-section { display: grid; align-content: start; gap: 12px; min-inline-size: 0; }
.task-agenda { gap: 16px; }
.agenda-section-header { display: flex; align-items: center; gap: 8px; }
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
.agenda-card { --zj-panel-padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.agenda-card-heading { display: flex; align-items: start; gap: 8px; }
.agenda-card-heading > label { flex: none; margin-block-start: 2px; }
.agenda-task { display: grid; flex: 1; gap: 2px; min-inline-size: 0; overflow-wrap: anywhere; }
.agenda-title { justify-self: start; text-align: start; border: 0; border-radius: 3px; padding: 1px 0; color: inherit; background: transparent; white-space: pre-wrap; overflow-wrap: anywhere; }
.agenda-title:hover { text-decoration: underline; }
.agenda-task span, .agenda-meta { color: var(--zj-muted); font-size: 12px; }
.agenda-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; margin-block-start: auto; padding-block-start: 6px; border-block-start: 1px solid var(--zj-border); }
.agenda-plan-action { --zj-icon-size: 15px; color: var(--zj-muted); }
.agenda-plan-action:is(:hover, :focus-visible) { color: var(--zj-ink); }
.is-overdue { color: var(--zj-status-danger-ink, #772c31); }
.plan-description { margin: 0; }
.plan-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
</style>
