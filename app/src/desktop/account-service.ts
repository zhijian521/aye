import { invoke } from '@tauri-apps/api/core'
import { t } from '../localization'
import { AccountNetworkError } from '../contracts/account-service'
import type { AccountServiceTransport } from '../contracts/account-service'

export const requestDesktopAccount: AccountServiceTransport = async (request) => {
    try {
        return await invoke('request_aye_account', { request })
    } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'network')
            throw new AccountNetworkError(t('account.networkError'))
        throw error
    }
}
