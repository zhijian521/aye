export type AccountOperation = 'health' | 'login' | 'register' | 'logout' | 'me' | 'saveProfile'
  | 'users' | 'invites' | 'workspaces' | 'audit' | 'createInvite' | 'revokeInvite' | 'updateUser'
  | 'readProjectTodos' | 'updateProjectTodos'
  | 'readHabits' | 'updateHabits' | 'readHabitChanges' | 'updateHabitChanges'
  | 'readNotesCatalog' | 'readNoteBody' | 'storeNoteBody' | 'updateNotesCatalog'
  | 'readBookmarks' | 'updateBookmarks'
  | 'readBookmarkIcon'
  | 'readAgentProviders' | 'updateAgentProviders'

export interface AccountServiceRequest {
  origin: string
  operation: AccountOperation
  token?: string
  protectedToken?: number[]
  browserSession?: string
  active?: boolean
  body?: unknown
  page?: number
  search?: string
  action?: string
  hash?: string
  since?: number
  through?: number
  offset?: number
  host?: string
}

export type AccountServiceTransport = (request: AccountServiceRequest) => Promise<{ status: number; data: unknown }>

export class AccountNetworkError extends Error {}

export class AccountHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
