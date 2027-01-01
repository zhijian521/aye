import { moduleStorage, type Workspace } from '../../shared/workspace'
import { t } from '../../localization'
import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { AccountHttpError } from '../../contracts/account-service'
import { bookmarkLimit, bookmarkUrl } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange, BookmarksApi } from '../../contracts/bookmarks'
import type { WorkbenchSession as Session } from './workbench-sync'

// conflicts：被云端拒绝（409 容量超限）的本机变更，不再自动重试，等待用户确认。
interface BookmarkCache {
    bookmarks: Bookmark[]
    pending: BookmarkChange[]
    conflicts?: BookmarkChange[]
}
interface BookmarkDatabase extends DBSchema {
    lists: { key: string; value: BookmarkCache }
}

const guest = 'guest'
const batchSize = 50
const empty: BookmarkCache = { bookmarks: [], pending: [] }

function sameBookmarks(left: Bookmark[], right: Bookmark[]) {
    if (left.length !== right.length) return false
    return left.every(({ id, title, url, folderPath }, i) => {
        const other = right[i]
        if (id !== other.id || title !== other.title || url !== other.url) return false
        const path = other.folderPath
        if (!folderPath || !path) return folderPath === path
        return folderPath.length === path.length && folderPath.every((name, index) => name === path[index])
    })
}

const changeId = (change: BookmarkChange) => (change.type === 'add' ? change.bookmark.id : change.id)
function moveDestination(list: Bookmark[], index: number, beforeId: string | null) {
    const target = beforeId === null ? list.length : list.findIndex((item) => item.id === beforeId)
    if (index < 0 || target === index || target === index + 1) return -1
    return target > index ? target - 1 : target
}

function applyChanges(bookmarks: Bookmark[], changes: BookmarkChange[]) {
    if (!changes.length) return bookmarks
    const list = bookmarks.slice()
    for (const change of changes) {
        const index = list.findIndex((bookmark) => bookmark.id === changeId(change))
        if (change.type === 'add') {
            if (index < 0) list.push(change.bookmark)
        } else if (index >= 0) {
            if (change.type === 'remove') list.splice(index, 1)
            if (change.type === 'edit') list[index] = { ...list[index], title: change.title, url: change.url }
            if (change.type === 'move') {
                const target = moveDestination(list, index, change.beforeId)
                if (target >= 0) {
                    const [moved] = list.splice(index, 1)
                    list.splice(target, 0, moved)
                }
            }
        }
    }
    return list
}

