import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import type { NotesCatalog, NotesEntry } from '../../contracts/notes'
import type { NotesBackup } from './notes-data'
import { hashes, isActive, sameEntry, sortedEntries, validateTree } from './notes-data'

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
  return database ??= openDB<Schema>('aye.notes', 1, {
    upgrade(db) {
      db.createObjectStore('library')
      db.createObjectStore('bodies')
      db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('document', 'documentId')
    },
    blocking(_oldVersion, _newVersion, event) {
      (event.target as IDBDatabase | null)?.close()
      database = undefined
    },
    terminated() { database = undefined },
  }).catch(cause => { database = undefined; throw cause })
}

export async function readLibrary() {
  return (await (await openNotes()).get('library', key)) ?? emptyLibrary
}

export async function readBody(hash: string) {
  const markdown = await (await openNotes()).get('bodies', hash)
  if (markdown === undefined) throw new Error('找不到该文档的本机正文。')
  return markdown
}

export async function readBackupSnapshot(): Promise<NotesBackup> {
  const tx = (await openNotes()).transaction(['library', 'bodies'], 'readonly')
  const { entries } = (await tx.objectStore('library').get(key)) ?? emptyLibrary
  const store = tx.objectStore('bodies')
  const values = await Promise.all(hashes(entries).map(async hash => [hash, await store.get(hash)] as const))
  await tx.done
  const bodies: Record<string, string> = {}
  for (const [hash, markdown] of values) {
    if (markdown === undefined) throw new Error('找不到该文档的本机正文。')
    bodies[hash] = markdown
  }
  return { format: 'aye-notes', version: 1, entries, bodies }
}

export async function writeDraft(draft: NotesDraft) {
  await (await openNotes()).put('drafts', draft)
}

export async function forkRecoveredDraft(source: NotesDraft, fork: NotesDraft) {
  const tx = (await openNotes()).transaction('drafts', 'readwrite')
  const current = await tx.store.get(source.id)
  await tx.store.add(fork)
  // An older recovery prompt may still be open in another window.
  if (current?.updatedAt === source.updatedAt && current.markdown === source.markdown && current.baseHash === source.baseHash) {
    await tx.store.delete(source.id)
  }
  await tx.done
}

export async function readDrafts(documentId?: string) {
  const db = await openNotes()
  const items = documentId ? await db.getAllFromIndex('drafts', 'document', documentId) : await db.getAll('drafts')
  return items.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function discardDraft(id: string) {
  await (await openNotes()).delete('drafts', id)
}

type Stores = ['library', 'bodies', 'drafts']
const stores: Stores = ['library', 'bodies', 'drafts']

async function updateLibrary(change: (current: NotesLibrary) => NotesLibrary, bodies: Record<string, string> = {},
  draft?: NotesDraft, canCommit?: () => boolean) {
  const db = await openNotes()
  const tx = db.transaction(stores, 'readwrite')
  try {
    const libraryStore = tx.objectStore('library')
    const bodyStore = tx.objectStore('bodies')
    const current = (await libraryStore.get(key)) ?? emptyLibrary
    const changed = change(current)
    validateTree(changed.entries)
    const entries = sortedEntries(changed.entries)
    const next = { ...changed, entries, generation: current.generation + 1 }
    const wanted = new Set(hashes(entries))
    for (const hash of wanted) {
      if (Object.hasOwn(bodies, hash)) await bodyStore.put(bodies[hash], hash)
      else if (await bodyStore.getKey(hash) === undefined) throw new Error('文档正文缺失，目录尚未保存。')
    }
    for (const hash of hashes(current.entries)) {
      if (!wanted.has(hash)) await bodyStore.delete(hash)
    }
    if (draft) {
      const persisted = await tx.objectStore('drafts').get(draft.id)
      if (persisted?.markdown === draft.markdown) await tx.objectStore('drafts').delete(draft.id)
    }
    await libraryStore.put(next, key)
    if (canCommit && !canCommit()) throw new Error('本机目录或账号已更新，请重试。')
    await tx.done
    return next
  } catch (error) {
    try { tx.abort() } catch { /* The transaction may already have failed. */ }
    await tx.done.catch(() => {})
    throw error
  }
}

export function replaceLibrary(generation: number, entries: NotesEntry[], bodies: Record<string, string>, baseline?: NotesLibrary['baseline'],
  isCurrent = () => true) {
  return updateLibrary(current => {
    if (!isCurrent() || current.generation !== generation) throw new Error('本机目录或账号已更新，请重试。')
    return { ...current, entries, baseline }
  }, bodies, undefined, isCurrent)
}

export function writeEntry(entry: NotesEntry, original: NotesEntry | undefined, markdown?: string) {
  return updateLibrary(current => {
    const item = current.entries.find(candidate => candidate.id === entry.id)
    if (!sameEntry(item, original)) throw new Error('该节点已在另一窗口修改，请重新打开后重试。')
    const byId = new Map(current.entries.map(candidate => [candidate.id, candidate]))
    const parent = entry.parentId ? byId.get(entry.parentId) : undefined
    if (entry.parentId && (parent?.kind !== 'folder' || !isActive(parent, byId)))
      throw new Error('目标文件夹已移除或在回收站中。')
    return { ...current, entries: [...current.entries.filter(candidate => candidate.id !== entry.id), entry] }
  }, markdown !== undefined && entry.hash ? { [entry.hash]: markdown } : {})
}

export class DraftConflict extends Error {}

export function saveDraftContent(draft: NotesDraft, hash: string) {
  return updateLibrary(current => {
    const byId = new Map(current.entries.map(entry => [entry.id, entry]))
    const entry = byId.get(draft.documentId)
    if (entry?.kind !== 'document' || !isActive(entry, byId))
      throw new DraftConflict('文档已移入回收站或删除，草稿可以另存。')
    if (entry.hash !== draft.baseHash && entry.hash !== hash)
      throw new DraftConflict('另一窗口或云端已更新正文，草稿可以另存。')
    return { ...current, entries: current.entries.map(item =>
      item.id === entry.id && entry.hash !== hash ? { ...entry, hash, updatedAt: Date.now() } : item) }
  }, { [hash]: draft.markdown }, draft)
}
