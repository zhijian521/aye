import type { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Workspace } from '../../shared/workspace'
import { configureNotesStorage, readDocument, readDrafts, writeDraft, type NotesDraft } from './notes-storage'
import { t } from '../../localization'
import { computed, onScopeDispose, ref, shallowReactive, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import type { NoteRecoveryApi, NotesCloudApi, NotesEntry, NotesSession } from '../../contracts/notes'
import type { DocumentNode } from '../../ui'
import {
    bodyHash,
    compareNotes,
    hashes,
    positionNotes,
    sameCatalog,
    descendants,
    isActive,
    maxBackupBytes,
    normalizedTitle,
    readBackup,
    sameEntry,
} from './notes-data'
import { createNoteAccess } from './note-encryption'
import { createNotesSync } from './notes-sync'
import {
    emptyLibrary,
    encryptedHashes,
    pendingNotes,
    readBackupSnapshot,
    readLibrary,
    replaceLibrary,
    writeEntry,
} from './notes-storage'
import type { NotesLibrary } from './notes-storage'

const preferencesKey = 'aye.notes.preferences'

export interface NoteEditorPosition {
    selection: EditorSelection
    scroll: ReturnType<EditorView['scrollSnapshot']>
}

function readPreferences() {
    try {
        const data = JSON.parse(localStorage.getItem(preferencesKey) ?? '{}') as Record<string, unknown>
        if (!data || typeof data !== 'object') return {}
        return {
            selected: typeof data.selected === 'string' ? data.selected : undefined,
            expanded: Array.isArray(data.expanded)
                ? data.expanded.filter((value): value is string => typeof value === 'string').slice(0, 240)
                : undefined,
            width: typeof data.width === 'number' && data.width >= 208 && data.width <= 440 ? data.width : undefined,
            favoritesOpen: data.favoritesOpen !== false,
            directoryOpen: typeof data.directoryOpen === 'boolean' ? data.directoryOpen : undefined,
        }
    } catch {
        return {}
    }
}

export function downloadNotesFile(name: string, data: string, type: string) {
    const url = URL.createObjectURL(new Blob([data], { type }))
    const link = document.createElement('a')
    link.href = url
    link.download = name
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function createNotesWorkspace(
    active: Readonly<Ref<boolean>>,
    session: Readonly<Ref<NotesSession | undefined>>,
    connect: (generation: number) => NotesCloudApi,
    previewActive: Readonly<Ref<boolean>>,
    identity: Readonly<Ref<{ owner: string; api: NoteRecoveryApi } | undefined>>,
    storage?: Workspace,
) {
    configureNotesStorage(storage)
    let epoch = 0
    function guard(version: number) {
        if (version !== epoch) throw new Error(t('todos.sessionChanged'))
    }
    const preferences = readPreferences()
    const library = shallowRef<NotesLibrary>(emptyLibrary)
    const loading = ref(true)
    const error = ref('')
    const selected = ref(preferences.selected ?? '')
    const editorPosition = shallowRef<{ id: string; hash: string; position: NoteEditorPosition }>()
    watch(
        [session, selected],
        () => {
            editorPosition.value = undefined
        },
        { flush: 'sync' },
    )
    const expanded = ref<readonly string[]>(preferences.expanded ?? [])
    const directoryOpen = ref(preferences.directoryOpen ?? true)
    const width = ref(preferences.width)
    const favoritesOpen = ref(preferences.favoritesOpen ?? true)
    const query = ref('')
    const byId = computed(() => new Map(library.value.entries.map((item) => [item.id, item])))
    const live = computed(() => library.value.entries.filter((item) => isActive(item, byId.value)))
    const protectedHashes = shallowRef(new Map<string, boolean>())
    watch(
        [active, live],
        async ([enabled, entries], _, cleanup) => {
            if (!enabled) return
            const keys = hashes(entries)
            const known = protectedHashes.value
            const missing = keys.filter((key) => !known.has(key))
            let stale = false
            cleanup(() => {
                stale = true
            })
            try {
                const locked = new Set(missing.length ? await encryptedHashes(missing) : [])
                if (!stale) protectedHashes.value = new Map(keys.map((key) => [key, known.get(key) ?? locked.has(key)]))
            } catch {
                /* Unknown protection state keeps body actions unavailable until refreshed. */
            }
        },
        { immediate: true },
    )
    const tree = computed(() => {
        const children = new Map<string | null, NotesEntry[]>()
        for (const entry of live.value) {
            const siblings = children.get(entry.parentId) ?? []
            siblings.push(entry)
            children.set(entry.parentId, siblings)
        }
        function branch(parentId: string | null): DocumentNode[] {
            return (children.get(parentId) ?? []).sort(compareNotes).map((entry) => ({
                id: entry.id,
                label: entry.title,
                kind: entry.kind,
                ...(entry.kind === 'folder' && { children: branch(entry.id) }),
            }))
        }
        return branch(null)
    })
    const current = computed(() => live.value.find((item) => item.id === selected.value))
    const trash = computed(() =>
        library.value.entries.filter((entry) => entry.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!),
    )
    const destination = computed(() =>
        current.value?.kind === 'folder' ? current.value.id : (current.value?.parentId ?? null),
    )
    const access = createNoteAccess()
    // Recovery depends on the verified account and space, independently of sync preferences.
    const ownerOfLibrary = computed(() => (storage ? storage.current.value?.owner : library.value.baseline?.owner))
    const protectionScope = computed(() => {
        const account = identity.value
        const owner = storage ? ownerOfLibrary.value : (ownerOfLibrary.value ?? account?.owner)
        if (owner && account?.owner === owner) return { kind: 'account' as const, api: account.api }
        if (owner || (storage && storage.current.value?.id !== 'guest')) return { kind: 'signedOut' as const }
        return { kind: 'device' as const }
    })
    watch(identity, access.clear, { flush: 'sync' })
    // Same-space fallback for failed writes. Protected documents arrive here already sealed.
    const volatileDrafts = shallowReactive(new Map<string, NotesDraft>())
    function mergeDrafts(saved: NotesDraft[], id?: string) {
        const pending = [...volatileDrafts.values()].filter((item) => !id || item.documentId === id)
        saved.sort((a, b) => b.updatedAt - a.updatedAt)
        return [...pending, ...saved.filter((item) => !volatileDrafts.has(item.id))]
    }
    async function drafts(id?: string) {
        return mergeDrafts(await readDrafts(id), id)
    }
    async function openDocument(id: string, hash: string) {
        const { body, drafts } = await readDocument(id, hash)
        return { markdown: body, drafts: mergeDrafts(drafts, id) }
    }
    async function retryDrafts() {
        const version = epoch
        await editorWrites
        for (const [id, draft] of volatileDrafts) {
            guard(version)
            await writeDraft(draft)
            if (volatileDrafts.get(id) === draft) volatileDrafts.delete(id)
        }
    }
    storage?.beforeSwitch.add(retryDrafts)
    const sync = createNotesSync(session, connect, publish)
    let pendingRead: Promise<void> | undefined
    let lastReadStarted = -Infinity
    let editorWrites: Promise<void> = Promise.resolve()
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('aye.notes') : undefined

    function publish(next: NotesLibrary, broadcast = true) {
        if (next.generation < library.value.generation) return
        const changed = next.generation !== library.value.generation
        if (!changed && !broadcast && JSON.stringify(next) === JSON.stringify(library.value)) return
        library.value = next
        if (changed && broadcast) channel?.postMessage(next.generation)
    }

    function refresh(wakeAt?: number) {
        if (pendingRead) return pendingRead
        // 选空间或打开页面可能已在唤醒合并期间读完目录。手动重试仍直接读取。
        if (wakeAt !== undefined && lastReadStarted > wakeAt && !error.value) return Promise.resolve()
        const version = epoch
        pendingRead = (async () => {
            try {
                // Selecting a space synchronously starts a fresh read for its own epoch.
                if (storage && !storage.current.value) {
                    await storage.ready()
                    if (version !== epoch) return pendingRead
                }
                const started = performance.now()
                const next = await readLibrary()
                if (version !== epoch) return
                publish(next, false)
                lastReadStarted = started
                error.value = ''
            } catch (cause) {
                if (version === epoch) error.value = cause instanceof Error ? cause.message : t('notes.localReadError')
            } finally {
                if (version === epoch) {
                    loading.value = false
                    pendingRead = undefined
                }
            }
        })()
        return pendingRead
    }

    function focus(wakeAt?: number) {
        const current = session.value
        // Desktop notes are scoped to a verified space. The web preview shares one legacy library.
        if (current && (storage || active.value)) {
            const version = epoch
            void refresh(wakeAt).then(() => {
                if (epoch === version && session.value === current && !error.value) return sync.sync()
            })
        } else if (active.value || previewActive.value) void refresh(wakeAt)
    }

    channel?.addEventListener('message', () => {
        if (active.value || previewActive.value) void refresh()
    })
    if (storage)
        watch(
            storage.current,
            (space) => {
                access.clear()
                volatileDrafts.clear()
                protectedHashes.value = new Map()
                epoch++
                pendingRead = undefined
                lastReadStarted = -Infinity
                loading.value = true
                error.value = ''
                query.value = selected.value = ''
                expanded.value = []
                library.value = emptyLibrary
                sync.reset()
                if (space && !session.value && (active.value || previewActive.value)) void refresh()
            },
            { flush: 'sync' },
        )
    watch(
        [active, previewActive],
        () => {
            if (active.value) focus()
            else if (previewActive.value) void refresh()
        },
        { immediate: true },
    )
    watch(session, () => {
        access.clear()
        sync.reset()
        focus()
    })
    onScopeDispose(() => {
        storage?.beforeSwitch.delete(retryDrafts)
        epoch++
        pendingRead = undefined
        sync.reset()
        channel?.close()
    })
    watch([selected, expanded, directoryOpen, width, favoritesOpen], () => {
        try {
            localStorage.setItem(
                preferencesKey,
                JSON.stringify({
                    selected: selected.value,
                    expanded: expanded.value,
                    directoryOpen: directoryOpen.value,
                    width: width.value,
                    favoritesOpen: favoritesOpen.value,
                }),
            )
        } catch {
            /* 笔记数据独立于显示偏好。 */
        }
    })

    async function checkBeforeServiceChange() {
        const version = epoch
        await retryDrafts()
        guard(version)
        let pending = await pendingNotes()
        guard(version)
        if (pending?.changes && session.value && !sync.conflict.value) {
            await sync.sync()
            guard(version)
            pending = await pendingNotes()
            guard(version)
        }
        return !!(pending?.changes || pending?.drafts)
    }

    function paths(id: string | null) {
        const result: NotesEntry[] = []
        for (
            let next = id ? byId.value.get(id) : undefined;
            next;
            next = next.parentId ? byId.value.get(next.parentId) : undefined
        )
            result.unshift(next)
        return result
    }

    function show(entry: NotesEntry) {
        expanded.value = [...new Set([...expanded.value, ...paths(entry.parentId).map((item) => item.id)])]
        selected.value = entry.id
        query.value = ''
    }

    function committed(next: NotesLibrary) {
        publish(next)
        sync.schedule()
    }

    function queueEditorWrite<T>(write: () => Promise<T>) {
        const version = epoch
        const result = editorWrites.then(() => {
            guard(version)
            return write()
        })
        editorWrites = result.then(
            () => {},
            () => {},
        )
        return result
    }

    function createBlankDocument(parentId: string | null, navigate = true) {
        const titles = new Set(live.value.filter((item) => item.parentId === parentId).map((item) => item.title))
        let title = t('notes.untitled')
        for (let index = 2; titles.has(title); index++) title = t('notes.untitledNumber', { number: index })
        return create('document', title, parentId, '', navigate)
    }

    async function create(
        kind: 'folder' | 'document',
        title: string,
        parentId: string | null,
        markdown = '',
        navigate = true,
        operation?: { id: string; valid: () => boolean },
    ) {
        const version = epoch
        const common = {
            id: operation?.id ?? crypto.randomUUID(),
            parentId,
            title: normalizedTitle(title),
            updatedAt: Date.now(),
            deletedAt: null,
        }
        const entry: NotesEntry =
            kind === 'folder' ? { ...common, kind, hash: null } : { ...common, kind, hash: await bodyHash(markdown) }
        guard(version)
        const next = await writeEntry(entry, undefined, markdown, operation?.valid)
        guard(version)
        committed(next)
        if (navigate) show(entry)
        return entry
    }

    async function change(
        entry: NotesEntry,
        fields: Partial<Pick<NotesEntry, 'title' | 'parentId' | 'deletedAt' | 'favorite'>>,
    ) {
        const version = epoch
        const next: NotesEntry = { ...entry, ...fields }
        if (fields.parentId !== undefined && fields.parentId !== entry.parentId) delete next.rank
        if (!next.favorite) delete next.favorite
        if (fields.title !== undefined || fields.deletedAt !== undefined || fields.parentId !== undefined)
            next.updatedAt = Date.now()
        if (fields.title !== undefined) next.title = normalizedTitle(fields.title)
        if (!sameEntry(entry, next)) {
            const saved = await writeEntry(next, entry)
            guard(version)
            committed(saved)
        }
    }

    async function position(parentId: string | null, placement?: Parameters<typeof positionNotes>[2]) {
        const version = epoch
        const snapshot = library.value
        const entries = positionNotes(snapshot.entries, parentId, placement)
        if (sameCatalog(entries, snapshot.entries)) return
        const next = await replaceLibrary(snapshot.generation, entries, {}, snapshot.baseline, () => version === epoch)
        guard(version)
        committed(next)
    }

    async function removeForever(entry: NotesEntry) {
        const snapshot = library.value
        const removed = new Set([entry.id, ...descendants(snapshot.entries, entry.id).map((item) => item.id)])
        committed(
            await replaceLibrary(
                snapshot.generation,
                snapshot.entries.filter((item) => !removed.has(item.id)),
                {},
                snapshot.baseline,
            ),
        )
    }

    function restore(entry: NotesEntry) {
        const parent = entry.parentId ? byId.value.get(entry.parentId) : undefined
        const original = parent && isActive(parent, byId.value)
        return change(entry, { deletedAt: null, parentId: original ? entry.parentId : null })
    }

    async function exportBackup() {
        const backup = await readBackupSnapshot()
        downloadNotesFile(
            `aye-notes-${new Date().toISOString().slice(0, 10)}.json`,
            JSON.stringify(backup),
            'application/json',
        )
    }

    async function restoreBackup(file: File) {
        const version = epoch
        if (file.size > maxBackupBytes) throw new Error(t('notes.backupTooLarge'))
        const snapshot = await readLibrary()
        const restored = await readBackup(JSON.parse(await file.text()))
        guard(version)
        access.clear()
        committed(await replaceLibrary(snapshot.generation, restored.entries, restored.bodies, snapshot.baseline))
    }

    return {
        storage,
        width,
        favoritesOpen,
        protectedHashes,
        position,
        access,
        protectionScope,
        drafts,
        openDocument,
        volatileDrafts,
        editorPosition,
        library,
        loading,
        error,
        selected,
        expanded,
        directoryOpen,
        query,
        current,
        trash,
        tree,
        destination,
        live,
        byId,
        sync,
        create,
        createBlankDocument,
        change,
        restore,
        removeForever,
        paths,
        show,
        focus,
        refresh,
        committed,
        exportBackup,
        restoreBackup,
        checkBeforeServiceChange,
        queueEditorWrite,
        waitForEditorWrites: () => editorWrites,
    }
}

export type NotesWorkspace = ReturnType<typeof createNotesWorkspace>
