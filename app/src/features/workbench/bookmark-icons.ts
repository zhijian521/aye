import { openDB } from 'idb'

const databaseName = 'aye.bookmark-icons'
const objectStoreName = 'icons'
const successfulCacheDuration = 30 * 24 * 60 * 60_000
const failedCacheDuration = 5 * 60_000
const maxCachedIcons = 1000

interface CachedBookmarkIcon {
    icon: string | null
    expires: number
    savedAt: number
}

export function createBookmarkIconLoader(load?: (host: string) => Promise<string | undefined>) {
    const cache = new Map<string, { icon: Promise<string | undefined>; expires: number }>()
    const queue: Array<() => void> = []
    let connection: ReturnType<typeof openDB> | undefined
    let disposed = false
    let active = 0

    function open() {
        return (connection ??= openDB(databaseName, 1, {
            upgrade(db) {
                db.createObjectStore(objectStoreName)
            },
        }).catch((error) => {
            connection = undefined
            throw error
        }))
    }

    function dispose() {
        disposed = true
        cache.clear()
        for (const start of queue.splice(0)) start()
        void connection?.then(
            (db) => db.close(),
            () => {},
        )
    }

    async function readCachedIcon(host: string): Promise<{ icon: string | undefined; expires: number } | undefined> {
        try {
            const database = await open()
            if (disposed) return
            const cached = (await database.get(objectStoreName, host)) as CachedBookmarkIcon | undefined
            if (!cached) return undefined
            if (cached.expires > Date.now()) return { icon: cached.icon ?? undefined, expires: cached.expires }
            if (!disposed) await database.delete(objectStoreName, host)
        } catch {
            return undefined
        }
    }

    async function saveCachedIcon(host: string, icon: string | undefined) {
        try {
            const database = await open()
            if (disposed) return
            const savedAt = Date.now()
            const cached: CachedBookmarkIcon = {
                icon: icon ?? null,
                savedAt,
                expires: savedAt + (icon ? successfulCacheDuration : failedCacheDuration),
            }
            const transaction = database.transaction(objectStoreName, 'readwrite')
            await transaction.store.put(cached, host)
            const keys = await transaction.store.getAllKeys()
            if (keys.length > maxCachedIcons) {
                const entries = (await transaction.store.getAll()) as CachedBookmarkIcon[]
                let oldestIndex = 0
                for (let index = 1; index < entries.length; index++) {
                    if (entries[index].savedAt < entries[oldestIndex].savedAt) oldestIndex = index
                }
                await transaction.store.delete(keys[oldestIndex])
            }
            await transaction.done
        } catch {
            // 图标缓存失败时继续使用本次网络结果。
        }
    }

    function runNext() {
        while (active < 4 && queue.length) {
            active++
            queue.shift()?.()
        }
    }

    function get(host: string): Promise<string | undefined> {
        if (disposed || !host.includes('.') || /^\d+(?:\.\d+){3}$/.test(host)) return Promise.resolve(undefined)
        const cached = cache.get(host)
        if (cached && cached.expires > Date.now()) return cached.icon
        let expires = Date.now() + failedCacheDuration
        const icon = new Promise<string | undefined>((resolve) => {
            queue.push(() => {
                if (disposed) return resolve(undefined)
                void (async () => {
                    const savedIcon = await readCachedIcon(host)
                    if (!disposed && savedIcon) {
                        expires = savedIcon.expires
                        resolve(savedIcon.icon)
                        return
                    }
                    if (disposed || !load) {
                        resolve(undefined)
                        return
                    }
                    const loadedIcon = await load(host).catch(() => undefined)
                    if (disposed) {
                        resolve(undefined)
                        return
                    }
                    expires = Date.now() + (loadedIcon ? successfulCacheDuration : failedCacheDuration)
                    await saveCachedIcon(host, loadedIcon)
                    resolve(disposed ? undefined : loadedIcon)
                })().finally(() => {
                    active--
                    runNext()
                })
            })
        })
        if (cache.size >= maxCachedIcons) {
            const oldest = cache.keys().next()
            if (!oldest.done) cache.delete(oldest.value)
        }
        cache.set(host, {
            icon,
            get expires() {
                return expires
            },
        })
        runNext()
        return icon
    }
    return { get, dispose }
}
