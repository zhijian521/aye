import type { AccountServiceRequest } from '../../../contracts/account-service'
import { t } from '../../../localization'

export type AdminCollection = 'users' | 'invites' | 'workspaces' | 'audit'
export type AdminRecord = { id: string | number } & Record<string, string | number | null>
export type UserChange = { id: string; action: 'enable' | 'disable' | 'revoke' }
  | { id: string; action: 'edit'; nickname: string; note: string }

type AdminOperation = AdminCollection | 'createInvite' | 'revokeInvite' | 'updateUser'
type AdminRequest = <T>(operation: AdminOperation, params: Pick<AccountServiceRequest, 'body' | 'page' | 'search' | 'action'>) => Promise<T>

export function createAdminApi(request: AdminRequest) {
  return {
    async list(name: AdminCollection, page: number, search: string, action?: string) {
      const result = await request<{ items: AdminRecord[]; more: boolean; appliedAction?: string | null }>(name, { page, search, action })
      // 旧版服务可能忽略 action，收到确认后才展示筛选结果。
      if (name === 'audit' && action && result.appliedAction !== action) throw new Error(t('account.auditFilterUnsupported'))
      return result
    },
    createInvite: (batch: string) => request<{ codes: string[] }>('createInvite', { body: { batch, count: 1, days: 7 } }),
    revokeInvite: (id: string) => request('revokeInvite', { body: { id } }),
    updateUser: (change: UserChange) => request('updateUser', { body: change }),
  }
}

export type AdminApi = ReturnType<typeof createAdminApi>
