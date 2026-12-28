export type AccountOperation =
    | 'health'
    | 'login'
    | 'register'
    | 'logout'
    | 'me'
    | 'saveProfile'
    | 'overview'
    | 'batches'
    | 'sessions'
    | 'revokeSession'
    | 'users'
    | 'invites'
    | 'workspaces'
    | 'audit'
    | 'createInvite'
    | 'revokeInvite'
    | 'updateUser'
    | 'exchangeTodos'
    | 'timelineFantasy'
    | 'exchangeFantasy'
    | 'watchFantasy'
    | 'readProjectTodos'
    | 'updateProjectTodos'
    | 'readTodoArchive'
    | 'readTodoArchiveDetail'
    | 'readTodoArchiveStats'
    | 'archiveCompletedTodos'
    | 'restoreArchivedTodo'
    | 'readHabitChanges'
    | 'updateHabitChanges'
    | 'createNoteRecovery'
    | 'openNoteRecovery'
    | 'readNotesCatalog'
    | 'readNoteBody'
    | 'storeNoteBody'
    | 'updateNotesCatalog'
    | 'readReminders'
    | 'updateReminders'
    | 'readBookmarks'
    | 'updateBookmarks'
    | 'readHomeShortcuts'
    | 'updateHomeShortcuts'
    | 'readBookmarkIcon'
    | 'readAgentProviders'
    | 'updateAgentProviders'

export interface AccountServiceRequest {
    origin: string
    operation: AccountOperation
    token?: string
    protectedToken?: number[]
    browserSession?: string
    active?: boolean
    body?: unknown
    page?: number
    limit?: number
    search?: string
    month?: string
    projectId?: string
    archiveId?: string
    adminFilters?: { match?: 'exact'; status?: string; batch?: string; from?: string; to?: string }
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
    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message)
    }
}
