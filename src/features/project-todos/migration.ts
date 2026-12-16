import type { LocalProjectBoard } from './local-project-todos'

/** Read-only inventory. Never infer ownership from a display name or the current login. */
export function inspectBoard(value: LocalProjectBoard | undefined, owner?: string) {
  if (value === undefined) return { source: 'empty', projects: 0, tasks: 0, pending: false }
  if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.projects)) throw new Error('invalid_board')
  const ids = new Set<string>()
  let tasks = 0
  for (const project of value.projects) {
    if (!project?.id || !project.title || ids.has(project.id) || !Array.isArray(project.tasks)) throw new Error('invalid_project')
    ids.add(project.id)
    const seen = new Set<string>()
    for (const task of project.tasks) {
      if (!task?.id || !task.title || seen.has(task.id) || typeof task.completed !== 'boolean') throw new Error('invalid_task')
      seen.add(task.id)
      tasks++
    }
  }
  const sync = value.lastSync
  const pending = !!sync && sync.localRevision !== value.revision
  const source = !sync ? 'guest' : sync.owner === owner && owner && !pending ? 'account' : 'review'
  return { source, pending, tasks, projects: ids.size }
}
