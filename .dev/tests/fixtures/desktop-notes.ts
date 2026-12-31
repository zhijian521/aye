// Install in the page so the desktop stubs exercise the same partial responses as SQLite.
export function installNoteReads() {
    type Request = { kind: string; part?: string; hashes?: string[]; documentId?: string }
    type Stored = { data: unknown; version: number }
    function read(req: Request, stored?: Stored | null) {
        if (!stored || req.kind !== 'notes' || !req.part) return structuredClone(stored ?? null)
        const { library, bodies, drafts } = stored.data as {
            library: { entries: { id: string; hash: string | null }[] }
            bodies: Record<string, string>
            drafts: { documentId: string }[]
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
            case 'document':
                if (!library.entries.some((entry) => entry.id === req.documentId && entry.hash === keys[0]))
                    throw new Error('changed')
                return only({ body: bodies[keys[0]], drafts: matching() })
            default:
                throw new Error('invalid note request')
        }
    }
    Reflect.set(window, 'readTestObject', read)
}
