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
  if (!value || value.length > 80) throw new Error('请输入 1–80 个字符的名称。')
  return value
}

export async function bodyHash(markdown: string) {
  const bytes = encoder.encode(markdown)
  if (bytes.length > maxBodyBytes) throw new Error('单篇 Markdown 超过 96 KiB。')
  if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== markdown)
    throw new Error('正文含无效的 Unicode 字符。')
  if (!crypto.subtle) throw new Error('请在本机或 HTTPS 页面编辑文档。')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('笔记数据格式不正确。')
  return input as Record<string, unknown>
}

function validDate(date: unknown): date is number {
  return typeof date === 'number' && Number.isSafeInteger(date) && date >= 0 && date <= 8640000000000000
}

export function validateTree(entries: NotesEntry[]) {
  if (entries.length > maxEntries) throw new Error('目录最多容纳 240 个文件夹和文档，含回收站。')
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  if (byId.size !== entries.length) throw new Error('目录含重复 ID。')
  for (const entry of entries) {
    const visited = new Set([entry.id])
    let parentId = entry.parentId
    while (parentId) {
      const parent = byId.get(parentId)
      if (parent?.kind !== 'folder' || visited.has(parentId) || visited.size > 12) {
        throw new Error('文件夹关系无效或嵌套过深。')
      }
      visited.add(parentId)
      parentId = parent.parentId
    }
  }
}

export function sortedEntries(entries: readonly NotesEntry[]) {
  return [...entries].sort((a, b) => a.id.localeCompare(b.id))
}

function readEntries(input: unknown): NotesEntry[] {
  if (!Array.isArray(input) || input.length > maxEntries) throw new Error('笔记目录格式或容量不正确。')
  const entries = input.map((value: unknown): NotesEntry => {
    const { id, parentId, kind, title, updatedAt, deletedAt, hash } = record(value)
    if (typeof id !== 'string' || !idPattern.test(id) || (parentId !== null && (typeof parentId !== 'string' || !idPattern.test(parentId)))
      || typeof title !== 'string' || !validDate(updatedAt) || (deletedAt !== null && !validDate(deletedAt))) {
      throw new Error('笔记节点格式不正确。')
    }
    const common = { id, parentId, title: normalizedTitle(title), updatedAt, deletedAt }
    if (kind === 'folder' && hash === null) return { ...common, kind, hash }
    if (kind === 'document' && typeof hash === 'string' && hashPattern.test(hash)) return { ...common, kind, hash }
    throw new Error('笔记节点类型或正文校验值不正确。')
  })
  validateTree(entries)
  return sortedEntries(entries)
}

export function readCatalog(input: unknown): NotesCatalog {
  const { revision, entries } = record(input)
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision > 0xffffffff) {
    throw new Error('云端目录版本无效。')
  }
  return { revision, entries: readEntries(entries) }
}

export function hashes(entries: readonly NotesEntry[]) {
  return [...new Set(entries.flatMap(entry => entry.hash ? [entry.hash] : []))]
}

export async function readBackup(input: unknown): Promise<NotesBackup> {
  const { format, version, entries, bodies } = record(input)
  if (format !== 'aye-notes' || version !== 1) throw new Error('无法识别该笔记备份。')
  const restored = readEntries(entries)
  const data = record(bodies)
  const verified: Record<string, string> = {}
  for (const hash of hashes(restored)) {
    const markdown = data[hash]
    if (typeof markdown !== 'string' || await bodyHash(markdown) !== hash) throw new Error('备份正文缺失或已损坏。')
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
  return left.id === right.id && left.kind === right.kind && left.title === right.title && left.parentId === right.parentId
    && (left.deletedAt === null) === (right.deletedAt === null) && left.hash === right.hash
}

export function sameCatalog(left: NotesEntry[], right: NotesEntry[]) {
  const byId = new Map(right.map(item => [item.id, item]))
  return left.length === right.length && left.every(item => sameEntry(item, byId.get(item.id)))
}

function hasFolderDeletionConflict(base: NotesEntry[], local: NotesEntry[], cloud: NotesEntry[]) {
  const baseline = new Map(base.map(item => [item.id, item]))

  function conflicts(deleting: NotesEntry[], editing: NotesEntry[]) {
    const deletedSide = new Map(deleting.map(item => [item.id, item]))
    const editedSide = new Map(editing.map(item => [item.id, item]))
    const removed = new Set(base.filter(item => item.kind === 'folder' && item.deletedAt === null
      && deletedSide.get(item.id)?.deletedAt !== null).map(item => item.id))
    if (!removed.size) return false
    return editing.some(item => {
      if (sameEntry(item, baseline.get(item.id)) || sameEntry(item, deletedSide.get(item.id)) || !isActive(item, editedSide)) return false
      for (let parentId = item.parentId; parentId; parentId = editedSide.get(parentId)?.parentId ?? null) {
        if (removed.has(parentId)) return true
      }
      return false
    })
  }

  return conflicts(local, cloud) || conflicts(cloud, local)
}

function mergeEntries(base: NotesEntry[], local: NotesEntry[], cloud: NotesEntry[]) {
  const baseMap = new Map(base.map(item => [item.id, item]))
  const localMap = new Map(local.map(item => [item.id, item]))
  const cloudMap = new Map(cloud.map(item => [item.id, item]))
  return [...new Set([...baseMap.keys(), ...localMap.keys(), ...cloudMap.keys()])].sort().map(id => {
    const previous = baseMap.get(id)
    const mine = localMap.get(id)
    const theirs = cloudMap.get(id)
    const conflict = !sameEntry(mine, theirs) && !sameEntry(mine, previous) && !sameEntry(theirs, previous)
    return { id, mine, theirs, conflict, merged: sameEntry(mine, previous) ? theirs : mine }
  })
}

export type NotesConflictSide = 'local' | 'cloud'

export type NotesMergeConflict = {
  kind: 'library' | 'documents'
  reason: string
  rows: ReturnType<typeof mergeEntries>
}

export interface NotesMergeChoice {
  side?: NotesConflictSide
  documents?: Record<string, NotesConflictSide>
}

export function mergeCatalog({
  local, cloud, base, differentOwner, choice,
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
      reason: differentOwner ? '本机笔记曾与另一账号或服务同步。' : '本机和云端已有不同的笔记目录。',
      rows: mergeEntries([], local, cloud),
    }
  }

  const rows = mergeEntries(base, local, cloud)
  if (hasFolderDeletionConflict(base, local, cloud)) {
    return { kind: 'library', reason: '一端删除了文件夹，另一端修改了其中的内容。请选择要保留的目录。', rows }
  }
  if (rows.some(row => row.conflict && !choice?.documents?.[row.id])) {
    return { kind: 'documents', reason: '这些文档或文件夹在两端均已修改。', rows }
  }
  const entries = rows.flatMap(row => {
    const side = row.conflict ? choice?.documents?.[row.id] : undefined
    const selected = side === 'local' ? row.mine : side === 'cloud' ? row.theirs : row.merged
    return selected ? [selected] : []
  })
  try {
    validateTree(entries)
    return { entries }
  } catch {
    return { kind: 'library', reason: '两端的目录移动、删除或容量无法合并，请选择一份完整目录。', rows }
  }
}
