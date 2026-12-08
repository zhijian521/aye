import { invoke } from '@tauri-apps/api/core'
import { AccountNetworkError } from '../contracts/account-service'
import type { AccountServiceTransport } from '../contracts/account-service'

export const requestDesktopAccount: AccountServiceTransport = async request => {
  try { return await invoke('request_aye_account', { request }) }
  catch (error) {
    if (error && typeof error === 'object' && 'kind' in error && error.kind === 'network'
      && 'message' in error && typeof error.message === 'string') throw new AccountNetworkError(error.message)
    throw error
  }
}
