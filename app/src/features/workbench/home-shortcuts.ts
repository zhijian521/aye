import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { AccountHttpError } from '../../contracts/account-service'
import {
    validShortcutIds,
    validSearchEngine,
    type WorkbenchPreferences,
    type HomeShortcutsApi,
    type ShortcutSnapshot,
} from '../../contracts/home-shortcuts'
import { t } from '../../localization'
import { moduleStorage, type Workspace } from '../../shared/workspace'
import type { WorkbenchSession } from './workbench-sync'

type Layout = ShortcutSnapshot & { pending: boolean }
const empty: Layout = { revision: 0, ids: null, pending: false }
const sameIds = (left: Layout['ids'], right: Layout['ids']) =>
    left === right || !!(left && right && left.length === right.length && left.every((id, i) => id === right[i]))

const samePreferences = (left: WorkbenchPreferences, right: WorkbenchPreferences) =>
    sameIds(left.ids, right.ids) && left.searchEngine === right.searchEngine && left.sidebarOpen === right.sidebarOpen

function validSnapshot(data: ShortcutSnapshot) {
    return (
        data &&
        Number.isInteger(data.revision) &&
        data.revision >= 0 &&
        data.revision <= 0xffffffff &&
        (data.ids === null || validShortcutIds(data.ids)) &&
        (data.searchEngine === undefined || validSearchEngine(data.searchEngine)) &&
        (data.sidebarOpen === undefined || typeof data.sidebarOpen === 'boolean') &&
        (data.revision === 0 || !samePreferences(data, empty))
    )
}