export function useBookmarks(
    session: Readonly<Ref<Session | undefined>>,
    localOwner: Readonly<Ref<string | undefined>>,
    connect: (session: number) => BookmarksApi,
    workspace?: Workspace,
) {
    const listKey = computed(() => localOwner.value ?? guest)
    const items = shallowRef<Bookmark[]>([])
    const loading = ref(true)
    const syncing = ref(false)
    const error = ref('')
    const lastSynced = ref(0)
    const conflicts = ref(0)
    let database: ReturnType<typeof openDB<BookmarkDatabase>> | undefined
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('aye.bookmarks') : undefined
    let active = true
    let pendingSync: { session: Session; work: Promise<void> } | undefined
    let readId = 0
    let localSyncQueue = Promise.resolve()

    function withSyncLock(owner: string, work: () => Promise<void>) {
        if (navigator.locks) return navigator.locks.request(`aye.bookmarks:${owner}`, work)
        const result = localSyncQueue.then(work)
        localSyncQueue = result.catch(() => {})
        return result
    }

    function open() {
        return (database ??= openDB<BookmarkDatabase>('aye.bookmarks', 1, {
            upgrade(db) {
                db.createObjectStore('lists')
            },
        }).catch((error) => {
            database = undefined
            throw error
        }))
    }

    const storage = workspace && moduleStorage<BookmarkCache>(workspace, 'bookmarks', () => empty)
    const loadList = (owner: string) =>
        storage
            ? storage((cache, _, space) => {
                  if ((space.owner ?? guest) !== owner) throw new Error(t('todos.sessionChanged'))
                  return cache
              })
            : open().then((db) => db.get('lists', owner))

    async function changeCache(
        owner: string,
        update: (value: BookmarkCache) => BookmarkCache,
        { importGuest = false, isCurrent }: { importGuest?: boolean; isCurrent?: () => boolean } = {},
    ) {
        if (storage) {
            const result = await storage((cache, save, space) => {
                if ((space.owner ?? guest) !== owner || (isCurrent && !isCurrent()))
                    throw new Error(t('todos.sessionChanged'))
                const next = update(cache)
                if (next !== cache) save(next)
                return { cache: next, changed: next !== cache }
            })
            if (result.changed && active) channel?.postMessage(owner)
            return result
        }
        const tx = (await open()).transaction('lists', 'readwrite')
        const guestCache = importGuest ? await tx.store.get(guest) : undefined
        const original = (await tx.store.get(owner)) ?? empty
        let cache = original
        if (isCurrent && !isCurrent()) {
            await tx.done
            return
        }
        if (guestCache?.bookmarks.length) {
            cache = {
                ...cache,
                pending: [
                    ...cache.pending,
                    ...guestCache.bookmarks.map((bookmark) => ({ type: 'add' as const, bookmark })),
                ],
            }
            await tx.store.put(empty, guest)
        }
        let next: BookmarkCache
        try {
            next = update(cache)
        } catch (error) {
            tx.abort()
            await tx.done.catch(() => {})
            throw error
        }
        if (next !== original) await tx.store.put(next, owner)
        await tx.done
        if (active && cache !== original) channel?.postMessage(guest)
        if (active && next !== original) channel?.postMessage(owner)
        return { cache: next, changed: next !== original }
    }

    function publish(cache: BookmarkCache) {
        const visible = applyChanges(cache.bookmarks, [...(cache.conflicts ?? []), ...cache.pending])
        if (!sameBookmarks(items.value, visible)) items.value = visible
        conflicts.value = cache.conflicts?.length ?? 0
        loading.value = false
    }

    async function read() {
        const id = ++readId
        const owner = listKey.value
        const cache = (await loadList(owner)) ?? empty
        if (active && id === readId && owner === listKey.value) publish(cache)
        return cache
    }

    async function sync(current: Session) {
        const owner = current.owner
        const isCurrent = () => active && session.value === current
        if (!isCurrent()) return
        const api = connect(current.session)
        let cache = await read()
        if (!isCurrent()) return
        if (!cache.pending.length) {
            const bookmarks = await api.load()
            if (!isCurrent() || sameBookmarks(cache.bookmarks, bookmarks)) return
            await changeCache(
                owner,
                (latest) => (sameBookmarks(latest.bookmarks, bookmarks) ? latest : { ...latest, bookmarks }),
                { isCurrent },
            )
            if (isCurrent()) await read()
            return
        }
        while (isCurrent() && cache.pending.length) {
            const batch = cache.pending.slice(0, batchSize)
            let bookmarks: Bookmark[]
            let recoveredRemovals: Set<string> | undefined
            try {
                bookmarks = await api.save(batch)
            } catch (error) {
                if (!(error instanceof AccountHttpError && error.status === 409) || !isCurrent()) throw error
                const cloud = await api.load()
                if (!isCurrent()) return
                const cloudIds = new Set(cloud.map((item) => item.id))
                const removals = cache.pending
                    .filter((change) => change.type === 'remove' && cloudIds.has(change.id))
                    .slice(0, batchSize)
                if (!removals.length) {
                    // 重试无法解决容量冲突：移出同步队列，保留给用户确认，避免每次轮询重复撞 409。
                    await changeCache(
                        owner,
                        (latest) => ({
                            bookmarks: cloud,
                            pending: [],
                            conflicts: [...(latest.conflicts ?? []), ...latest.pending],
                        }),
                        { isCurrent },
                    )
                    if (isCurrent()) await read()
                    throw error
                }
                bookmarks = await api.save(removals)
                recoveredRemovals = new Set(removals.map(changeId))
            }
            if (!isCurrent()) return
            await changeCache(
                owner,
                (latest) => ({
                    ...latest,
                    bookmarks,
                    pending: recoveredRemovals
                        ? latest.pending.filter((change) => !recoveredRemovals.has(changeId(change)))
                        : latest.pending.slice(batch.length),
                }),
                { isCurrent },
            )
            if (!isCurrent()) return
            cache = await read()
        }
    }

    async function refresh() {
        if (!active) return
        const current = session.value
        const owner = listKey.value
        if (current && pendingSync?.session === current) return pendingSync.work
        try {
            // 离线或首次进入时先展示本机副本。已加载的在线列表在获得同步锁后只读一次。
            if (!current || loading.value) await read()
            if (current !== session.value || !active || owner !== listKey.value) return
            if (!current) {
                error.value = ''
                return
            }
            if (pendingSync?.session === current) return pendingSync.work
            syncing.value = true
            const work = (async () => {
                try {
                    await withSyncLock(current.owner, () => sync(current))
                    if (!active || session.value !== current) return
                    error.value = ''
                    if (!conflicts.value) lastSynced.value = Date.now()
                } catch (cause) {
                    if (!active || session.value !== current) return
                    error.value =
                        cause instanceof AccountHttpError && cause.status === 404
                            ? t('home.bookmarkSyncUnsupported')
                            : cause instanceof AccountHttpError && cause.status === 409
                              ? cause.message
                              : t('home.bookmarkSyncOffline')
                } finally {
                    if (pendingSync?.session === current) pendingSync = undefined
                    if (active && session.value === current) syncing.value = false
                }
            })()
            pendingSync = { session: current, work }
            await work
        } catch {
            if (active && session.value === current && listKey.value === owner) {
                error.value = t('home.bookmarkReadFailed')
                loading.value = false
            }
        }
    }

    async function edit(change: BookmarkChange) {
        await editList([change])
    }

    async function importList(bookmarks: Bookmark[], isCurrent?: () => boolean) {
        return editList(
            bookmarks.map((bookmark) => ({ type: 'add', bookmark })),
            true,
            isCurrent,
        )
    }

    async function editList(changes: BookmarkChange[], importing = false, isCurrent?: () => boolean) {
        const owner = listKey.value
        if (loading.value || !active) throw new Error(t('home.bookmarkWait'))
        const space = workspace?.current.value
        const id = readId
        let added = 0
        const result = await changeCache(owner, (cache) => {
            if (isCurrent && !isCurrent()) throw new Error(t('todos.sessionChanged'))
            added = 0
            const bookmarks = applyChanges(cache.bookmarks, [...(cache.conflicts ?? []), ...cache.pending])
            const move = changes[0]
            if (changes.length === 1 && move.type === 'move') {
                const index = bookmarks.findIndex((item) => item.id === move.id)
                if (moveDestination(bookmarks, index, move.beforeId) < 0) return cache
            }
            const urls = new Set(importing ? bookmarks.map(bookmarkKey) : [])
            const accepted = changes.filter((change) => {
                if (change.type !== 'add') return true
                if (importing) {
                    const key = bookmarkKey(change.bookmark)
                    if (urls.has(key)) return false
                    urls.add(key)
                }
                added++
                return true
            })
            if (!accepted.length) return cache
            if (added && bookmarks.length + added > bookmarkLimit) {
                throw new Error(t('home.bookmarkLimit', { max: bookmarkLimit }))
            }
            if (owner === guest) return { ...cache, bookmarks: applyChanges(cache.bookmarks, accepted) }
            // These items do not exist on the server yet; syncing edits to them would silently do nothing.
            const cloudIds = new Set(cache.bookmarks.map((bookmark) => bookmark.id))
            const stagedAdds = new Set(
                cache.conflicts?.flatMap((change) =>
                    change.type === 'add' && !cloudIds.has(change.bookmark.id) ? [change.bookmark.id] : [],
                ),
            )
            const staged = [...(cache.conflicts ?? [])]
            const pending = [...cache.pending]
            for (const change of accepted) {
                if (
                    stagedAdds.has(changeId(change)) ||
                    (change.type === 'move' && change.beforeId && stagedAdds.has(change.beforeId))
                ) {
                    staged.push(change)
                } else pending.push(change)
            }
            return { ...cache, conflicts: staged, pending }
        })
        if (!result || !active || owner !== listKey.value || space !== workspace?.current.value) return added
        // A concurrent read or another window may have overtaken this transaction.
        if (id === readId) {
            ++readId
            publish(result.cache)
        } else await read()
        if (!result.changed || !active || space !== workspace?.current.value) return added
        const signedIn = session.value
        if (!signedIn || signedIn.owner !== owner) return added
        const inFlight = pendingSync?.session === signedIn ? pendingSync.work : undefined
        void Promise.resolve(inFlight).then(() => {
            if (active && signedIn === session.value) return refresh()
        })
        return added
    }

    async function resolveConflicts(mode: 'retry' | 'discard') {
        const owner = listKey.value
        if (owner === guest || !active || loading.value) return
        const space = workspace?.current.value
        const auth = session.value
        const isCurrent = () =>
            active && listKey.value === owner && workspace?.current.value === space && session.value === auth
        try {
            // A response settles a prefix of pending. Do not prepend the retry list while a batch is in flight.
            await withSyncLock(owner, async () => {
                if (!isCurrent()) return
                await changeCache(
                    owner,
                    (cache) =>
                        cache.conflicts?.length
                            ? {
                                  ...cache,
                                  conflicts: [],
                                  pending: mode === 'retry' ? [...cache.conflicts, ...cache.pending] : cache.pending,
                              }
                            : cache,
                    { isCurrent },
                )
            })
            if (pendingSync?.session.owner === owner) await pendingSync.work
            if (isCurrent()) await refresh()
        } catch {
            if (isCurrent()) error.value = t('home.bookmarkEditFailed')
        }
    }

    async function switchList(previousOwner?: string) {
        const current = session.value
        const owner = listKey.value
        const isCurrent = () => active && current === session.value && owner === listKey.value
        ++readId
        if (previousOwner !== owner) {
            items.value = []
            conflicts.value = 0
            loading.value = true
        }
        syncing.value = false
        error.value = ''
        lastSynced.value = 0
        if (workspace && !workspace.current.value) return
        try {
            if (current && !storage) await changeCache(owner, (cache) => cache, { importGuest: true, isCurrent })
            if (isCurrent()) await refresh()
        } catch {
            if (isCurrent()) {
                error.value = t('home.bookmarkReadFailed')
                loading.value = false
            }
        }
    }

    channel?.addEventListener('message', (event) => {
        if (event.data === listKey.value) void read().catch(() => {})
    })
    watch(
        [session, listKey, () => workspace?.current.value],
        ([, , space], [, previousOwner, previousSpace]) => {
            void switchList(space !== previousSpace ? undefined : previousOwner)
        },
        { immediate: true, flush: 'sync' },
    )
    onScopeDispose(() => {
        active = false
        channel?.close()
        void database?.then(
            (db) => db.close(),
            () => {},
        )
    })
    return {
        items,
        loading,
        syncing,
        error,
        lastSynced,
        conflicts,
        resolveConflicts,
        edit,
        importList,
        poll: (background: boolean) => {
            if (!background || session.value) return refresh()
        },
        refresh: () => (loading.value ? switchList(listKey.value) : refresh()),
    }
}

function bookmarkKey(bookmark: Bookmark) {
    return bookmarkUrl(bookmark.url) ?? bookmark.url
}
