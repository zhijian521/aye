interface NotesEntryBase {
    id: string
    parentId: string | null
    title: string
    rank?: number
    favorite?: boolean
    updatedAt: number
    deletedAt: number | null
}

export type NotesEntry =
    (NotesEntryBase & { kind: 'folder'; hash: null }) | (NotesEntryBase & { kind: 'document'; hash: string })

export type NoteExcerpt = { encrypted: true } | { encrypted: false; text: string }

export interface NotesCatalog {
    revision: number
    entries: NotesEntry[]
}

export interface NoteRecoveryApi {
    create: () => Promise<{ ticket: string; key: string }>
    open: (ticket: string, password: string) => Promise<{ key: string }>
}

export interface NotesCloudApi {
    readCatalog: () => Promise<NotesCatalog & { directoryMetadata?: boolean }>
    readBody: (hash: string) => Promise<{ markdown: string }>
    storeBody: (hash: string, markdown: string) => Promise<unknown>
    saveCatalog: (
        revision: number,
        entries: NotesEntry[],
    ) => Promise<{ status: 'saved' | 'conflict'; catalog: NotesCatalog }>
}

export interface NotesSession {
    owner: string
    generation: number
}
