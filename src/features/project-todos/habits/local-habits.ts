import { createProjectTodoId } from '../local-project-todos'
import { withLocalTodoData } from '../local-todo-storage'
import { localDate } from '../task-planning'
import { habitPeriods, habitUnits } from './habits'
import type { Habit, HabitGoal } from './habits'

const key = 'habits-v1'

type Change =
  | { type: 'create'; goal: HabitGoal }
  | { type: 'edit'; id: string; goal: HabitGoal; baseline: HabitGoal }
  | { type: 'record'; id: string; amount: number }
  | { type: 'remove-record'; id: string; recordId: string }

const editableFields = ['title', 'target', 'paused'] as const

function validateGoal(goal: HabitGoal) {
  if (!goal.title || goal.title.length > 80) throw new Error('请输入 1–80 个字符的名称。')
  if (!Number.isSafeInteger(goal.target) || goal.target < 1 || goal.target > 9999) throw new Error('目标请输入 1–9999 的整数。')
  if (!habitPeriods.includes(goal.period) || !habitUnits.includes(goal.unit)) throw new Error('请选择有效的周期和单位。')
}

export const readHabits = () => withLocalTodoData(key, new Array<Habit>(), 'readonly', '本机习惯', habits => habits)

export function changeHabit(change: Change) {
  return withLocalTodoData<Habit[], { habits: Habit[]; conflict?: string }>(key, [], 'readwrite', '本机习惯', (habits, persist) => {
    if (change.type === 'create') {
      const goal = { ...change.goal, title: change.goal.title.trim() }
      validateGoal(goal)
      habits.push({ ...goal, id: createProjectTodoId(), records: [] })
    } else {
      const existing = habits.find(habit => habit.id === change.id)
      if (!existing) throw new Error('找不到该习惯，请重新打开。')
      if (change.type === 'edit') {
        const { baseline } = change
        const goal = { ...change.goal, title: change.goal.title.trim() }
        const changed = editableFields.filter(field => goal[field] !== baseline[field])
        if (changed.some(field => existing[field] !== baseline[field] && existing[field] !== goal[field])) {
          return { habits, conflict: '该习惯的同一项内容已在另一窗口修改。请取消并重新打开，核对后再保存。' }
        }
        // Preserve fields the user did not edit, including period, unit, and any new records.
        const value = <K extends typeof editableFields[number]>(field: K) => changed.includes(field) ? goal[field] : existing[field]
        const merged = { ...existing, title: value('title'), target: value('target'), paused: value('paused') }
        validateGoal(merged)
        Object.assign(existing, merged)
      } else if (change.type === 'record') {
        if (existing.paused) throw new Error('请先恢复该习惯，再记录进度。')
        const max = existing.unit === 'times' ? 1 : 1440
        if (!Number.isSafeInteger(change.amount) || change.amount < 1 || change.amount > max) throw new Error(`请输入 1–${max} 的整数。`)
        existing.records.unshift({ id: createProjectTodoId(), date: localDate(), amount: change.amount })
      } else {
        existing.records = existing.records.filter(record => record.id !== change.recordId)
      }
    }
    persist(habits)
    return { habits }
  })
}
