import { invoke } from '@tauri-apps/api/core'
import { t } from '../localization'

export async function requestWorkspace<T>(request: Record<string, unknown>): Promise<T> {
    try {
        return await invoke<T>('workspace_data', { request })
    } catch (code) {
        const messages = {
            busy: 'todos.storageBusy',
            full: 'todos.storageFull',
            newer_schema: 'todos.storageNewer',
            invalid: 'todos.storageInvalid',
            conflict: 'syncSettings.listChanged',
            changed: 'todos.sessionChanged',
            denied: 'todos.sessionChanged',
        } as const
        const key =
            typeof code === 'string' && Object.hasOwn(messages, code)
                ? messages[code as keyof typeof messages]
                : 'todos.localWriteFailed'
        throw Object.assign(new Error(t(key)), { code })
    }
}
