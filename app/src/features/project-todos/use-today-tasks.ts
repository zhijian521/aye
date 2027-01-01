import { computed, watch } from 'vue'
import type { Ref } from 'vue'

import { t } from '../../localization'
import type { ProjectTodosSync } from './project-todos-sync'
import { inboxProjectId, localDate, provideTaskClock } from './task-planning'
import { todayTaskRows } from './todo-queries'
import { useProjectBoard } from './use-project-board'

export function useTodayTasks(sync: ProjectTodosSync, active: Readonly<Ref<boolean>>, time: Readonly<Ref<number>>) {
    const { visibleProjects, loadError, board, loading, busy, load, save, state } = useProjectBoard(sync, () => 'home')
    const now = provideTaskClock(time)
    let entering: Promise<void> | undefined
    watch(active, (visible) => {
        entering = visible ? load() : undefined
    })
    const rows = computed(() => todayTaskRows(visibleProjects.value, localDate(now.value)))
    const destinations = computed(() => [
        { value: inboxProjectId, label: t('todos.inbox') },
        ...visibleProjects.value
            .filter((project) => !project.archived && project.id !== inboxProjectId)
            .map(({ id, title }) => ({ value: id, label: title })),
    ])

    return {
        now,
        rows,
        visibleProjects,
        busy,
        loadError,
        load,
        destinations,
        capture: save,
        whenActive: () => entering,
        loading: computed(() => !board.value && (loading.value || state.value.kind === 'checking')),
        unavailable: computed(() => state.value.kind === 'conflict' || state.value.kind === 'error'),
        complete: (projectId: string, id: string, completed: boolean) =>
            save({ type: 'task.complete', projectId, id, completed }),
    }
}
