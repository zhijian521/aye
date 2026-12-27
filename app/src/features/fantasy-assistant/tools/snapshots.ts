import { reactive, ref } from 'vue'
import type { DesktopAssistantBackup } from '../../../contracts/assistant-backup'
import { today } from '../earnings/earnings-ledger'
import { preference, spaceKey } from '../preferences'
import { assistantSnapshot, downloadJson } from './assistant-backup'

type Reason = 'daily' | 'before' | 'clear'
type Scope = 'assistant' | 'market' | 'earnings'
export const generation = ref(0)
export const dailyFailed = reactive(new Set<string>())
const table = 'copies'
const retention = 7

function connect(spaceId?: string) {
    return new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(spaceKey('aye.fantasy.snapshots', spaceId), 1)
        request.onupgradeneeded = () => request.result.createObjectStore(table)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

async function access<T>(
    spaceId: string | undefined,
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
) {
    const db = await connect(spaceId)
    try {
        return await new Promise<T>((resolve, reject) => {
            const transaction = db.transaction(table, mode)
            const result = operation(transaction.objectStore(table))
            transaction.oncomplete = () => resolve(result.result)
            transaction.onabort = () => reject(transaction.error)
        })
    } finally {
        db.close()
    }
}

export async function snapshotList(spaceId?: string) {
    const keys = await access(spaceId, 'readonly', (store) => store.getAllKeys())
    return keys
        .map(String)
        .sort()
        .reverse()
        .map((key) => {
            const [stamp, scope, reason] = key.split('/')
            return { key, date: new Date(Number(stamp)), scope: scope as Scope, reason: reason as Reason }
        })
}

export async function downloadSnapshot(key: string, spaceId?: string) {
    const text: unknown = await access(spaceId, 'readonly', (store) => store.get(key))
    if (typeof text !== 'string') throw new Error('missing-snapshot')
    downloadJson('aye-' + key.split('/')[1], text)
}

// 在同一事务写入和轮换。每日、导入前和清空前副本分别保留，配额耗尽时原副本仍在。
export async function saveSnapshot(scope: Scope, text: string, reason: Reason = 'before', spaceId?: string) {
    if (typeof text !== 'string' || !text || new Blob([text]).size > 16 * 1024 * 1024)
        throw new Error('backup-too-large')
    const suffix = '/' + scope + '/' + reason
    const stamp = Date.now()
    await access(spaceId, 'readwrite', (store) => {
        const keys = store.getAllKeys()
        keys.onsuccess = () => {
            const previous = keys.result
                .map(String)
                .filter((key) => key.endsWith(suffix))
                .sort()
                .reverse()
            if (reason === 'daily' && previous.some((key) => today(0, Number(key.split('/')[0])) === today(0, stamp)))
                return
            let unique = stamp
            while (previous.includes(unique + suffix)) unique++
            store.add(text, unique + suffix)
            for (const expired of previous.slice(retention - 1)) store.delete(expired)
        }
        return keys
    })
    generation.value++
}

const running = new Map<string, Promise<void>>()
export function dailySnapshots(assistant: DesktopAssistantBackup) {
    const id = assistant.spaceId ?? 'guest'
    if (!preference('snapshots', id) || running.has(id)) return running.get(id)
    const task = (async () => {
        const existing = (await snapshotList(id)).filter(
            (item) => item.reason === 'daily' && today(0, item.date.getTime()) === today(),
        )
        if (!existing.some((item) => item.scope === 'assistant'))
            await saveSnapshot('assistant', await assistantSnapshot(assistant), 'daily', id)
        dailyFailed.delete(id)
    })()
        .catch(() => {
            dailyFailed.add(id)
        })
        .finally(() => {
            running.delete(id)
        })
    running.set(id, task)
    return task
}
