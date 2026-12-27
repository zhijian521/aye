import { t } from '../../localization'
import type { MessageKey } from '../../localization'
import type { NotesCatalog, NotesEntry } from '../../contracts/notes'

export const maxEntries = 240
export const maxBodyBytes = 96 * 1024
export const maxBackupBytes = 140 * 1024 * 1024
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const hashPattern = /^[a-f0-9]{64}$/
const encoder = new TextEncoder()

export interface NotesBackup {
    format: 'aye-notes'
    version: 1
    entries: NotesEntry[]
    bodies: Record<string, string>
}

export function normalizedTitle(title: string) {
    const value = title.trim()
    if (!value || value.length > 80) throw new Error(t('notes.invalidName'))
    return value
}

export async function bodyHash(markdown: string) {
    const bytes = encoder.encode(markdown)
    if (bytes.length > maxBodyBytes) throw new Error(t('notes.markdownTooLarge'))
    if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== markdown)
        throw new Error(t('notes.invalidUnicode'))
    if (!crypto.subtle) throw new Error(t('notes.secureContext'))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function record(input: unknown): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(t('notes.invalidData'))
    return input as Record<string, unknown>
}

function validDate(date: unknown): date is number {
    return typeof date === 'number' && Number.isSafeInteger(date) && date >= 0 && date <= 8640000000000000
}

export function validateTree(entries: NotesEntry[]) {
    if (entries.length > maxEntries) throw new Error(t('notes.tooManyItems'))
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    if (byId.size !== entries.length) throw new Error(t('notes.duplicateId'))
    for (const entry of entries) {
        const visited = new Set([entry.id])
        let parentId = entry.parentId
        while (parentId) {
            const parent = byId.get(parentId)
            if (parent?.kind !== 'folder' || visited.has(parentId) || visited.size > 12) {
                throw new Error(t('notes.invalidHierarchy'))
            }
            visited.add(parentId)
            parentId = parent.parentId
        }
    }
}

// Display order is independent of the canonical ID order used by storage and sync.
export function compareNotes(a: NotesEntry, b: NotesEntry) {
    return (
        (a.rank ?? maxEntries) - (b.rank ?? maxEntries) ||
        (a.kind === b.kind ? a.title.localeCompare(b.title, 'zh-CN') : a.kind === 'folder' ? -1 : 1) ||
        a.id.localeCompare(b.id)
    )
}

export function positionNotes(
    entries: NotesEntry[],
    parentId: string | null,
    placement?: {
        id: string
        anchor: string
        after?: boolean
    },
) {
    const byId = new Map(entries.map((item) => [item.id, item]))
    const available = (id: string) => {
        const item = byId.get(id)
        if (!item || !isActive(item, byId)) throw new Error(t('notes.nodeGone'))
        return item
    }
    if (parentId && available(parentId).kind !== 'folder') throw new Error(t('notes.folderGone'))
    const changes = new Map<string, NotesEntry>()
    const siblings = entries.filter(
        (item) => item.parentId === parentId && item.deletedAt === null && item.id !== placement?.id,
    )
    if (!placement) {
        for (const item of siblings) changes.set(item.id, { ...item, rank: undefined })
    } else {
        const source = available(placement.id)
        siblings.sort(compareNotes)
        const index = siblings.findIndex((item) => item.id === placement.anchor)
        if (source.parentId !== parentId || index < 0) throw new Error(t('notes.movedElsewhere'))
        siblings.splice(index + Number(!!placement.after), 0, source)
        siblings.forEach((item, rank) => changes.set(item.id, { ...item, rank }))
    }
    const result = entries.map((item) => changes.get(item.id) ?? item)
    validateTree(result)
    return result
}

export function sortedEntries(entries: readonly NotesEntry[]) {
    return [...entries].sort((a, b) => a.id.localeCompare(b.id))
}