export function useHomeShortcuts(
    workspace: Workspace | undefined,
    owner: Readonly<Ref<string | undefined>>,
    session: Readonly<Ref<WorkbenchSession | undefined>>,
    connect: (generation: number) => HomeShortcutsApi,
) {
    const scope = computed(() => (workspace ? workspace.current.value : (owner.value ?? null)))
    const webKey = computed(() => `aye.home.shortcuts.space:${owner.value ?? 'guest'}`)
    const storage = workspace && moduleStorage(workspace, 'shortcuts', () => empty)
    const layout = shallowRef(empty)
    const guestSidebarOpen = ref(true)
    const ready = ref(false)
    const error = ref('')
    const preferenceError = ref('')
    const syncError = ref('')
    const conflict = ref(false)
    const pendingSync = shallowRef<Promise<void>>()
    const lastSynced = ref(0)
    let generation = 0
    let retry = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function access(change?: (current: Layout) => Layout, isCurrent = () => true) {
        const current = generation
        const check = () => {
            if (generation !== current || !isCurrent()) throw new Error(t('todos.sessionChanged'))
        }
        const update = (data: Layout, save: (next: Layout) => void) => {
            check()
            if (
                !validSnapshot(data) ||
                typeof data.pending !== 'boolean' ||
                (data.pending && samePreferences(data, empty))
            )
                throw new Error(t('home.shortcutReadFailed'))
            const next = change ? change(data) : data
            if (next !== data) save(next)
            return next
        }
        const key = webKey.value
        const webAccess = () => {
            check()
            return update(JSON.parse(localStorage.getItem(key) ?? JSON.stringify(empty)), (next) =>
                localStorage.setItem(key, JSON.stringify(next)),
            )
        }
        const result = storage
            ? await storage(update)
            : navigator.locks
              ? await navigator.locks.request(key, webAccess)
              : webAccess()
        check()
        layout.value = result
        if (!owner.value) guestSidebarOpen.value = result.sidebarOpen ?? true
        return result
    }

    function schedule(delay: number) {
        clearTimeout(timer)
        if (!session.value || !ready.value || conflict.value) return
        if (pendingSync.value) retry = true
        else timer = setTimeout(() => void sync(), delay)
    }

    async function load() {
        const current = generation
        try {
            await access()
            if (generation !== current) return
            error.value = ''
            ready.value = true
            schedule(100)
        } catch {
            if (generation === current) error.value = t('home.shortcutReadFailed')
        }
    }

    async function save(ids: string[], expected: Layout['ids']) {
        if (!ready.value || !validShortcutIds(ids)) throw new Error(t('home.shortcutSaveFailed'))
        const saved = await updatePreferences({ ids }, expected)
        return sameIds(saved.ids, ids)
    }

    async function updatePreferences(patch: Partial<WorkbenchPreferences>, expectedIds?: Layout['ids']) {
        if (!ready.value) throw new Error(t('home.preferenceSaveFailed'))
        const pending = !!owner.value
        const saved = await access((copy) => {
            // 在本机读写事务内核对顺序，避免旧弹窗覆盖另一个窗口刚保存的入口。
            if (expectedIds !== undefined && !sameIds(copy.ids, expectedIds)) return copy
            const next = { ...copy, ...patch, pending }
            return samePreferences(copy, next) ? copy : next
        })
        if (saved.pending) schedule(0)
        return saved
    }

    async function savePreference(patch: Omit<Partial<WorkbenchPreferences>, 'ids'>) {
        const current = generation
        preferenceError.value = ''
        try {
            await updatePreferences(patch)
        } catch {
            if (current === generation) preferenceError.value = t('home.preferenceSaveFailed')
        }
    }

    async function sync(resolve?: 'local' | 'cloud') {
        const auth = session.value
        if (pendingSync.value) return pendingSync.value
        if (!auth || auth.owner !== owner.value || !ready.value || (conflict.value && !resolve)) return
        clearTimeout(timer)
        pendingSync.value = synchronize(auth, resolve)
        return pendingSync.value
    }

    async function synchronize(auth: WorkbenchSession, resolve?: 'local' | 'cloud') {
        const id = generation
        const current = () => id === generation && session.value === auth
        try {
            const start = await access(undefined, current)
            if (!current()) return
            const api = connect(auth.session)
            let remote = await api.load()
            if (!current()) return
            if (!validSnapshot(remote)) throw new Error()
            const upload = start.pending && resolve !== 'cloud'
            if (upload && !samePreferences(start, remote)) {
                if (start.revision !== remote.revision && resolve !== 'local') {
                    conflict.value = true
                    syncError.value = ''
                    return
                }
                const { ids, searchEngine, sidebarOpen } = start
                const saved = await api.save({ revision: remote.revision, ids, searchEngine, sidebarOpen })
                if (!current()) return
                if (saved.conflict === true) {
                    conflict.value = true
                    syncError.value = ''
                    return
                }
                if (!validSnapshot(saved) || saved.conflict !== false || !samePreferences(saved, start))
                    throw new Error()
                remote = saved
            }
            await access((copy) => {
                if (copy.revision > remote.revision && copy.revision !== start.revision) return copy
                if (!samePreferences(copy, start) || copy.pending !== start.pending) {
                    // A newer edit can build on an acknowledgement of our own previous edit.
                    return upload && copy.revision !== remote.revision ? { ...copy, revision: remote.revision } : copy
                }
                if (copy.revision === remote.revision && !copy.pending && samePreferences(copy, remote)) return copy
                const { revision, ids, searchEngine, sidebarOpen } = remote
                return { revision, ids, searchEngine, sidebarOpen, pending: false }
            }, current)
            if (current()) {
                // 成功的下载已覆盖同期重连。若仍有新编辑，或重连时旧请求失败，则尽快补一次。
                retry = layout.value.pending
                conflict.value = false
                syncError.value = ''
                if (!retry) lastSynced.value = Date.now()
            }
        } catch (cause) {
            if (current())
                syncError.value = t(
                    cause instanceof AccountHttpError && cause.status === 404
                        ? 'home.shortcutSyncUnsupported'
                        : 'home.shortcutSyncFailed',
                )
        } finally {
            if (current()) {
                pendingSync.value = undefined
                schedule(retry ? 100 : 60_000)
                retry = false
            }
        }
    }

    function resetSync() {
        clearTimeout(timer)
        pendingSync.value = undefined
        conflict.value = retry = false
        syncError.value = ''
        lastSynced.value = 0
    }
    watch(
        scope,
        (space) => {
            generation++
            resetSync()
            ready.value = false
            error.value = preferenceError.value = ''
            layout.value = empty
            if (space !== undefined) void load()
        },
        { immediate: true, flush: 'sync' },
    )
    watch(
        session,
        () => {
            resetSync()
            schedule(100)
        },
        { flush: 'sync' },
    )
    const reconnect = () => schedule(50)
    function readOtherTab(event: StorageEvent) {
        if (!workspace && event.key === webKey.value) void load()
    }
    window.addEventListener('focus', reconnect)
    window.addEventListener('online', reconnect)
    window.addEventListener('storage', readOtherTab)
    onScopeDispose(() => {
        generation++
        ready.value = false
        resetSync()
        window.removeEventListener('focus', reconnect)
        window.removeEventListener('online', reconnect)
        window.removeEventListener('storage', readOtherTab)
    })
    return {
        ids: computed(() => layout.value.ids),
        searchEngine: computed(() => layout.value.searchEngine ?? 'google'),
        sidebarOpen: computed(() => layout.value.sidebarOpen ?? guestSidebarOpen.value),
        savePreference,
        preferenceError,
        pending: computed(() => layout.value.pending),
        scope,
        ready,
        error,
        load,
        save,
        sync,
        syncError,
        conflict,
        syncing: computed(() => !!pendingSync.value),
        lastSynced,
    }
}

export type HomeShortcutSettings = ReturnType<typeof useHomeShortcuts>
