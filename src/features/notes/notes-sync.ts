import { shallowRef } from 'vue'
import type { Ref } from 'vue'
import type { NotesCatalog, NotesCloudApi, NotesSession } from '../../contracts/notes'
import { bodyHash, hashes, mergeCatalog, readCatalog, sameCatalog, sortedEntries } from './notes-data'
import type { NotesConflictSide, NotesMergeChoice, NotesMergeConflict } from './notes-data'
import type { NotesLibrary } from './notes-storage'
import { readBody, readLibrary, replaceLibrary } from './notes-storage'

interface Conflict extends NotesMergeConflict {
  local: NotesLibrary
  cloud: NotesCatalog
}

export function createNotesSync(session: Readonly<Ref<NotesSession | undefined>>, connect: (generation: number) => NotesCloudApi, publish: (library: NotesLibrary) => void) {
  const status = shallowRef<'local' | 'syncing' | 'synced' | 'offline' | 'conflict'>('local')
  const lastSynced = shallowRef(0)
  const message = shallowRef('')
  const conflict = shallowRef<Conflict>()
  let running = false
  let requested = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function schedule() {
    if (!session.value || conflict.value) return
    clearTimeout(timer)
    timer = setTimeout(() => void sync(), 900)
  }

  function reset() {
    clearTimeout(timer)
    conflict.value = undefined
    message.value = ''
    status.value = 'local'
    lastSynced.value = 0
  }

  async function readRemoteBody(hash: string, current = session.value) {
    if (!current) throw new Error('请重新登录后查看云端正文。')
    const { markdown } = await connect(current.generation).readBody(hash)
    if (typeof markdown !== 'string' || await bodyHash(markdown) !== hash) throw new Error('云端正文校验失败。')
    if (session.value !== current) throw new Error('账号或服务已切换，请重新同步。')
    return markdown
  }

  function showConflict(value: Conflict) {
    conflict.value = value
    status.value = 'conflict'
  }

  async function transfer(items: string[], apply: (hash: string) => Promise<void>) {
    for (let index = 0; index < items.length; index += 4) {
      const results = await Promise.allSettled(items.slice(index, index + 4).map(apply))
      const failed = results.find(result => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    }
  }

  async function sync(resolution?: NotesMergeChoice & { snapshot: Conflict }) {
    const current = session.value
    clearTimeout(timer)
    if (!current) return
    if (running) {
      requested = true
      return
    }
    if (conflict.value && !resolution) return
    running = true
    status.value = 'syncing'
    message.value = ''
    const isCurrent = () => session.value === current
    const remote = connect(current.generation)
    let accepted: { local: NotesLibrary; catalog: NotesCatalog } | undefined
    try {
      for (let attempt = 0; attempt < 3 && isCurrent(); attempt++) {
        const local = await readLibrary()
        if (!isCurrent()) return
        const cloud = readCatalog(await remote.readCatalog())
        if (!isCurrent()) return
        let decision = resolution
        if (decision && (decision.snapshot.local.generation !== local.generation || decision.snapshot.cloud.revision !== cloud.revision)) {
          decision = undefined
          resolution = undefined
          message.value = '比较期间目录已更新，请核对最新版本。'
        }

        // 已提交的本机快照可以识别等待回执时产生的后续编辑。
        const submitted = accepted && accepted.catalog.revision === cloud.revision && sameCatalog(accepted.catalog.entries, cloud.entries)
          && accepted.local.baseline?.owner === local.baseline?.owner
          && accepted.local.baseline?.catalog.revision === local.baseline?.catalog.revision ? accepted.local : undefined
        const sameOwner = !!submitted || local.baseline?.owner === current.owner
        const merged = mergeCatalog({
          local: local.entries, cloud: cloud.entries,
          base: submitted?.entries ?? (sameOwner ? local.baseline?.catalog.entries : undefined),
          differentOwner: !!local.baseline && !sameOwner,
          choice: decision,
        })
        if ('kind' in merged) {
          showConflict({ ...merged, local, cloud })
          return
        }
        const { entries } = merged

        const localHashes = new Set(hashes(local.entries))
        const remoteHashes = new Set(hashes(cloud.entries))
        const needed = hashes(entries)
        const downloaded: Record<string, string> = {}
        await transfer(needed.filter(hash => !localHashes.has(hash)), async hash => {
          if (isCurrent()) downloaded[hash] = await readRemoteBody(hash, current)
        })
        if ((await readLibrary()).generation !== local.generation) continue
        if (!isCurrent()) return
        let confirmed = cloud
        if (!sameCatalog(entries, cloud.entries)) {
          await transfer(needed.filter(hash => !remoteHashes.has(hash)), async hash => {
            const markdown = await readBody(hash)
            if (isCurrent()) await remote.storeBody(hash, markdown)
          })
          if ((await readLibrary()).generation !== local.generation) continue
          if (!isCurrent()) return
          try {
            const result = await remote.saveCatalog(cloud.revision, sortedEntries(entries))
            if (result.status === 'conflict') continue
            if (result.status !== 'saved') throw new Error('云端保存结果不正确。')
            confirmed = readCatalog(result.catalog)
          } catch (error) {
            if (!isCurrent()) return
            const observed = readCatalog(await remote.readCatalog())
            if (observed.revision !== cloud.revision + 1 || !sameCatalog(entries, observed.entries)) throw error
            confirmed = observed
          }
          if (!sameCatalog(entries, confirmed.entries)) throw new Error('云端没有返回已提交的文档目录。')
          accepted = { local, catalog: confirmed }
        }
        if (!isCurrent()) return
        if (sameOwner && local.baseline?.catalog.revision === confirmed.revision && sameCatalog(local.entries, confirmed.entries)) {
          conflict.value = undefined
          status.value = 'synced'
          return
        }
        try {
          const synced = await replaceLibrary(local.generation, confirmed.entries, downloaded, { owner: current.owner, catalog: confirmed }, isCurrent)
          if (!isCurrent()) return
          publish(synced)
        } catch (error) {
          if (!isCurrent()) return
          if ((await readLibrary()).generation !== local.generation) continue
          throw error
        }
        if (!isCurrent()) return
        conflict.value = undefined
        status.value = 'synced'
        lastSynced.value = Date.now()
        return
      }
      if (isCurrent()) throw new Error('目录在同步期间有更新，请稍后重试。')
    } catch (error) {
      if (isCurrent()) {
        status.value = conflict.value ? 'conflict' : 'offline'
        message.value = error instanceof Error ? error.message : '笔记同步失败。'
      }
    } finally {
      running = false
      if (requested) {
        requested = false
        schedule()
      }
    }
  }

  function reconsider() {
    conflict.value = undefined
    return sync()
  }

  function resolve(side: NotesConflictSide | Record<string, NotesConflictSide>) {
    if (!conflict.value) return
    const snapshot = conflict.value
    return sync(typeof side === 'string' ? { snapshot, side } : { snapshot, documents: side })
  }

  return { session, status, lastSynced, message, conflict, sync, resolve, reconsider, schedule, reset, readRemoteBody }
}
