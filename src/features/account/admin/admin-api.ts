import type { AccountServiceRequest } from '../../../contracts/account-service'
import { t } from '../../../localization'

export type AdminCollection = 'users' | 'invites' | 'workspaces' | 'audit' | 'sessions' | 'batches'
export type AdminView = AdminCollection | 'overview' | 'monitor'
export type AdminRecord = { id: string | number } & Record<string, string | number | null>
export type UserChange =
    | { id: string; action: 'enable' | 'disable' | 'revoke' }
    | { id: string; action: 'edit'; nickname: string; note: string }
export type Filters = NonNullable<AccountServiceRequest['adminFilters']>
export type Destination = { view: AdminView; filters?: Filters; search?: string; generate?: boolean }
export type Permission = 'users' | 'invites' | 'sessions'
export type Overview = {
    users: number
    sessions: number
    owners: number
    updatedAt: string
    trend: { day: string; logins: number; registrations: number }[]
    invites: Record<'available' | 'used' | 'expired' | 'revoked' | 'expiring', number>
    versions: { version: string; amount: number }[]
    recent: AdminRecord[]
    permissions: Permission[]
    announcement: string
    activity: {
        startedAt: string
        requests: number
        errors: number
        meanMs: number | null
        loginFailures: number
        sync: Record<string, { requests: number; failed: number }>
        incidents: { at: string; kind: string; status: number }[]
    }
}
type AdminOperation = AdminCollection | 'overview' | 'createInvite' | 'revokeInvite' | 'updateUser' | 'revokeSession'
type AdminRequest = <T>(
    operation: AdminOperation,
    params: Pick<AccountServiceRequest, 'body' | 'page' | 'search' | 'action' | 'adminFilters'>,
) => Promise<T>
type ListResult = {
    items: AdminRecord[]
    more: boolean
    appliedAction?: string | null
    permissions?: Permission[]
    total?: number
    pageSize?: number
    filtersApplied?: boolean
}

export const inviteStates = {
    available: 'admin.inviteAvailable',
    used: 'admin.inviteUsed',
    revoked: 'admin.inviteRevoked',
    expired: 'admin.inviteExpired',
} as const
export const logActions = {
    'auth.login': 'admin.loginSuccess',
    'invite.create': 'admin.inviteCreate',
    'invite.redeem': 'admin.inviteRedeem',
    'invite.revoke': 'admin.inviteRevoke',
    'user.edit': 'admin.userEdit',
    'user.enable': 'admin.userEnable',
    'user.disable': 'admin.userDisable',
    'user.revoke': 'admin.userRevoke',
    'user.revokeSession': 'admin.singleRevoke',
} as const

export function eventName(action: AdminRecord[string]) {
    return typeof action === 'string' && Object.hasOwn(logActions, action)
        ? t(logActions[action as keyof typeof logActions])
        : String(action ?? '—')
}

export function createAdminApi(request: AdminRequest) {
    return {
        async overview() {
            const data = await request<Overview>('overview', {})
            if (
                !Array.isArray(data?.trend) ||
                data.trend.length !== 30 ||
                !data.invites ||
                !data.activity ||
                !Array.isArray(data.versions) ||
                !Array.isArray(data.recent) ||
                !Array.isArray(data.permissions)
            ) {
                throw new Error(t('admin.unsupported'))
            }
            return data
        },
        async list(name: AdminCollection, page: number, search: string, action?: string, adminFilters?: Filters) {
            const result = await request<ListResult>(name, { page, search, action, adminFilters })
            if (name === 'audit' && action && result.appliedAction !== action)
                throw new Error(t('account.auditFilterUnsupported'))
            if (adminFilters && Object.values(adminFilters).some(Boolean) && !result.filtersApplied)
                throw new Error(t('admin.unsupported'))
            return result
        },
        createInvite: (batch: string, count = 1, days = 7) =>
            request<{ codes: string[] }>('createInvite', { body: { batch, count, days } }),
        revokeInvite: (id: string) => request('revokeInvite', { body: { id } }),
        revokeSession: (id: string, userId: string) => request('revokeSession', { body: { id, userId } }),
        updateUser: (change: UserChange) => request('updateUser', { body: change }),
    }
}

export type AdminApi = ReturnType<typeof createAdminApi>
