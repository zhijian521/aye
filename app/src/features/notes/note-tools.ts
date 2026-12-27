import { workbenchPage } from '../../shared/workbench-page'
import type { NotesEntry } from '../../contracts/notes'
import type { WorkItem } from '../../contracts/workbench-tools'
import type { Workspace } from '../../shared/workspace'
import { bodyHash, compareNotes, isActive, sameEntry } from './notes-data'
import { isEncrypted } from './note-encryption'
import { writeEntry, type NotesData, type NotesDraft, type NotesLibrary } from './notes-storage'

interface NoteToolHost {
    storage?: Workspace
    volatileDrafts: ReadonlyMap<string, NotesDraft>
    queueEditorWrite: <T>(write: () => Promise<T>) => Promise<T>
    committed: (library: NotesLibrary) => void
    refresh: () => Promise<void>
}

// Each conversation turn owns its references. Never cache the body or use editor decryption.
export function createNoteTools(notes: NoteToolHost, valid: () => boolean) {
    const workspace = notes.storage
    const space = workspace?.current.value
    const references = new Map<string, NotesEntry>()
    const current = () => !!space && space === workspace?.current.value && valid()
    const clean = (id: string) => !Array.from(notes.volatileDrafts.values()).some((d) => d.documentId === id)

    async function snapshot() {
        if (!current() || !workspace) throw new Error()
        const stored = await workspace.run<{ data: NotesData } | null>('readObject', { kind: 'notes' }, space)
        if (!current()) throw new Error()
        const entries = stored?.data.library.entries ?? []
        const byId = new Map(entries.map((entry) => [entry.id, entry]))
        const drafts = new Set(stored?.data.drafts.map((d) => d.documentId))
        function ordinary(entry: NotesEntry) {
            if (entry.kind !== 'document' || !isActive(entry, byId) || drafts.has(entry.id) || !clean(entry.id))
                return false
            const body = stored?.data.bodies[entry.hash]
            return typeof body === 'string' && !isEncrypted(body)
        }
        return { entries, byId, ordinary, bodies: stored?.data.bodies }
    }

    // A listing never issues a reference that could authorize reading or appending.
    const page = workbenchPage(40)
    async function list(offset: unknown) {
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return { error: 'invalidOffset' }
        const { entries, byId, ordinary } = await snapshot()
        if (!current()) return { error: 'revoked' }
        const items = entries
            .filter(ordinary)
            .sort(compareNotes)
            .map((entry) => {
                const folder: string[] = []
                let parent = entry.parentId
                while (parent) {
                    const node = byId.get(parent)
                    if (node?.kind !== 'folder') throw new Error()
                    folder.unshift(node.title)
                    parent = node.parentId
                }
                return { title: entry.title, folder }
            })
        return page(offset, items)
    }

    async function search(query: unknown) {
        if (typeof query !== 'string' || !query.trim() || query.length > 80) return { error: 'invalidQuery' }
        const { entries, ordinary } = await snapshot()
        if (!current()) return { error: 'revoked' }
        const fragment = query.trim().toLowerCase()
        const matches = entries
            .filter((e) => e.title.toLowerCase().includes(fragment) && ordinary(e))
            .sort((a, b) => b.updatedAt - a.updatedAt)
        const items = matches.slice(0, 10).map((entry) => {
            const reference = crypto.randomUUID()
            references.set(reference, entry)
            return { reference, title: entry.title }
        })
        return { data: { items, truncated: matches.length > items.length } }
    }

    function resolve(reference: unknown) {
        const entry = typeof reference === 'string' ? references.get(reference) : undefined
        if (!entry || !current()) throw new Error()
        return entry
    }

    async function body(entry: NotesEntry) {
        const { byId, ordinary, bodies } = await snapshot()
        const latest = byId.get(entry.id)
        if (
            !current() ||
            !latest ||
            latest.kind !== 'document' ||
            !sameEntry(latest, entry) ||
            !ordinary(latest) ||
            !bodies
        )
            throw new Error()
        return bodies[latest.hash]
    }

    async function read(entry: NotesEntry, offset: number) {
        const text = Array.from(await body(entry))
        if (!current() || offset > text.length) return { error: 'invalidOrUnavailable' }
        const end = offset + 8000
        return {
            data: {
                title: entry.title,
                markdown: text.slice(offset, end).join(''),
                nextOffset: end < text.length ? end : null,
            },
        }
    }

    function append(reference: unknown, markdown: unknown, canCommit: () => boolean) {
        const entry = resolve(reference)
        if (typeof markdown !== 'string' || !markdown.trim() || markdown.length > 16000) throw new Error()
        const item: WorkItem = {
            kind: 'append',
            id: entry.id,
            operation: crypto.randomUUID(),
            title: entry.title,
            markdown,
            included: true,
            date: '',
            projectId: '',
            status: 'preview',
        }
        const allowed = () => current() && clean(entry.id) && canCommit()
        async function save(row: WorkItem) {
            await notes.queueEditorWrite(async () => {
                let expected: string | undefined
                try {
                    const original = await body(entry)
                    const next = original + (original ? '\n\n' : '') + markdown
                    if (isEncrypted(next)) throw new Error()
                    const hash = await bodyHash(next)
                    if (!allowed()) throw new Error()
                    const changed = { ...entry, kind: 'document' as const, updatedAt: Date.now(), hash }
                    expected = hash
                    const library = await writeEntry(changed, entry, next, allowed, true)
                    if (!current()) throw new Error()
                    notes.committed(library)
                    row.status = 'saved'
                } catch {
                    if (!expected) {
                        row.status = 'conflict'
                        return
                    }
                    row.status = 'uncertain'
                    if (!current()) return
                    const latest = await snapshot()
                    if (!current()) return
                    const found = latest.byId.get(entry.id)
                    if (found?.hash === expected) {
                        await notes.refresh()
                        if (current()) row.status = 'saved'
                    } else if (!found || !latest.ordinary(found) || !sameEntry(found, entry)) row.status = 'conflict'
                }
            })
        }
        return { items: [item], projects: [], save }
    }
    return { list, search, resolve, read, append }
}
