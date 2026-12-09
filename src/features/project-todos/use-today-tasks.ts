import { computed, watch } from 'vue'
import type { Ref } from 'vue'

import type { ProjectTodosSync } from './project-todos-sync'
import { localDate, projectDisplayName, todayTaskSection, useTaskClock } from './task-planning'
import { useProjectBoard } from './use-project-board'

export function useTodayTasks(sync: ProjectTodosSync, active: Readonly<Ref<boolean>>) {
  const { visibleProjects, loadError, board, loading, busy, load, save, state } = useProjectBoard(sync, () => 'home')
  const now = useTaskClock()
  watch(active, visible => { if (visible) void load() })
  const rows = computed(() => {
    const today = localDate(now.value)
    return visibleProjects.value.filter(project => !project.archived).flatMap(project => project.tasks.flatMap(task => {
      const section = todayTaskSection(task, today)
      return section ? [{ projectId: project.id, projectTitle: projectDisplayName(project), task, section }] : []
    })).sort((a, b) => a.section === b.section
      ? a.section === 'overdue' ? (a.task.dueDate ?? '').localeCompare(b.task.dueDate ?? '') : 0
      : a.section === 'overdue' ? -1 : 1)
  })
  return {
    now, rows, busy, loadError, load,
    loading: computed(() => !board.value && (loading.value || state.value.kind === 'checking')),
    unavailable: computed(() => state.value.kind === 'conflict' || state.value.kind === 'error'),
    complete: (projectId: string, id: string, completed: boolean) => save({ type: 'task.complete', projectId, id, completed }),
  }
}
