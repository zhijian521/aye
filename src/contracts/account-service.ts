export type AccountOperation = 'health' | 'login' | 'register' | 'logout' | 'saveProfile'
  | 'users' | 'invites' | 'workspaces' | 'audit' | 'createInvite' | 'revokeInvite' | 'updateUser'
  | 'readProjectTodos' | 'updateProjectTodos'
  | 'readNotesCatalog' | 'readNoteBody' | 'storeNoteBody' | 'updateNotesCatalog'

export interface AccountServiceRequest {
  origin: string
  operation: AccountOperation
  token?: string
  body?: unknown
  page?: number
  search?: string
  action?: string
  hash?: string
}

export type AccountServiceTransport = (request: AccountServiceRequest) => Promise<{ status: number; data: unknown }>
