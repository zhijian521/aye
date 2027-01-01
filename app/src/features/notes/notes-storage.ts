import { moduleStorage, type Workspace } from '../../shared/workspace'
import { t } from '../../localization'
import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import type { NoteExcerpt, NotesCatalog, NotesEntry } from '../../contracts/notes'
import { isEncrypted } from './note-encryption'
import type { NotesBackup } from './notes-data'
import { hashes, isActive, sameCatalog, sameEntry, sortedEntries, validateTree } from './notes-data'

export interface NotesDraft {
    id: string
    documentId: string
    title: string
    markdown: string
    baseHash: string
    updatedAt: number
}

export interface NotesLibrary {
    generation: number
    entries: NotesEntry[]
    baseline?: { owner: string; catalog: NotesCatalog }
}

interface Schema extends DBSchema {
    library: { key: string; value: NotesLibrary }
    bodies: { key: string; value: string }
    drafts: { key: string; value: NotesDraft; indexes: { document: string } }
}

const key = 'current'
export const emptyLibrary: NotesLibrary = { generation: 0, entries: [] }
let database: ReturnType<typeof openDB<Schema>> | undefined

function openNotes() {
    return (database ??= openDB<Schema>('aye.notes', 1, {
        upgrade(db) {
            db.createObjectStore('library')
            db.createObjectStore('bodies')
            db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('document', 'documentId')
        },
        blocking(_oldVersion, _newVersion, event) {
            ;(event.target as IDBDatabase | null)?.close()
            database = undefined
        },
        terminated() {
            database = undefined
        },
    }).catch((cause) => {
        database = undefined
        throw cause
    }))
}

export interface NotesData {
    library: NotesLibrary
    bodies: Record<string, string>
    drafts: NotesDraft[]
}
let storage: ReturnType<typeof moduleStorage<NotesData>> | undefined
export function configureNotesStorage(workspace?: Workspace) {
    storage =
        workspace &&
        moduleStorage<NotesData>(workspace, 'notes', () => ({
            library: emptyLibrary,
            bodies: {},
            drafts: [],
        }))
}

export async function readLibrary() {
    if (storage) return (await storage.readPart({ part: 'library' }, ({ library }) => ({ library }))).library
    return (await (await openNotes()).get('library', key)) ?? emptyLibrary
}

export async function pendingNotes() {
    if (!storage) return
    return storage(({ library, drafts }, _, space) => {
        if (!space.owner) return
        const base = library.baseline?.owner === space.owner ? library.baseline.catalog.entries : []
        return { changes: !sameCatalog(library.entries, base), drafts: drafts.length > 0 }
    })
}

async function readBodies(hashes: string[]) {
    if (storage) return (await storage.readPart({ part: 'bodies', hashes }, ({ bodies }) => ({ bodies }))).bodies
    const db = await openNotes()
    const store = db.transaction('bodies').store
    return Object.fromEntries(await Promise.all(hashes.map(async (key) => [key, await store.get(key)] as const)))
}

export async function readBody(hash: string) {
    const markdown = (await readBodies([hash]))[hash]
    if (markdown === undefined) throw new Error(t('notes.bodyMissing'))
    return markdown
}

// Read only the protection state, never cache a second copy of the note text in the tree.
export async function encryptedHashes(keys: string[]) {
    if (storage)
        return (await storage.readPart({ part: 'protection', hashes: keys }, () => ({ protected: [] as string[] })))
            .protected
    const bodies = await readBodies(keys)
    return keys.filter((key) => isEncrypted(bodies[key] ?? ''))
}

