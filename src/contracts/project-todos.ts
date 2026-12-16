export interface TaskChecklistItem {
  id: string
  title: string
  completed: boolean
}

export interface TaskPlan {
  date: string | null
  checklist: TaskChecklistItem[]
  link: string | null
}

export interface ProjectTask {
  id: string
  title: string
  description: string
  dueDate: string | null
  completed: boolean
  completedOn?: string
  plan?: TaskPlan
}

export interface ProjectDetails {
  description?: string
  dueDate?: string | null
}

export interface TodoProject extends ProjectDetails {
  id: string
  title: string
  archived: boolean
  tasks: ProjectTask[]
}

export interface ProjectBoard {
  revision: number
  projects: TodoProject[]
  supportsPlanning?: true
  supportsTaskCreateDetails?: true
  supportsTaskRemoval?: true
  supportsProjectRemoval?: true
  supportsTaskReordering?: true
  supportsProjectDetails?: true
  supportsTaskCompletionDate?: true
  supportsTaskArchive?: true
}

export interface ArchivedProjectTask {
  id: string
  projectId: string
  projectTitle: string
  completedOn?: string
  archivedAt: string
  title: string
}

export interface TodoArchivePage {
  items: ArchivedProjectTask[]
  page: number
  pageSize: number
  total: number
}

export interface TodoArchiveStats {
  total: number
  months: { month: string; count: number }[]
  projects: { id: string; title: string; count: number }[]
}

export type TodoArchiveScope = 'all' | 'olderThanWeek' | 'olderThanMonth'

export interface TodoArchiveQuery {
  page: number
  search: string
  month?: string
  projectId?: string
}

export interface ProjectTodosArchiveApi {
  list: (query: TodoArchiveQuery) => Promise<TodoArchivePage>
  detail: (archiveId: string) => Promise<ProjectTask>
  stats: () => Promise<TodoArchiveStats>
  archiveCompleted: (revision: number, scope: TodoArchiveScope) => Promise<{ status: 'saved' | 'conflict'; board: ProjectBoard; archived: number }>
  restore: (revision: number, archiveId: string) => ReturnType<ProjectTodosApi['save']>
}

export type MoveOffset = -1 | 1

export type ProjectTodoCommand =
  | ({ type: 'project.create'; id: string; title: string } & ProjectDetails)
  | ({ type: 'project.edit'; id: string; title: string } & ProjectDetails)
  | { type: 'project.rename'; id: string; title: string }
  | { type: 'project.reorder'; id: string; index: number }
  | { type: 'project.delete'; id: string }
  | { type: 'project.archive'; id: string; archived: boolean }
  | { type: 'task.create'; projectId: string; id: string; title: string; description?: string; dueDate?: string; plan?: TaskPlan }
  | { type: 'task.edit'; projectId: string; id: string; title: string; description: string; dueDate: string | null;
      plan?: TaskPlan | null; destinationProjectId?: string }
  | { type: 'task.reorder'; projectId: string; id: string; index: number }
  | { type: 'task.move'; projectId: string; id: string; offset: MoveOffset }
  | { type: 'task.complete'; projectId: string; id: string; completed: boolean; completedOn?: string }
  | { type: 'task.delete'; projectId: string; id: string }
  | { type: 'task.restore'; projectId: string; id: string; task: ProjectTask; index: number }

export interface ProjectTodosApi {
  load: () => Promise<ProjectBoard>
  save: (revision: number, command: ProjectTodoCommand) => Promise<{ status: 'saved' | 'conflict'; board: ProjectBoard; pendingSync?: true }>
}

export interface ProjectTodosCloudApi extends ProjectTodosApi {
  replace: (revision: number, projects: TodoProject[]) => ReturnType<ProjectTodosApi['save']>
}
