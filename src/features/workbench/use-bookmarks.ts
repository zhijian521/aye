import { t } from '../../localization'
import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import { onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { AccountHttpError } from '../../contracts/account-service'
import { bookmarkLimit, bookmarkTitleLimit, bookmarkUrl } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange, BookmarksApi } from '../../contracts/bookmarks'

interface Session { owner: string; session: number }
// conflicts：被云端拒绝（409 容量超限）的本机变更，不再自动重试，等待用户确认。
interface BookmarkCache { bookmarks: Bookmark[]; pending: BookmarkChange[]; conflicts?: BookmarkChange[] }
interface BookmarkDatabase extends DBSchema {
  lists: { key: string; value: BookmarkCache }
}

const guest = 'guest'
const legacyKey = 'aye.workbench.bookmarks'
const batchSize = 50
const empty: BookmarkCache = { bookmarks: [], pending: [] }

function legacyBookmarks(): Bookmark[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(legacyKey) ?? '[]')
    if (!Array.isArray(raw)) return []
    // Assign fresh IDs once inside the database transaction that imports the old list.
    return raw.flatMap(item => {
      const url = typeof item?.url === 'string' && bookmarkUrl(item.url)
      const title = typeof item?.title === 'string' && item.title.trim().slice(0, bookmarkTitleLimit)
      return title && url ? [{ id: crypto.randomUUID(), title, url }] : []
    })
  } catch { return [] }
}

const changeId = (change: BookmarkChange) => change.type === 'add' ? change.bookmark.id : change.id
function applyChanges(bookmarks: Bookmark[], changes: BookmarkChange[]) {
  const list = bookmarks.slice()
  for (const change of changes) {
    const index = list.findIndex(bookmark => bookmark.id === changeId(change))
    if (change.type === 'add') {
      if (index < 0) list.push(change.bookmark)
    } else if (index >= 0) {
      if (change.type === 'remove') list.splice(index, 1)
      if (change.type === 'edit') list[index] = { ...list[index], title: change.title, url: change.url }
      if (change.type === 'move' && change.id !== change.beforeId) {
        const target = change.beforeId === null ? list.length : list.findIndex(bookmark => bookmark.id === change.beforeId)
        if (target >= 0) {
          const [moved] = list.splice(index, 1)
          list.splice(target > index ? target - 1 : target, 0, moved)
        }
      }
    }
  }
  return list
}

