import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

import type { NotesEntry } from '../src/contracts/notes'
import { mergeCatalog } from '../src/features/notes/notes-data'

test('notes catalog merges independent changes and protects edits inside deleted folders', () => {
  const folder: NotesEntry = { id: randomUUID(), kind: 'folder', parentId: null, title: '目录', hash: null, updatedAt: 1, deletedAt: null }
  const document: NotesEntry = { ...folder, id: randomUUID(), kind: 'document', parentId: folder.id, title: '笔记', hash: 'a'.repeat(64) }
  const base = [folder, document]
  const cloud = [folder, { ...document, hash: 'b'.repeat(64) }]
  const local = [{ ...folder, title: '新目录' }, document]
  expect(mergeCatalog({ local, cloud, base, differentOwner: false })).toHaveProperty('entries',
    expect.arrayContaining([local[0], cloud[1]]))
  expect(mergeCatalog({ local: [{ ...folder, deletedAt: 2 }, document], cloud, base, differentOwner: false }))
    .toMatchObject({ kind: 'library', reason: 'notes.conflictFolderDeletion' })
  const competing = [folder, { ...document, hash: 'c'.repeat(64) }]
  expect(mergeCatalog({ local: competing, cloud, base, differentOwner: false })).toMatchObject({ kind: 'documents' })
  expect(mergeCatalog({ local: competing, cloud, base, differentOwner: false, choice: { documents: { [document.id]: 'cloud' } } }))
    .toHaveProperty('entries', expect.arrayContaining(cloud))
  const otherFolder = { ...folder, id: randomUUID(), title: '另一目录' }
  expect(mergeCatalog({
    local: [{ ...folder, parentId: otherFolder.id }, otherFolder],
    cloud: [folder, { ...otherFolder, parentId: folder.id }],
    base: [folder, otherFolder],
    differentOwner: false,
  })).toMatchObject({ kind: 'library', reason: 'notes.conflictMerge' })
})
