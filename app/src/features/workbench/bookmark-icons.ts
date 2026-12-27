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

export function createBookmarkIconLoader(load: (host: string) => Promise<string | undefined>, canFetch = () => true) {
    const cache = new Map<string, { icon: Promise<string | undefined>; expires: number }>()
    const queue: Array<() => void> = []
    let active = 0

    async function readCachedIcon(host: string): Promise<{ icon: string | undefined; expires: number } | undefined> {
        try {
            const database = await openDB(databaseName, 1, {
                upgrade(db) {
                    db.createObjectStore(objectStoreName)
                },
            })
            const cached = (await database.get(objectStoreName, host)) as CachedBookmarkIcon | undefined
            if (!cached) return undefined
            if (cached.expires > Date.now()) return { icon: cached.icon ?? undefined, expires: cached.expires }
            await database.delete(objectStoreName, host)
        } catch {
            return undefined
        }
    }

    async function saveCachedIcon(host: string, icon: string | undefined) {
        try {
            const database = await openDB(databaseName, 1, {
                upgrade(db) {
                    db.createObjectStore(objectStoreName)
                },
            })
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

    return (host: string): Promise<string | undefined> => {
        if (!host.includes('.') || /^\d+(?:\.\d+){3}$/.test(host)) return Promise.resolve(undefined)
        const cached = cache.get(host)
        if (cached && cached.expires > Date.now()) return cached.icon
        let expires = Date.now() + failedCacheDuration
        const icon = new Promise<string | undefined>((resolve) => {
            queue.push(() => {
                void (async () => {
                    const savedIcon = await readCachedIcon(host)
                    if (savedIcon) {
                        expires = savedIcon.expires
                        resolve(savedIcon.icon)
                        return
                    }
                    if (!canFetch()) {
                        resolve(undefined)
                        return
                    }
                    const loadedIcon = await load(host).catch(() => undefined)
                    if (!canFetch()) {
                        resolve(undefined)
                        return
                    }
                    expires = Date.now() + (loadedIcon ? successfulCacheDuration : failedCacheDuration)
                    await saveCachedIcon(host, loadedIcon)
                    resolve(loadedIcon)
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
}