function readEntries(input: unknown): NotesEntry[] {
    if (!Array.isArray(input) || input.length > maxEntries) throw new Error(t('notes.invalidCatalog'))
    const entries = input.map((value: unknown): NotesEntry => {
        const { id, parentId, kind, title, updatedAt, deletedAt, hash, rank, favorite } = record(value)
        if (
            typeof id !== 'string' ||
            !idPattern.test(id) ||
            (parentId !== null && (typeof parentId !== 'string' || !idPattern.test(parentId))) ||
            typeof title !== 'string' ||
            !validDate(updatedAt) ||
            (deletedAt !== null && !validDate(deletedAt))
        ) {
            throw new Error(t('notes.invalidNode'))
        }
        if (
            (rank !== undefined &&
                (typeof rank !== 'number' || !Number.isInteger(rank) || rank < 0 || rank >= maxEntries)) ||
            (favorite !== undefined && typeof favorite !== 'boolean')
        )
            throw new Error(t('notes.invalidNode'))
        const common = {
            id,
            parentId,
            title: normalizedTitle(title),
            updatedAt,
            deletedAt,
            ...(rank !== undefined && { rank }),
            ...(favorite && { favorite }),
        }
        if (kind === 'folder' && hash === null) return { ...common, kind, hash }
        if (kind === 'document' && typeof hash === 'string' && hashPattern.test(hash)) return { ...common, kind, hash }
        throw new Error(t('notes.invalidNodeType'))
    })
    validateTree(entries)
    return sortedEntries(entries)
}

export function readCatalog(input: unknown): NotesCatalog {
    const { revision, entries } = record(input)
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision > 0xffffffff) {
        throw new Error(t('notes.invalidCloudVersion'))
    }
    return { revision, entries: readEntries(entries) }
}

export function hashes(entries: readonly NotesEntry[]) {
    return [...new Set(entries.flatMap((entry) => (entry.hash ? [entry.hash] : [])))]
}

export async function readBackup(input: unknown): Promise<NotesBackup> {
    const { format, version, entries, bodies } = record(input)
    if (format !== 'aye-notes' || version !== 1) throw new Error(t('notes.invalidBackup'))
    const restored = readEntries(entries)
    const data = record(bodies)
    const verified: Record<string, string> = {}
    for (const hash of hashes(restored)) {
        const markdown = data[hash]
        if (typeof markdown !== 'string' || (await bodyHash(markdown)) !== hash)
            throw new Error(t('notes.invalidBackupBody'))
        verified[hash] = markdown
    }
    return { format, version, entries: restored, bodies: verified }
}

export function isActive(entry: NotesEntry, byId: ReadonlyMap<string, NotesEntry>) {
    let current: NotesEntry | undefined = entry
    while (current) {
        if (current.deletedAt !== null) return false
        current = current.parentId ? byId.get(current.parentId) : undefined
    }
    return true
}

export function descendants(entries: NotesEntry[], id: string) {
    const children = new Map<string, NotesEntry[]>()
    for (const item of entries) {
        if (!item.parentId) continue
        const siblings = children.get(item.parentId) ?? []
        siblings.push(item)
        children.set(item.parentId, siblings)
    }
    const found: NotesEntry[] = []
    function visit(parent: string) {
        for (const child of children.get(parent) ?? []) {
            found.push(child)
            visit(child.id)
        }
    }
    visit(id)
    return found
}

export function sameEntry(left: NotesEntry | undefined, right: NotesEntry | undefined) {
    if (!left || !right) return left === right
    return (
        left.id === right.id &&
        left.kind === right.kind &&
        left.title === right.title &&
        left.parentId === right.parentId &&
        (left.deletedAt === null) === (right.deletedAt === null) &&
        left.hash === right.hash &&
        left.rank === right.rank &&
        !!left.favorite === !!right.favorite
    )
}

export function sameCatalog(left: NotesEntry[], right: NotesEntry[]) {
    const byId = new Map(right.map((item) => [item.id, item]))
    return left.length === right.length && left.every((item) => sameEntry(item, byId.get(item.id)))
}

function hasFolderDeletionConflict(base: NotesEntry[], local: NotesEntry[], cloud: NotesEntry[]) {
    const baseline = new Map(base.map((item) => [item.id, item]))

    function conflicts(deleting: NotesEntry[], editing: NotesEntry[]) {
        const deletedSide = new Map(deleting.map((item) => [item.id, item]))
        const editedSide = new Map(editing.map((item) => [item.id, item]))
        const removed = new Set(
            base
                .filter(
                    (item) =>
                        item.kind === 'folder' &&
                        item.deletedAt === null &&
                        deletedSide.get(item.id)?.deletedAt !== null,
                )
                .map((item) => item.id),
        )
        if (!removed.size) return false
        return editing.some((item) => {
            if (
                sameEntry(item, baseline.get(item.id)) ||
                sameEntry(item, deletedSide.get(item.id)) ||
                !isActive(item, editedSide)
            )
                return false
            for (let parentId = item.parentId; parentId; parentId = editedSide.get(parentId)?.parentId ?? null) {
                if (removed.has(parentId)) return true
            }
            return false
        })
    }

    return conflicts(local, cloud) || conflicts(cloud, local)
}

