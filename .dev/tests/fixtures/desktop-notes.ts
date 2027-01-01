// Install in the page so the desktop stubs exercise the same partial responses as SQLite.
export function installNoteReads() {
    type Request = { kind: string; part?: string; hashes?: string[]; documentId?: string; draftId?: string }
    type Stored = { data: unknown; version: number }
    function read(req: Request, stored?: Stored | null) {
        if (!stored || req.kind !== 'notes' || !req.part) return structuredClone(stored ?? null)
        const { library, bodies, drafts } = stored.data as {
            library: { entries: { id: string; hash: string | null }[] }
            bodies: Record<string, string>
            drafts: { id: string; documentId: string }[]
        }
        const keys = req.hashes ?? []
        const only = (data: unknown) => ({ version: stored.version, data: structuredClone(data) })
        const matching = () => drafts.filter((draft) => !req.documentId || draft.documentId === req.documentId)
        switch (req.part) {
            case 'library':
                return only({ library })
            case 'bodies':
                return only({ bodies: Object.fromEntries(keys.map((key) => [key, bodies[key]])) })
            case 'protection':
                return only({ protected: keys.filter((key) => bodies[key]?.startsWith('aye:encrypted-note:')) })
            case 'drafts':
                return only({ drafts: matching() })
            case 'draftState': {
                const entry = library.entries.find((item) => item.id === req.documentId)
                const encrypted = entry?.hash ? (bodies[entry.hash]?.startsWith('aye:encrypted-note:') ?? false) : false
                const current =
                    drafts.find((draft) => draft.id === req.draftId && draft.documentId === req.documentId) ?? null
                return only({ encrypted, draft: current })
            }
            case 'document':
                if (!library.entries.some((entry) => entry.id === req.documentId && entry.hash === keys[0]))
                    throw new Error('changed')
                return only({ body: bodies[keys[0]], drafts: matching() })
            default:
                throw new Error('invalid note request')
        }
    }
    if (typeof window !== 'undefined') Reflect.set(window, 'readTestObject', read)
    return read
}

export function applyNoteEdit(
    data: unknown,
    edit: { type: string; draft: Record<string, unknown>; hash?: string; updatedAt?: number },
) {
    const next = structuredClone(data) as {
        library: { generation: number; entries: Array<Record<string, unknown>> }
        bodies: Record<string, string>
        drafts: Array<Record<string, unknown>>
    }
    if (edit.type === 'draft') {
        next.drafts = [...next.drafts.filter((draft) => draft.id !== edit.draft.id), structuredClone(edit.draft)]
        return next
    }
    const entry = next.library.entries.find((item) => item.id === edit.draft.documentId)
    if (edit.type !== 'commit' || !entry || typeof edit.hash !== 'string' || typeof edit.updatedAt !== 'number')
        throw new Error('changed')
    const previous = entry.hash
    if (previous !== edit.draft.baseHash && previous !== edit.hash) throw new Error('conflict')
    // SQLite JSON stores the baseline and current entries independently, even if the
    // original sync response reused the same object for both.
    next.library.entries = next.library.entries.map((item) =>
        item === entry && previous !== edit.hash ? { ...item, hash: edit.hash, updatedAt: edit.updatedAt } : item,
    )
    next.library.generation += 1
    next.drafts = next.drafts.filter((draft) => Object.keys(edit.draft).some((key) => draft[key] !== edit.draft[key]))
    if (previous !== edit.hash && !next.library.entries.some((item) => item.hash === previous))
        delete next.bodies[previous as string]
    next.bodies[edit.hash] = edit.draft.markdown as string
    return next
}
