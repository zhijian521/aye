import { openDB, type DBSchema } from 'idb'
import { AccountHttpError } from '../../contracts/account-service'
import { t } from '../../localization'

const minute = 60000
const wait = 72 * 60 * minute
interface Attempts {
    failures: number[]
    until: number
}
interface DeviceRecovery {
    key: CryptoKey
    readyAt: number
}
interface ProtectionDB extends DBSchema {
    attempts: { key: string; value: Attempts }
    device: { key: string; value: DeviceRecovery }
}

let database: ReturnType<typeof openDB<ProtectionDB>> | undefined
function open() {
    return (database ??= openDB<ProtectionDB>('aye.note-protection', 1, {
        upgrade(db) {
            db.createObjectStore('attempts')
            db.createObjectStore('device')
        },
        terminated() {
            database = undefined
        },
    }).catch((error) => {
        database = undefined
        throw error
    }))
}

export class IncorrectNotePassword extends Error {}

export async function blockedUntil(id: string) {
    return (await (await open()).get('attempts', id))?.until ?? 0
}

// Serialize attempts from tabs sharing the same browser profile, including changing/removing a PIN.
export async function attempt<T>(id: string, verify: () => Promise<T>): Promise<T> {
    return navigator.locks.request('aye.note-pin.' + id, async () => {
        const db = await open()
        const state = (await db.get('attempts', id)) ?? { failures: [], until: 0 }
        if (state.until > Date.now()) throw new Error(t('notes.tooManyAttempts'))
        try {
            const value = await verify()
            await db.delete('attempts', id)
            return value
        } catch (error) {
            const server = error instanceof AccountHttpError
            if (error instanceof IncorrectNotePassword || (server && (error.status === 403 || error.status === 429))) {
                const now = Date.now()
                const failures = state.failures.filter((time) => time > now - minute)
                failures.push(now)
                const locked = failures.length >= 3 || (server && error.status === 429)
                await db.put('attempts', { failures, until: locked ? now + minute : 0 }, id)
                if (locked) throw new Error(t('notes.tooManyAttempts'))
            }
            throw error
        }
    })
}

// Separate from synced notes and backups. Only this installation can use the non-exportable key.
export async function rememberDevice(id: string, key: CryptoKey) {
    await (await open()).add('device', { key, readyAt: 0 }, id)
}

export async function deviceStatus(id: string) {
    return (await (await open()).get('device', id))?.readyAt
}

export async function scheduleDeviceRecovery(id: string, start: boolean) {
    const tx = (await open()).transaction('device', 'readwrite')
    const record = await tx.store.get(id)
    if (!record) throw new Error(t('notes.noDeviceKey'))
    record.readyAt = start ? record.readyAt || Date.now() + wait : 0
    await tx.store.put(record, id)
    await tx.done
    return record.readyAt
}

export async function deviceRecoveryKey(id: string) {
    const tx = (await open()).transaction('device', 'readwrite')
    const record = await tx.store.get(id)
    if (!record?.readyAt || record.readyAt > Date.now()) throw new Error(t('notes.waitHint'))
    await tx.store.put({ key: record.key, readyAt: 0 }, id)
    await tx.done
    return record.key
}
