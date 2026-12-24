import { t } from '../../localization'

const databaseName = 'aye.project-todos'
const boardStore = 'boards'

function openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(databaseName, 1)
        request.onupgradeneeded = () => {
            request.result.createObjectStore(boardStore)
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(new Error(t('todos.localOpenFailed')))
    })
}

export async function withLocalTodoData<Data, Result>(
    key: string,
    initial: Data,
    mode: 'readonly' | 'readwrite',
    useData: (data: Data, persist: (data: Data) => void) => Result,
): Promise<Result> {
    const database = await openDatabase()
    try {
        return await new Promise((resolve, reject) => {
            const transaction = database.transaction(boardStore, mode)
            const store = transaction.objectStore(boardStore)
            const request = store.get(key)
            let result: Result
            request.onsuccess = () => {
                try {
                    result = useData(request.result ?? initial, (data) => store.put(data, key))
                } catch (error) {
                    reject(error)
                    transaction.abort()
                }
            }
            transaction.oncomplete = () => resolve(result)
            transaction.onabort = () =>
                reject(new Error(t(mode === 'readonly' ? 'todos.localReadError' : 'todos.localWriteFailed')))
        })
    } finally {
        database.close()
    }
}
