import { computed, watch } from 'vue'
import type { Ref } from 'vue'

import { t } from '../../localization'
import type { ProjectTodosSync } from './project-todos-sync'
import { inboxProjectId, localDate, projectDisplayName, taskDate, todayTaskSection, useTaskClock } from './task-planning'
import { useProjectBoard } from './use-project-board'

const sectionOrder = { overdue: 0, scheduled: 1, completed: 2 } as const

export function useTodayTasks(sync: ProjectTodosSync, active: Readonly<Ref<boolean>>) {
  const { visibleProjects, loadError, board, loading, busy, load, save, state, isLocal } = useProjectBoard(sync, () => 'home')
  const now = useTaskClock()
  watch(active, visible => { if (visible) void load() })
  const rows = computed(() => {
    const today = localDate(now.value)
    return visibleProjects.value.filter(project => !project.archived).flatMap(project => project.tasks.flatMap(task => {
      const section: keyof typeof sectionOrder | undefined = task.completed && task.completedOn === today
        ? 'completed'
        : todayTaskSection(task, today)
      return section ? [{ projectId: project.id, projectTitle: projectDisplayName(project), task, section }] : []
    })).sort((a, b) => sectionOrder[a.section] - sectionOrder[b.section]
      || (a.section === 'overdue' ? (taskDate(a.task) ?? '').localeCompare(taskDate(b.task) ?? '') : 0))
  })
  const destinations = computed(() => [
    { value: inboxProjectId, label: t('todos.inbox') },
    ...visibleProjects.value.filter(project => !project.archived && project.id !== inboxProjectId)
      .map(({ id, title }) => ({ value: id, label: title })),
  ])

  return {
    now, rows, visibleProjects, busy, loadError, load, destinations, capture: save,
    supportsPlanning: computed(() => isLocal.value || board.value?.supportsPlanning === true),
    loading: computed(() => !board.value && (loading.value || state.value.kind === 'checking')),
    unavailable: computed(() => state.value.kind === 'conflict' || state.value.kind === 'error'),
    complete: (projectId: string, id: string, completed: boolean) => save({ type: 'task.complete', projectId, id, completed }),
  }
}
