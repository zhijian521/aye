<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'

import { Button, Checkbox, ConfirmDialog, Dialog, EmptyState, InlineNotice, LoadingState, SelectField, TextField } from '../../../ui'
import TodoCardGrid from '../TodoCardGrid.vue'
import HabitCard from './HabitCard.vue'
import { habitPeriods, habitUnits, periodNames, unitNames } from './habits'
import type { Habit, HabitGoal } from './habits'
import type { HabitChange } from './local-habits'
import type { HabitSync } from './habit-sync'

const props = defineProps<{ view: 'habits' | 'today' | 'upcoming' | null; sync: HabitSync }>()
const emit = defineEmits<{ returnFocus: []; saved: [text: string]; failed: [text: string] }>()
const planner = useTemplateRef<HTMLElement>('planner')
const periods = habitPeriods.map(value => ({ value, label: periodNames[value] }))
const units = habitUnits.map(value => ({ value, label: unitNames[value] }))
const { habits, loading } = props.sync
const busy = ref(false)
const loadError = computed(() => !props.sync.session.value ? props.sync.error.value : '')
const now = ref(new Date())
const open = ref(false)
const edit = ref<{ kind: 'goal'; original?: { id: string; goal: HabitGoal }; goal: HabitGoal } | { kind: 'record'; habit: Habit }>()
const quantity = ref('')
const dialogError = ref('')
const removalOpen = ref(false)
const removalError = ref('')
const removalTarget = computed(() => edit.value?.kind === 'goal' ? edit.value.original : undefined)
const managing = computed(() => props.view === 'habits')
const upcoming = computed(() => props.view === 'upcoming')
const canCreate = computed(() => managing.value && !loading.value && !loadError.value && !busy.value)
function createGoal() {
  if (canCreate.value) showGoal()
}
defineExpose({ canCreate, createGoal })
const visibleHabits = computed(() => managing.value
  ? [...habits.value].sort((a, b) => Number(a.paused) - Number(b.paused))
  : habits.value.filter(habit => !habit.paused))
const heading = computed(() => upcoming.value ? '未来 7 天的习惯' : '今日习惯')
const dialogTitle = computed(() => edit.value?.kind === 'record' ? '记录时长' : edit.value?.original ? '编辑习惯' : '新建习惯')
let timer: ReturnType<typeof setInterval>
watch(props.sync.session, () => {
  removalOpen.value = false
  open.value = false
  edit.value = undefined
})

watch(open, async isOpen => {
  const draft = edit.value
  const id = draft?.kind === 'goal' ? draft.original?.id : undefined
  if (isOpen || !id || visibleHabits.value.some(habit => habit.id === id)) return
  // The title that opened the dialog may have disappeared from a date-based view.
  await nextTick()
  if (open.value) return
  const nextTitle = planner.value?.querySelector<HTMLButtonElement>('.habit-title')
  if (nextTitle) nextTitle.focus()
  else emit('returnFocus')
})

function refreshDate() { now.value = new Date() }

function refreshOnFocus() {
  refreshDate()
}

onMounted(() => {
  timer = setInterval(refreshDate, 30_000)
  window.addEventListener('focus', refreshOnFocus)
})
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('focus', refreshOnFocus)
})

function showGoal(habit?: Habit) {
  if (busy.value) return
  const { title = '', period = 'week', unit = 'times', target = 0, paused = false } = habit ?? {}
  const goal = { title, period, unit, target, paused }
  edit.value = { kind: 'goal', goal, ...(habit && { original: { id: habit.id, goal: { ...goal } } }) }
  showDialog(target ? String(target) : '')
}

function showDialog(value: string) {
  dialogError.value = ''
  quantity.value = value
  open.value = true
}

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : '本机习惯保存失败，请重试。'
}

async function update(change: HabitChange, confirmation: string) {
  if (busy.value) return false
  const session = props.sync.session.value
  const error = removalOpen.value ? removalError : open.value ? dialogError : undefined
  if (error) error.value = ''
  function reportError(text: string) {
    if (error) error.value = text
    else emit('failed', text)
  }
  busy.value = true
  try {
    const result = await props.sync.change(change)
    if (session !== props.sync.session.value) return false
    refreshDate()
    if (result.conflict) {
      reportError(result.conflict)
      return false
    }
    emit('saved', confirmation)
    return true
  } catch (cause) {
    if (session === props.sync.session.value) reportError(message(cause))
    return false
  } finally {
    busy.value = false
  }
}

function record(habit: Habit) {
  if (busy.value) return
  if (habit.unit === 'times') void update({ type: 'record', id: habit.id, amount: 1 }, `${habit.title} · 已记 1 次`)
  else {
    edit.value = { kind: 'record', habit }
    showDialog('')
  }
}