export function useBookmarks(session: Readonly<Ref<Session | undefined>>, connect: (session: number) => BookmarksApi) {
  const items = shallowRef<Bookmark[]>([])
  const loading = ref(true)
  const syncing = ref(false)
  const error = ref('')
  const lastSynced = ref(0)
  const conflicts = ref(0)
  let database: ReturnType<typeof openDB<BookmarkDatabase>> | undefined
  let channel: BroadcastChannel | undefined
  let timer: ReturnType<typeof setInterval>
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
    return database ??= openDB<BookmarkDatabase>('aye.bookmarks', 1, {
      upgrade(db) { db.createObjectStore('lists') },
    }).catch(error => {
      database = undefined
      throw error
    })
  }

  async function changeCache(owner: string, update: (value: BookmarkCache) => BookmarkCache, importGuest = false) {
    const tx = (await open()).transaction('lists', 'readwrite')
    let guestCache = await tx.store.get(guest)
    if (!guestCache) {
      guestCache = { bookmarks: legacyBookmarks(), pending: [] }
      await tx.store.put(guestCache, guest)
    }
    let cache = owner === guest ? guestCache : await tx.store.get(owner) ?? empty
    if (importGuest && guestCache.bookmarks.length) {
      cache = { ...cache, pending: [...cache.pending, ...guestCache.bookmarks.map(bookmark => ({ type: 'add' as const, bookmark }))] }
      await tx.store.put(empty, guest)
    }
    let next: BookmarkCache
    try { next = update(cache) }
    catch (error) {
      tx.abort()
      await tx.done.catch(() => {})
      throw error
    }
    await tx.store.put(next, owner)
    await tx.done
    if (active && importGuest) channel?.postMessage(guest)
    if (active && next !== cache) channel?.postMessage(owner)
  }

  async function read() {
    const id = ++readId
    const owner = session.value?.owner ?? guest
    const cache = await (await open()).get('lists', owner)
    if (active && id === readId && owner === (session.value?.owner ?? guest)) {
      items.value = cache ? applyChanges(cache.bookmarks, [...cache.conflicts ?? [], ...cache.pending]) : []
      conflicts.value = cache?.conflicts?.length ?? 0
      loading.value = false
    }
  }

  async function sync(current: Session) {
    const owner = current.owner
    const isCurrent = () => active && session.value === current
    if (!isCurrent()) return
    const api = connect(current.session)
    let cache = await (await open()).get('lists', owner) ?? empty
    if (!isCurrent()) return
    if (!cache.pending.length) {
      const bookmarks = await api.load()
      if (isCurrent()) await changeCache(owner, latest => ({ ...latest, bookmarks }))
      return
    }
    while (isCurrent() && cache.pending.length) {
      const batch = cache.pending.slice(0, batchSize)
      let bookmarks: Bookmark[]
      let recoveredRemovals: Set<string> | undefined
      try { bookmarks = await api.save(batch) }
      catch (error) {
        if (!(error instanceof AccountHttpError && error.status === 409) || !isCurrent()) throw error
        const cloud = await api.load()
        if (!isCurrent()) return
        const cloudIds = new Set(cloud.map(item => item.id))
        const removals = cache.pending.filter(change => change.type === 'remove' && cloudIds.has(change.id)).slice(0, batchSize)
        if (!removals.length) {
          // 重试无法解决容量冲突：移出同步队列，保留给用户确认，避免每次轮询重复撞 409。
          await changeCache(owner, latest => ({
            bookmarks: cloud,
            pending: [],
            conflicts: [...latest.conflicts ?? [], ...latest.pending],
          }))
          await read()
          throw error
        }
        bookmarks = await api.save(removals)
        recoveredRemovals = new Set(removals.map(changeId))
      }
      if (!isCurrent()) return
      await changeCache(owner, latest => ({
        ...latest,
        bookmarks,
        pending: recoveredRemovals
          ? latest.pending.filter(change => !recoveredRemovals.has(changeId(change)))
          : latest.pending.slice(batch.length),
      }))
      await read()
      cache = await (await open()).get('lists', owner) ?? empty
    }
  }

  async function refresh() {
    if (!active) return
    const current = session.value
    if (current && pendingSync?.session === current) return pendingSync.work
    try {
      await read()
      if (current !== session.value || !active || !current) return
      if (pendingSync?.session === current) return pendingSync.work
      syncing.value = true
      const work = (async () => {
        try {
          await withSyncLock(current.owner, () => sync(current))
          if (!active || session.value !== current) return
          await read()
          if (!active || session.value !== current) return
          error.value = ''
          if (!conflicts.value) lastSynced.value = Date.now()
        } catch (cause) {
          if (!active || session.value !== current) return
          error.value = cause instanceof AccountHttpError && cause.status === 404
            ? t('home.bookmarkSyncUnsupported')
            : cause instanceof AccountHttpError && cause.status === 409 ? cause.message : t('home.bookmarkSyncOffline')
        } finally {
          if (pendingSync?.session === current) pendingSync = undefined
          if (active && session.value === current) syncing.value = false
        }
      })()
      pendingSync = { session: current, work }
      await work
    } catch {
      if (active && session.value === current) {
        error.value = t('home.bookmarkReadFailed')
        loading.value = false
      }
    }
  }

  async function edit(change: BookmarkChange) {
    await editList([change])
  }

  async function importList(bookmarks: Bookmark[]) {
    return editList(bookmarks.map(bookmark => ({ type: 'add', bookmark })), true)
  }

  async function editList(changes: BookmarkChange[], importing = false) {
    const current = session.value
    const owner = current?.owner ?? guest
    if (loading.value || !active) throw new Error(t('home.bookmarkWait'))
    let added = 0
    await changeCache(owner, cache => {
      const bookmarks = applyChanges(cache.bookmarks, [...cache.conflicts ?? [], ...cache.pending])
      const urls = new Set(importing ? bookmarks.map(bookmarkKey) : [])
      const accepted = changes.filter(change => {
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
      if (!current) return { ...cache, bookmarks: applyChanges(cache.bookmarks, accepted) }
      // These items do not exist on the server yet; syncing edits to them would silently do nothing.
      const cloudIds = new Set(cache.bookmarks.map(bookmark => bookmark.id))
      const stagedAdds = new Set(cache.conflicts?.flatMap(change =>
        change.type === 'add' && !cloudIds.has(change.bookmark.id) ? [change.bookmark.id] : []))
      const staged = [...cache.conflicts ?? []]
      const pending = [...cache.pending]
      for (const change of accepted) {
        if (stagedAdds.has(changeId(change)) || (change.type === 'move' && change.beforeId && stagedAdds.has(change.beforeId))) {
          staged.push(change)
        } else pending.push(change)
      }
      return { ...cache, conflicts: staged, pending }
    })
    if (!active || current !== session.value) return added
    await read()
    if (!current || (importing && !added)) return added
    const inFlight = pendingSync?.session === current ? pendingSync.work : undefined
    void Promise.resolve(inFlight).then(() => {
      if (active && current === session.value) return refresh()
    })
    return added
  }

  async function resolveConflicts(mode: 'retry' | 'discard') {
    const current = session.value
    if (!current || !active || loading.value) return
    try {
      // A response settles a prefix of pending. Do not prepend the retry list while a batch is in flight.
      await withSyncLock(current.owner, async () => {
        if (!active || current !== session.value) return
        await changeCache(current.owner, cache => cache.conflicts?.length
          ? { ...cache, conflicts: [], pending: mode === 'retry' ? [...cache.conflicts, ...cache.pending] : cache.pending }
          : cache)
      })
      if (!active || current !== session.value) return
      if (pendingSync?.session === current) await pendingSync.work
      if (active && current === session.value) await refresh()
    } catch {
      if (active && current === session.value) error.value = t('home.bookmarkEditFailed')
    }
  }

  async function switchList(current = session.value) {
    ++readId
    conflicts.value = 0
    loading.value = true
    syncing.value = false
    error.value = ''
    lastSynced.value = 0
    items.value = []
    try {
      await changeCache(current?.owner ?? guest, cache => cache, !!current)
      if (active && current === session.value) void refresh()
    } catch {
      if (active && current === session.value) {
        error.value = t('home.bookmarkReadFailed')
        loading.value = false
      }
    }
  }

  const poll = () => { if (!document.hidden) void refresh() }
  watch(session, current => { void switchList(current) })
  onMounted(() => {
    channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('aye.bookmarks') : undefined
    channel?.addEventListener('message', event => {
      if (event.data === (session.value?.owner ?? guest)) void read().catch(() => {})
    })
    window.addEventListener('focus', poll)
    window.addEventListener('online', poll)
    document.addEventListener('visibilitychange', poll)
    timer = setInterval(poll, 30_000)
    void switchList()
  })
  onUnmounted(() => {
    active = false
    clearInterval(timer)
    window.removeEventListener('focus', poll)
    window.removeEventListener('online', poll)
    document.removeEventListener('visibilitychange', poll)
    channel?.close()
    void database?.then(db => db.close(), () => {})
  })
  return { items, loading, syncing, error, lastSynced, conflicts, resolveConflicts, edit, importList, refresh: () => loading.value ? switchList() : refresh() }
}

function bookmarkKey(bookmark: Bookmark) {
  return bookmarkUrl(bookmark.url) ?? bookmark.url
}
