import type { Workspace, Space } from '../../shared/workspace'
import type { ProjectBoard, ProjectTodosApi, ProjectTask, TodoArchivePage, TodoArchiveQuery, TodoArchiveScope, TodoArchiveStats } from '../../contracts/project-todos'
import { t } from '../../localization'
import { readLocalProjectBoard, saveLocalProjectBoard } from './local-project-todos'
import { inspectBoard } from './migration'

export function createDesktopBoard(workspace: Workspace) {
  let prepared: { space: Space; task: Promise<void> } | undefined
  async function migrate(space: Space) {
    if (space.imported.includes('board')) return
    const source = await readLocalProjectBoard()
    const inventory = inspectBoard(source, space.owner ?? undefined)
    const useSource = space.id === 'guest' && inventory.source === 'guest'
      || space.owner && inventory.source === 'account'
    // A shared legacy list with unconfirmed edits stays available for explicit recovery.
    const board = useSource ? source : { revision: 0, projects: [] }
    const latest = await readLocalProjectBoard()
    if (JSON.stringify(latest) !== JSON.stringify(source)) throw new Error(t('syncSettings.listChanged'))
    const review = space.owner && inventory.pending && source.lastSync?.owner === space.owner ? source : undefined
    await workspace.run('migrate', { board, review }, space)
    space.imported.push('board')
  }
  async function signIn(owner: string, isCurrent: () => boolean) {
    const [origin, user] = JSON.parse(owner) as [string, string]
    const selected = await workspace.ready().catch(() => undefined)
    if (!isCurrent()) return
    if (selected?.owner === owner) return
    const current = await workspace.select('account', { origin, user, existingOnly: true })
    if (current.owner || !isCurrent()) return
    const legacy = await readLocalProjectBoard()
    if (workspace.current.value !== current || !isCurrent()) return
    if (legacy.lastSync?.owner === owner) {
      const space = await workspace.select('account', { origin, user })
      if (space.owner !== owner || !isCurrent()) return
      await ready()
      if (!isCurrent()) return
      const settings = await workspace.run<Record<string, boolean>>('preferences', { settings: { ...space.settings, todos: true } }, space)
      Object.assign(space.settings, settings)
    }
  }
  async function ready() {
    const space = await workspace.ready()
    if (prepared?.space !== space) {
      const task = migrate(space)
      prepared = { space, task }
      void task.catch(() => { if (prepared?.task === task) prepared = undefined })
    }
    await prepared.task
    return space
  }
  function modified() {
    workspace.changed.value++
    workspace.edited.value++
  }
  let checked = ''
  async function archive(scope: TodoArchiveScope | 'automatic', selected?: Space) {
    const space = selected ?? await ready()
    const archived = await workspace.run<number>('archive', { scope, operation: crypto.randomUUID() }, space)
    if (archived) modified()
    return archived
  }
  async function checkDate(force = false) {
    const space = await ready()
    const key = space.lease + new Date().toISOString().slice(0, 10)
    if (!force && checked === key) return
    while (await archive('automatic', space) === 100) { /* Commit large backlogs in batches. */ }
    checked = key
    if (space.settings.automaticBackup) {
      try { await workspace.run('maintain', {}, space) }
      catch (cause) {
        if (space === workspace.current.value) workspace.problem.value = cause instanceof Error ? cause.message : t('todos.localWriteFailed')
      }
    }
  }
  async function restore(id: string) {
    await workspace.run('restore', { id, operation: crypto.randomUUID() }, await ready())
    modified()
  }
  const list = async (query: TodoArchiveQuery) => workspace.run<TodoArchivePage>('history', { query }, await ready())
  const stats = async () => workspace.run<TodoArchiveStats>('stats', {}, await ready())
  const detail = async (id: string) => workspace.run<ProjectTask>('detail', { id }, await ready())
  const api: ProjectTodosApi = {
    async load() {
      const space = await ready()
      await checkDate()
      return workspace.run<ProjectBoard>('board', {}, space)
    },
    async save(revision, command) {
      const space = await ready()
      const board = await workspace.run<ProjectBoard>('board', {}, space)
      const previous = board.revision
      const result = saveLocalProjectBoard(board, revision, command, false)
      if (previous !== board.revision) {
        try {
          await workspace.run('save', { board, expected: previous, command, operation: crypto.randomUUID() }, space)
          modified()
        } catch (error) {
          if ((error as { code?: string })?.code !== 'conflict') throw error
          return { status: 'conflict', board: await workspace.run<ProjectBoard>('board', {}, space) }
        }
      }
      return result
    },
  }
  return { api, signIn, ready, list, stats, detail, archive, restore, checkDate }
}