function requestRemoval() {
  removalError.value = ''
  removalOpen.value = true
}

async function removeHabit() {
  const target = removalTarget.value
  const session = props.sync.session.value
  if (!target || !await update({ type: 'delete', id: target.id }, '已删除习惯')) return
  removalOpen.value = false
  // Let the nested dialog close before returning focus to the list.
  await nextTick()
  if (session === props.sync.session.value) open.value = false
}

async function submit() {
  const draft = edit.value
  if (!draft || busy.value) return
  const amount = Number(quantity.value)
  const max = draft.kind === 'record' ? 1440 : 9999
  if (!/^\d+$/.test(quantity.value) || amount < 1 || amount > max) {
    dialogError.value = `请输入 1–${max} 的整数。`
    return
  }
  if (draft.kind === 'record') {
    if (await update({ type: 'record', id: draft.habit.id, amount }, `${draft.habit.title} · 已记 ${amount} 分钟`)) open.value = false
    return
  }
  const goal = { ...draft.goal, target: amount }
  const { original } = draft
  const saved = await update(original
    ? { type: 'edit', id: original.id, baseline: original.goal, goal }
    : { type: 'create', goal }, '已保存习惯')
  if (saved) open.value = false
}
</script>

<template>
  <section v-if="view && (managing || visibleHabits.length || loadError)" ref="planner" class="habit-planner" :aria-label="managing ? '习惯目标' : heading">
    <h2 v-if="!managing" class="habit-heading">{{ heading }}</h2>
    <LoadingState v-if="loading" label="正在读取习惯…" />
    <InlineNotice v-else-if="loadError" role="alert" tone="warning">
      {{ loadError }}
      <template #actions><Button size="sm" @click="sync.refresh()">重新读取</Button></template>
    </InlineNotice>
    <EmptyState v-else-if="!visibleHabits.length" title="暂无习惯" />
    <TodoCardGrid v-else class="habit-grid">
      <HabitCard v-for="habit in visibleHabits" :key="habit.id" :habit="habit" :now="now" :busy="busy" :view="view"
        @edit="showGoal(habit)" @record="record(habit)" @remove-record="id => update({ type: 'remove-record', id: habit.id, recordId: id }, '已移除记录')" />
    </TodoCardGrid>
  </section>

  <Dialog v-if="edit" v-model:open="open" :title="dialogTitle" :description="edit.kind === 'record' ? edit.habit.title : undefined" :dismissible="!busy">
    <form class="habit-form" @submit.prevent="submit">
      <template v-if="edit.kind === 'goal'">
        <TextField v-model="edit.goal.title" label="习惯名称" maxlength="80" autofocus required />
        <div v-if="!edit.original" class="habit-goal-fields">
          <SelectField v-model="edit.goal.period" label="周期" :options="periods" />
          <SelectField v-model="edit.goal.unit" label="记录单位" :options="units" />
        </div>
        <TextField v-model="quantity" :label="`周期目标（${unitNames[edit.goal.unit]}）`" inputmode="numeric" maxlength="4" required />
        <Checkbox v-if="edit.original" v-model="edit.goal.paused" label="暂停此习惯（保留记录）" />
      </template>
      <TextField v-else v-model="quantity" label="实际分钟数" inputmode="numeric" maxlength="4" autofocus required />
      <InlineNotice v-if="dialogError" role="alert" tone="warning">{{ dialogError }}</InlineNotice>
      <div class="habit-form-actions">
        <Button v-if="removalTarget" class="habit-remove-action" size="sm" variant="ghost" aria-haspopup="dialog"
          :disabled="busy" @click="requestRemoval">删除习惯</Button>
        <Button class="habit-cancel-action" size="sm" :disabled="busy" @click="open = false">取消</Button>
        <Button size="sm" variant="primary" type="submit" :aria-disabled="busy">{{ edit.kind === 'record' ? '保存记录' : '保存习惯' }}</Button>
      </div>
    </form>
  </Dialog>
  <ConfirmDialog v-if="removalTarget" v-model:open="removalOpen" title="删除习惯" confirm-label="确认删除"
    :description="`确定删除「${removalTarget.goal.title}」？此习惯和全部打卡记录将一并删除，无法撤销。`"
    :error="removalError" :busy="busy" @confirm="removeHabit" />
</template>

<style scoped>
.habit-planner { display: grid; align-content: start; gap: 12px; min-inline-size: 0; }
.habit-heading { margin: 0; font-size: 16px; font-weight: 400; }
.habit-grid { --todo-card-min: 16rem; align-items: start; }
.habit-form { display: grid; gap: 12px; }
.habit-goal-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.habit-form-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.habit-remove-action { color: var(--zj-status-danger-ink); }
.habit-cancel-action { margin-inline-start: auto; }
</style>