// Batch the home preview so SQLite only needs a single workspace read.
export async function readNoteExcerpts(hashes: string[]) {
    function excerpt(markdown = ''): NoteExcerpt {
        if (isEncrypted(markdown)) return { encrypted: true }
        const text = markdown
            .slice(0, 512)
            .replace(/!\[.*?\]\(.*?\)/g, '')
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/^[#>\s*-]+/gm, '')
            .replace(/[*_`]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 100)
        return { encrypted: false, text }
    }
    if (!hashes.length) return []
    const bodies = await readBodies(hashes)
    return hashes.map((hash) => excerpt(bodies[hash]))
}

export async function readBackupSnapshot(): Promise<NotesBackup> {
    if (storage)
        return storage<NotesBackup>((data) => ({
            format: 'aye-notes',
            version: 1,
            entries: data.library.entries,
            bodies: data.bodies,
        }))
    const tx = (await openNotes()).transaction(['library', 'bodies'], 'readonly')
    const { entries } = (await tx.objectStore('library').get(key)) ?? emptyLibrary
    const store = tx.objectStore('bodies')
    const values = await Promise.all(hashes(entries).map(async (hash) => [hash, await store.get(hash)] as const))
    await tx.done
    const bodies: Record<string, string> = {}
    for (const [hash, markdown] of values) {
        if (markdown === undefined) throw new Error(t('notes.bodyMissing'))
        bodies[hash] = markdown
    }
    return { format: 'aye-notes', version: 1, entries, bodies }
}

// A second window may still have a plaintext editor open after protection changed.
function checkDraft(draft: NotesDraft, encrypted: boolean) {
    if (encrypted && !isEncrypted(draft.markdown)) throw new DraftConflict(t('notes.draftDocumentChanged'))
}

export async function writeDraft(draft: NotesDraft) {
    if (storage)
        return storage.editPart(
            { part: 'draftState', documentId: draft.documentId, draftId: draft.id },
            (): { encrypted: boolean; draft: NotesDraft | null } => ({ encrypted: false, draft: null }),
            ({ encrypted, draft: saved }, edit) => {
                checkDraft(draft, encrypted)
                if (
                    saved?.id === draft.id &&
                    saved.documentId === draft.documentId &&
                    saved.updatedAt === draft.updatedAt &&
                    saved.title === draft.title &&
                    saved.baseHash === draft.baseHash &&
                    saved.markdown === draft.markdown
                )
                    return
                edit({ type: 'draft', draft })
            },
        )
    const tx = (await openNotes()).transaction(stores, 'readwrite')
    const library = await tx.objectStore('library').get(key)
    const entry = library?.entries.find((item) => item.id === draft.documentId)
    if (entry?.hash) checkDraft(draft, isEncrypted((await tx.objectStore('bodies').get(entry.hash)) ?? ''))
    await tx.objectStore('drafts').put(draft)
    await tx.done
}

export async function forkRecoveredDraft(source: NotesDraft, fork: NotesDraft) {
    if (storage)
        return storage((data, save) => {
            const entry = data.library.entries.find((item) => item.id === fork.documentId)
            if (entry?.hash) checkDraft(fork, isEncrypted(data.bodies[entry.hash] ?? ''))
            if (data.drafts.some((d) => d.id === fork.id)) throw new Error(t('notes.catalogChanged'))
            const drafts = data.drafts.filter(
                (d) =>
                    d.id !== source.id ||
                    d.updatedAt !== source.updatedAt ||
                    d.markdown !== source.markdown ||
                    d.baseHash !== source.baseHash,
            )
            save({ ...data, drafts: [...drafts, fork] })
        })
    const tx = (await openNotes()).transaction(stores, 'readwrite')
    const library = await tx.objectStore('library').get(key)
    const entry = library?.entries.find((item) => item.id === fork.documentId)
    if (entry?.hash) checkDraft(fork, isEncrypted((await tx.objectStore('bodies').get(entry.hash)) ?? ''))
    const drafts = tx.objectStore('drafts')
    const current = await drafts.get(source.id)
    await drafts.add(fork)
    // An older recovery prompt may still be open in another window.
    if (
        current?.updatedAt === source.updatedAt &&
        current.markdown === source.markdown &&
        current.baseHash === source.baseHash
    ) {
        await drafts.delete(source.id)
    }
    await tx.done
}

export async function readDrafts(documentId?: string) {
    if (storage) return (await storage.readPart({ part: 'drafts', documentId }, ({ drafts }) => ({ drafts }))).drafts
    const db = await openNotes()
    return documentId ? db.getAllFromIndex('drafts', 'document', documentId) : db.getAll('drafts')
}

export async function readDocument(documentId: string, hash: string) {
    if (storage) {
        const { body, drafts } = await storage.readPart<{ body: string | null; drafts: NotesDraft[] }>(
            { part: 'document', documentId, hashes: [hash] },
            ({ drafts }) => ({ body: null, drafts }),
        )
        if (typeof body !== 'string') throw new Error(t('notes.bodyMissing'))
        return { body, drafts }
    }
    const [body, drafts] = await Promise.all([readBody(hash), readDrafts(documentId)])
    return { body, drafts }
}

export async function discardDraft(id: string) {
    if (storage) return storage((data, save) => save({ ...data, drafts: data.drafts.filter((d) => d.id !== id) }))
    await (await openNotes()).delete('drafts', id)
}

type Stores = ['library', 'bodies', 'drafts']
const stores: Stores = ['library', 'bodies', 'drafts']

function nextLibrary(current: NotesLibrary, change: (current: NotesLibrary) => NotesLibrary) {
    const changed = change(current)
    validateTree(changed.entries)
    return { ...changed, entries: sortedEntries(changed.entries), generation: current.generation + 1 }
}

async function updateLibrary(
    change: (current: NotesLibrary) => NotesLibrary,
    bodies: Record<string, string> = {},
    draft?: NotesDraft,
    canCommit?: () => boolean,
    changingPassword = false,
    requireClean?: string,
) {
    function checkDrafts(drafts: NotesDraft[]) {
        if (drafts.some((item) => item.documentId === draft?.documentId && item.id !== draft?.id))
            throw new Error(t('notes.pendingDrafts'))
    }
    if (storage)
        return storage((data, save) => {
            if (requireClean && data.drafts.some((draft) => draft.documentId === requireClean))
                throw new DraftConflict(t('notes.pendingDrafts'))
            if (changingPassword) checkDrafts(data.drafts)
            const next = nextLibrary(data.library, change)
            const content: Record<string, string> = {}
            for (const hash of hashes(next.entries)) {
                const markdown = bodies[hash] ?? data.bodies[hash]
                if (markdown === undefined) throw new Error(t('notes.catalogBodyMissing'))
                content[hash] = markdown
            }
            if (canCommit && !canCommit()) throw new Error(t('notes.catalogChanged'))
            save({
                library: next,
                bodies: content,
                drafts: data.drafts.filter(
                    (d) => d.id !== draft?.id || (!changingPassword && d.markdown !== draft.markdown),
                ),
            })
            return next
        })
    if (requireClean) throw new DraftConflict(t('notes.catalogChanged'))
    const db = await openNotes()
    const tx = db.transaction(stores, 'readwrite')
    try {
        const libraryStore = tx.objectStore('library')
        const bodyStore = tx.objectStore('bodies')
        const current = (await libraryStore.get(key)) ?? emptyLibrary
        const next = nextLibrary(current, change)
        const wanted = new Set(hashes(next.entries))
        for (const hash of wanted) {
            if (Object.hasOwn(bodies, hash)) await bodyStore.put(bodies[hash], hash)
            else if ((await bodyStore.getKey(hash)) === undefined) throw new Error(t('notes.catalogBodyMissing'))
        }
        for (const hash of hashes(current.entries)) {
            if (!wanted.has(hash)) await bodyStore.delete(hash)
        }
        if (draft) {
            if (changingPassword) checkDrafts(await tx.objectStore('drafts').index('document').getAll(draft.documentId))
            const persisted = await tx.objectStore('drafts').get(draft.id)
            if (changingPassword || persisted?.markdown === draft.markdown)
                await tx.objectStore('drafts').delete(draft.id)
        }
        await libraryStore.put(next, key)
        if (canCommit && !canCommit()) throw new Error(t('notes.catalogChanged'))
        await tx.done
        return next
    } catch (error) {
        try {
            tx.abort()
        } catch {
            /* The transaction may already have failed. */
        }
        await tx.done.catch(() => {})
        throw error
    }
}

export function replaceLibrary(
    generation: number,
    entries: NotesEntry[],
    bodies: Record<string, string>,
    baseline?: NotesLibrary['baseline'],
    isCurrent = () => true,
) {
    return updateLibrary(
        (current) => {
            if (!isCurrent() || current.generation !== generation) throw new Error(t('notes.catalogChanged'))
            return { ...current, entries, baseline }
        },
        bodies,
        undefined,
        isCurrent,
    )
}

export function writeEntry(
    entry: NotesEntry,
    original: NotesEntry | undefined,
    markdown?: string,
    canCommit?: () => boolean,
    requireClean = false,
) {
    return updateLibrary(
        (current) => {
            const item = current.entries.find((candidate) => candidate.id === entry.id)
            if (!sameEntry(item, original)) throw new Error(t('notes.nodeChanged'))
            const byId = new Map(current.entries.map((candidate) => [candidate.id, candidate]))
            const parent = entry.parentId ? byId.get(entry.parentId) : undefined
            if (entry.parentId && (parent?.kind !== 'folder' || !isActive(parent, byId)))
                throw new Error(t('notes.folderGone'))
            return { ...current, entries: [...current.entries.filter((candidate) => candidate.id !== entry.id), entry] }
        },
        markdown !== undefined && entry.hash ? { [entry.hash]: markdown } : {},
        undefined,
        canCommit,
        false,
        requireClean ? entry.id : undefined,
    )
}

export class DraftConflict extends Error {}

export function saveDraftContent(draft: NotesDraft, hash: string, changingPassword = false, canCommit?: () => boolean) {
    function change(current: NotesLibrary, updatedAt = Date.now()) {
        const byId = new Map(current.entries.map((entry) => [entry.id, entry]))
        const entry = byId.get(draft.documentId)
        if (entry?.kind !== 'document' || !isActive(entry, byId)) throw new DraftConflict(t('notes.draftDocumentGone'))
        if (entry.hash !== draft.baseHash && entry.hash !== hash)
            throw new DraftConflict(t('notes.draftDocumentChanged'))
        return {
            ...current,
            entries: current.entries.map((item) =>
                item.id === entry.id && entry.hash !== hash ? { ...entry, hash, updatedAt } : item,
            ),
        }
    }
    if (storage && !changingPassword)
        return storage.editPart(
            { part: 'library' },
            ({ library }) => ({ library }),
            ({ library }, edit) => {
                const updatedAt = Date.now()
                const next = nextLibrary(library, (current) => change(current, updatedAt))
                if (canCommit && !canCommit()) throw new Error(t('notes.catalogChanged'))
                edit({ type: 'commit', draft, hash, updatedAt })
                return next
            },
        )
    return updateLibrary(change, { [hash]: draft.markdown }, draft, canCommit, changingPassword)
}
