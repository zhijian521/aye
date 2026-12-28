import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { AccountHttpError } from '../../contracts/account-service'
import {
    shortcutLimit,
    validShortcutIds,
    validSearchEngine,
    type WorkbenchPreferences,
    type HomeShortcutsApi,
    type ShortcutSnapshot,
} from '../../contracts/home-shortcuts'
import { t } from '../../localization'
import { moduleStorage, type Workspace } from '../../shared/workspace'

type Session = { owner: string; session: number }
type Layout = ShortcutSnapshot & { pending: boolean }
const legacyKey = 'aye.home.shortcuts'
const searchKey = 'aye.settings.search-engine'
const empty: Layout = { revision: 0, ids: null, pending: false }
const sameIds = (left: Layout['ids'], right: Layout['ids']) =>
    left === right || !!(left && right && left.length === right.length && left.every((id, i) => id === right[i]))

const samePreferences = (left: WorkbenchPreferences, right: WorkbenchPreferences) =>
    sameIds(left.ids, right.ids) && left.searchEngine === right.searchEngine && left.sidebarOpen === right.sidebarOpen

function readLegacyEngine() {
    try {
        const value = localStorage.getItem(searchKey)
        if (validSearchEngine(value)) return value
    } catch {
        // Restricted browser storage leaves the default engine in place.
    }
}

function readLegacyLayout() {
    try {
        const ids: unknown = JSON.parse(localStorage.getItem(legacyKey) ?? 'null')
        if (Array.isArray(ids)) {
            const unique = [...new Set(ids.filter((id) => validShortcutIds([id])))].slice(0, shortcutLimit)
            if (validShortcutIds(unique)) return unique
        }
    } catch {
        // A missing or unreadable legacy preference leaves the default layout in place.
    }
    return null
}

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
    webOwner: Readonly<Ref<string | undefined>>,
    session: Readonly<Ref<Session | undefined>>,
    connect: (generation: number) => HomeShortcutsApi,
) {
    const scope = computed(() => (workspace ? workspace.current.value : (webOwner.value ?? null)))
    const owner = computed(() => (workspace ? workspace.current.value?.owner : webOwner.value))
    const legacy = readLegacyLayout()
    const legacyEngine = readLegacyEngine()
    const webKey = computed(() => `${legacyKey}.space:${webOwner.value ?? 'guest'}`)
    const storage = workspace && moduleStorage(workspace, 'shortcuts', () => empty)
    const layout = shallowRef(empty)
    const guestSidebarOpen = ref(true)
    const ready = ref(false)
    const error = ref('')
    const preferenceError = ref('')
    const syncError = ref('')
    const conflict = ref(false)
    const syncing = ref(false)
    const lastSynced = ref(0)
    let generation = 0
    let runId = 0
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
        if (session.value && ready.value && !conflict.value) timer = setTimeout(() => void sync(), delay)
    }

    async function load() {
        const current = generation
        try {
            const useLegacy = workspace ? workspace.current.value?.id === 'guest' : !owner.value
            await access((copy) => {
                if (!useLegacy) return copy
                const preferences = {
                    ...copy,
                    ids: copy.ids ?? legacy,
                    searchEngine: copy.searchEngine ?? legacyEngine,
                }
                return samePreferences(copy, preferences) ? copy : preferences
            })
            if (generation !== current) return
            error.value = ''
            ready.value = true
            schedule(100)
        } catch {
            if (generation === current) error.value = t('home.shortcutReadFailed')
        }
    }

    async function save(ids: string[]) {
        if (!ready.value || !validShortcutIds(ids)) throw new Error(t('home.shortcutSaveFailed'))
        await updatePreferences({ ids })
    }

    async function updatePreferences(patch: Partial<WorkbenchPreferences>) {
        if (!ready.value) throw new Error(t('home.preferenceSaveFailed'))
        const pending = !!owner.value
        await access((copy) => {
            const next = { ...copy, ...patch, pending }
            return samePreferences(copy, next) ? copy : next
        })
        schedule(0)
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
        if (!auth || auth.owner !== owner.value || !ready.value || (conflict.value && !resolve)) return
        if (syncing.value) {
            retry = true
            return
        }
        const id = ++runId
        const current = () => id === runId && session.value === auth
        syncing.value = true
        try {
            const start = await access(undefined, current)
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
                    retry = true
                    // A newer edit can build on an acknowledgement of our own previous edit.
                    return upload && copy.revision !== remote.revision ? { ...copy, revision: remote.revision } : copy
                }
                if (copy.revision === remote.revision && !copy.pending && samePreferences(copy, remote)) return copy
                const { revision, ids, searchEngine, sidebarOpen } = remote
                return { revision, ids, searchEngine, sidebarOpen, pending: false }
            }, current)
            if (current()) {
                conflict.value = false
                syncError.value = ''
                lastSynced.value = Date.now()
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
                syncing.value = false
                schedule(retry ? 100 : 60_000)
                retry = false
            }
        }
    }

    watch(
        scope,
        (space) => {
            generation++
            runId++
            clearTimeout(timer)
            ready.value = syncing.value = conflict.value = retry = false
            error.value = syncError.value = preferenceError.value = ''
            lastSynced.value = 0
            layout.value = empty
            if (space !== undefined) void load()
        },
        { immediate: true, flush: 'sync' },
    )
    watch(
        session,
        () => {
            runId++
            syncing.value = conflict.value = retry = false
            syncError.value = ''
            lastSynced.value = 0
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
        runId++
        clearTimeout(timer)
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
        accountSpace: computed(() => !!owner.value),
        legacy,
        scope,
        ready,
        error,
        load,
        save,
        sync,
        syncError,
        conflict,
        syncing,
        lastSynced,
    }
}

export type HomeShortcutSettings = ReturnType<typeof useHomeShortcuts>
