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
  plan?: TaskPlan
}

export interface TodoProject {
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
}

export type MoveOffset = -1 | 1

export type ProjectTodoCommand =
  | { type: 'project.create' | 'project.rename'; id: string; title: string }
  | { type: 'project.reorder'; id: string; index: number }
  | { type: 'project.archive'; id: string; archived: boolean }
  | { type: 'task.create'; projectId: string; id: string; title: string; description?: string; dueDate?: string; plan?: TaskPlan }
  | { type: 'task.edit'; projectId: string; id: string; title: string; description: string; dueDate: string | null;
      plan?: TaskPlan | null; destinationProjectId?: string }
  | { type: 'task.move'; projectId: string; id: string; offset: MoveOffset }
  | { type: 'task.complete'; projectId: string; id: string; completed: boolean }
  | { type: 'task.delete'; projectId: string; id: string }
  | { type: 'task.restore'; projectId: string; id: string; task: ProjectTask; index: number }

export interface ProjectTodosApi {
  load: () => Promise<ProjectBoard>
  save: (revision: number, command: ProjectTodoCommand) => Promise<{ status: 'saved' | 'conflict'; board: ProjectBoard }>
}

export interface ProjectTodosCloudApi extends ProjectTodosApi {
  replace: (revision: number, projects: TodoProject[]) => ReturnType<ProjectTodosApi['save']>
}
