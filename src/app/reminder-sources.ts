import { computed } from 'vue'
import type { ReminderSource } from '../shared/reminders'
import { planned } from '../features/project-todos/habits/habit-plan'
import { progressFor } from '../features/project-todos/habits/habits'
import type { HabitSync } from '../features/project-todos/habits/habit-sync'
import { rescheduleTaskCommand } from '../features/project-todos/task-planning'
import type { useTodayTasks } from '../features/project-todos/use-today-tasks'

/** 通过原业务命令改期和打卡，保留其版本校验、本机保存和同步语义。 */
export function reminderSources(
    tasks: ReturnType<typeof useTodayTasks>,
    habits: HabitSync,
    openPlan: (id: string, date: string) => void,
) {
    return computed(() => {
        const sources: ReminderSource[] = []
        for (const project of tasks.visibleProjects.value) {
            if (project.archived) continue
            for (const task of project.tasks)
                sources.push({
                    kind: 'task',
                    id: task.id,
                    name: task.title,
                    date: task.dueDate,
                    inactive: task.completed,
                    complete: () => tasks.complete(project.id, task.id, true),
                    move: (day) => tasks.capture(rescheduleTaskCommand(project.id, task, day)),
                })
        }
        for (const habit of habits.habits.value) {
            const plan = habit.plan
            if (!plan) continue
            const remaining = habit.target - progressFor(habit, tasks.now.value)
            const minutes = habit.unit === 'times' ? undefined : Math.min(remaining, 1440)
            sources.push({
                kind: 'habit',
                minutes,
                id: habit.id,
                name: habit.title,
                plan:
                    !habit.paused && !plan.archived
                        ? {
                              start: plan.start,
                              weekdays: plan.weekdays,
                              includes: (day) => planned(plan, day),
                              open: (date) => openPlan(habit.id, date),
                          }
                        : undefined,
                inactive: habit.paused || plan.archived || remaining <= 0,
                async complete() {
                    const result = await habits.change({ type: 'record', id: habit.id, amount: minutes ?? 1 })
                    return result.conflict || ''
                },
            })
        }
        return sources
    })
}
