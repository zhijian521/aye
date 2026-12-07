interface NotesEntryBase {
  id: string
  parentId: string | null
  title: string
  updatedAt: number
  deletedAt: number | null
}

export type NotesEntry =
  | (NotesEntryBase & { kind: 'folder'; hash: null })
  | (NotesEntryBase & { kind: 'document'; hash: string })

export interface NotesCatalog {
  revision: number
  entries: NotesEntry[]
}

export interface NotesCloudApi {
  readCatalog: () => Promise<NotesCatalog>
  readBody: (hash: string) => Promise<{ markdown: string }>
  storeBody: (hash: string, markdown: string) => Promise<unknown>
  saveCatalog: (revision: number, entries: NotesEntry[]) => Promise<{ status: 'saved' | 'conflict'; catalog: NotesCatalog }>
}

export interface NotesSession { owner: string; generation: number }
