import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

import type { NotesEntry } from '../../app/src/contracts/notes'
import {
    compareNotes,
    mergeCatalog,
    positionNotes,
    readCatalog,
    validateTree,
} from '../../app/src/features/notes/notes-data'

test('empty and full note catalogs obey the same entry limit on edit and reload', { tag: '@logic' }, () => {
    const folder = (): NotesEntry => ({
        id: randomUUID(),
        kind: 'folder',
        title: '目录',
        parentId: null,
        hash: null,
        updatedAt: 0,
        deletedAt: null,
    })
    const entries = Array.from({ length: 240 }, folder)
    for (const items of [[], entries]) {
        validateTree(items)
        expect(readCatalog({ revision: 0, entries: items }).entries).toHaveLength(items.length)
    }
    const overflow = [...entries, folder()]
    expect(() => validateTree(overflow)).toThrow()
    expect(() => readCatalog({ revision: 1, entries: overflow })).toThrow()
    expect(() => readCatalog({ revision: 1, entries: [{ ...folder(), title: '  ' }] })).toThrow()
})

test('notes catalog merges independent changes and protects edits inside deleted folders', { tag: '@logic' }, () => {
    const folder: NotesEntry = {
        id: randomUUID(),
        kind: 'folder',
        parentId: null,
        title: '目录',
        hash: null,
        updatedAt: 1,
        deletedAt: null,
    }
    const document: NotesEntry = {
        ...folder,
        id: randomUUID(),
        kind: 'document',
        parentId: folder.id,
        title: '笔记',
        hash: 'a'.repeat(64),
    }
    const base = [folder, document]
    const cloud = [folder, { ...document, hash: 'b'.repeat(64) }]
    const local = [{ ...folder, title: '新目录' }, document]
    expect(mergeCatalog({ local, cloud, base, differentOwner: false })).toHaveProperty(
        'entries',
        expect.arrayContaining([local[0], cloud[1]]),
    )
    expect(
        mergeCatalog({ local: [{ ...folder, deletedAt: 2 }, document], cloud, base, differentOwner: false }),
    ).toMatchObject({ kind: 'library', reason: 'notes.conflictFolderDeletion' })
    const competing = [folder, { ...document, hash: 'c'.repeat(64) }]
    expect(mergeCatalog({ local: competing, cloud, base, differentOwner: false })).toMatchObject({ kind: 'documents' })
    expect(
        mergeCatalog({
            local: competing,
            cloud,
            base,
            differentOwner: false,
            choice: { documents: { [document.id]: 'cloud' } },
        }),
    ).toHaveProperty('entries', expect.arrayContaining(cloud))
    const otherFolder = { ...folder, id: randomUUID(), title: '另一目录' }
    expect(
        mergeCatalog({
            local: [{ ...folder, parentId: otherFolder.id }, otherFolder],
            cloud: [folder, { ...otherFolder, parentId: folder.id }],
            base: [folder, otherFolder],
            differentOwner: false,
        }),
    ).toMatchObject({ kind: 'library', reason: 'notes.conflictMerge' })
})

test(
    'manual order round trips, merges with body edits, resets and rejects moving between folders',
    { tag: '@logic' },
    () => {
        const first: NotesEntry = {
            id: randomUUID(),
            kind: 'folder',
            parentId: null,
            title: 'A',
            hash: null,
            updatedAt: 1,
            deletedAt: null,
        }
        const child = { ...first, id: randomUUID(), parentId: first.id, title: 'child' }
        const doc: NotesEntry = { ...first, id: randomUUID(), kind: 'document', title: 'Z', hash: 'a'.repeat(64) }
        const base = [first, child, doc]
        const local = positionNotes(base, null, { id: doc.id, anchor: first.id })
        expect(
            local
                .filter((item) => !item.parentId)
                .sort(compareNotes)
                .map((n) => n.title),
        ).toEqual(['Z', 'A'])
        expect(
            positionNotes(local, null)
                .filter((item) => !item.parentId)
                .sort(compareNotes)
                .map((n) => n.title),
        ).toEqual(['A', 'Z'])
        expect(() => positionNotes(base, first.id, { id: doc.id, anchor: child.id })).toThrow()
        expect(() => positionNotes(base, doc.id, { id: first.id, anchor: child.id })).toThrow()
        for (const bad of [{ rank: 240 }, { rank: -1 }, { rank: 0.5 }, { favorite: '1' }])
            expect(() => readCatalog({ revision: 1, entries: [{ ...doc, ...bad }] })).toThrow()
        const cloud = [first, child, { ...doc, favorite: true, hash: 'b'.repeat(64) }]
        const merged = mergeCatalog({ base, local, cloud, differentOwner: false })
        if ('kind' in merged) throw new Error('Unexpected conflict')
        expect(readCatalog({ revision: 2, entries: merged.entries }).entries.find((n) => n.id === doc.id)).toEqual({
            ...cloud[2],
            rank: 0,
        })
    },
)