function mergeEntries(base: NotesEntry[], local: NotesEntry[], cloud: NotesEntry[]) {
    const baseMap = new Map(base.map((item) => [item.id, item]))
    const localMap = new Map(local.map((item) => [item.id, item]))
    const cloudMap = new Map(cloud.map((item) => [item.id, item]))
    return [...new Set([...baseMap.keys(), ...localMap.keys(), ...cloudMap.keys()])].sort().map((id) => {
        const previous = baseMap.get(id)
        const mine = localMap.get(id)
        const theirs = cloudMap.get(id)
        // Merge a pure presentation change with a concurrent body edit. Never transplant
        // a position into a different parent, or mask concurrent deletion conflicts.
        if (
            previous &&
            mine &&
            theirs &&
            previous.parentId === mine.parentId &&
            mine.parentId === theirs.parentId &&
            [previous, mine, theirs].every((item) => item.deletedAt === null)
        ) {
            const localContent = { ...mine, rank: previous.rank, favorite: previous.favorite }
            const cloudContent = { ...theirs, rank: previous.rank, favorite: previous.favorite }
            const localUnchanged = sameEntry(localContent, previous)
            const cloudUnchanged = sameEntry(cloudContent, previous)
            if (
                (localUnchanged || cloudUnchanged || sameEntry(localContent, cloudContent)) &&
                (mine.rank === theirs.rank || mine.rank === previous.rank || theirs.rank === previous.rank)
            ) {
                const merged = { ...(localUnchanged ? theirs : mine) }
                const rank = mine.rank === previous.rank ? theirs.rank : mine.rank
                if (rank === undefined) delete merged.rank
                else merged.rank = rank
                if (!!mine.favorite === !!previous.favorite ? theirs.favorite : mine.favorite) merged.favorite = true
                else delete merged.favorite
                return { id, mine, theirs, conflict: false, merged }
            }
        }
        const conflict = !sameEntry(mine, theirs) && !sameEntry(mine, previous) && !sameEntry(theirs, previous)
        return { id, mine, theirs, conflict, merged: sameEntry(mine, previous) ? theirs : mine }
    })
}

export type NotesConflictSide = 'local' | 'cloud'

export type NotesMergeConflict = {
    kind: 'library' | 'documents'
    reason: MessageKey
    rows: ReturnType<typeof mergeEntries>
}

export interface NotesMergeChoice {
    side?: NotesConflictSide
    documents?: Record<string, NotesConflictSide>
}

export function mergeCatalog({
    local,
    cloud,
    base,
    differentOwner,
    choice,
}: {
    local: NotesEntry[]
    cloud: NotesEntry[]
    base?: NotesEntry[]
    differentOwner: boolean
    choice?: NotesMergeChoice
}): { entries: NotesEntry[] } | NotesMergeConflict {
    if (choice?.side) return { entries: choice.side === 'local' ? local : cloud }
    if (sameCatalog(local, cloud)) return { entries: cloud }
    if (!base) {
        if (!local.length || (!differentOwner && !cloud.length)) return { entries: local.length ? local : cloud }
        return {
            kind: 'library',
            reason: differentOwner ? 'notes.conflictOwner' : 'notes.conflictCatalog',
            rows: mergeEntries([], local, cloud),
        }
    }

    const rows = mergeEntries(base, local, cloud)
    if (hasFolderDeletionConflict(base, local, cloud)) {
        return { kind: 'library', reason: 'notes.conflictFolderDeletion', rows }
    }
    if (rows.some((row) => row.conflict && !choice?.documents?.[row.id])) {
        return { kind: 'documents', reason: 'notes.conflictEntries', rows }
    }
    const entries = rows.flatMap((row) => {
        const side = row.conflict ? choice?.documents?.[row.id] : undefined
        const selected = side === 'local' ? row.mine : side === 'cloud' ? row.theirs : row.merged
        return selected ? [selected] : []
    })
    try {
        validateTree(entries)
        return { entries }
    } catch {
        return { kind: 'library', reason: 'notes.conflictMerge', rows }
    }
}
