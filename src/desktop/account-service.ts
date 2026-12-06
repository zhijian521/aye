import { invoke } from '@tauri-apps/api/core'
import type { AccountServiceTransport } from '../contracts/account-service'

export const requestDesktopAccount: AccountServiceTransport = request => invoke('request_aye_account', { request })
