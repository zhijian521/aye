import { AccountHttpError, AccountNetworkError } from '../../contracts/account-service'
import { t } from '../../localization'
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

export function createNotesSync(
    session: Readonly<Ref<NotesSession | undefined>>,
    connect: (generation: number) => NotesCloudApi,
    publish: (library: NotesLibrary) => void,
) {
    const status = shallowRef<'local' | 'syncing' | 'synced' | 'offline' | 'conflict'>('local')
    const localLayout = shallowRef(false)
    const applyingChanges = shallowRef(false)
    const lastSynced = shallowRef(0)
    const lastChecked = shallowRef(0)
    const message = shallowRef('')
    const conflict = shallowRef<Conflict>()
    let epoch = 0
    let retries = 0
    let running: Promise<void> | undefined
    let requested = false
    let timer: ReturnType<typeof setTimeout> | undefined

    function schedule(delay = 900) {
        if (!session.value || conflict.value) return
        clearTimeout(timer)
        timer = setTimeout(() => void sync(), delay)
    }

    function reset() {
        localLayout.value = false
        epoch++
        running = undefined
        requested = false
        retries = 0
        lastChecked.value = 0
        clearTimeout(timer)
        conflict.value = undefined
        message.value = ''
        status.value = 'local'
        applyingChanges.value = false
        lastSynced.value = 0
    }

    async function readRemoteBody(hash: string, current = session.value) {
        if (!current) throw new Error(t('notes.syncSignIn'))
        const { markdown } = await connect(current.generation).readBody(hash)
        if (typeof markdown !== 'string' || (await bodyHash(markdown)) !== hash)
            throw new Error(t('notes.cloudIntegrity'))
        if (session.value !== current) throw new Error(t('notes.syncAccountChanged'))
        return markdown
    }

    function showConflict(value: Conflict) {
        conflict.value = value
        status.value = 'conflict'
    }

    async function transfer(items: string[], apply: (hash: string) => Promise<void>) {
        for (let index = 0; index < items.length; index += 4) {
            const results = await Promise.allSettled(items.slice(index, index + 4).map(apply))
            const failed = results.find((result) => result.status === 'rejected')
            if (failed?.status === 'rejected') throw failed.reason
        }
    }

    async function sync(resolution?: NotesMergeChoice & { snapshot: Conflict }) {
        const current = session.value
        clearTimeout(timer)
        if (!current) return
        if (running) {
            requested = true
            return running
        }
        if (conflict.value && !resolution) return
        running = run(current, resolution)
        return running
    }

    async function run(current: NotesSession, resolution?: NotesMergeChoice & { snapshot: Conflict }) {
        status.value = 'syncing'
        message.value = ''
        const version = epoch
        const isCurrent = () => epoch === version && session.value === current
        let accepted: { local: NotesLibrary; catalog: NotesCatalog } | undefined
        try {
            const remote = connect(current.generation)
            for (let attempt = 0; attempt < 3 && isCurrent(); attempt++) {
                const local = await readLibrary()
                if (!isCurrent()) return
                const response = await remote.readCatalog()
                const cloud = readCatalog(response)
                if (!isCurrent()) return
                let decision = resolution
                if (
                    decision &&
                    (decision.snapshot.local.generation !== local.generation ||
                        decision.snapshot.cloud.revision !== cloud.revision)
                ) {
                    decision = undefined
                    resolution = undefined
                    message.value = t('notes.comparisonStale')
                }

                // 已提交的本机快照可以识别等待回执时产生的后续编辑。
                const submitted =
                    accepted &&
                    accepted.catalog.revision === cloud.revision &&
                    sameCatalog(accepted.catalog.entries, cloud.entries) &&
                    accepted.local.baseline?.owner === local.baseline?.owner &&
                    accepted.local.baseline?.catalog.revision === local.baseline?.catalog.revision
                        ? accepted.local
                        : undefined
                const sameOwner = !!submitted || local.baseline?.owner === current.owner
                const merged = mergeCatalog({
                    local: local.entries,
                    cloud: cloud.entries,
                    base: submitted?.entries ?? (sameOwner ? local.baseline?.catalog.entries : undefined),
                    differentOwner: !!local.baseline && !sameOwner,
                    choice: decision,
                })
                if ('kind' in merged) {
                    showConflict({ ...merged, local, cloud })
                    return
                }
                const { entries } = merged
                // During a rolling upgrade strict servers reject unknown fields. Keep the local
                // layout pending against the real baseline without blocking content uploads.
                const supportsLayout =
                    response.directoryMetadata === true || cloud.entries.some((n) => n.rank !== undefined || n.favorite)
                const outbound = supportsLayout ? entries : entries.map(({ rank, favorite, ...entry }) => entry)
                localLayout.value = !supportsLayout && !sameCatalog(entries, outbound)
                const uploadCatalog = !sameCatalog(outbound, cloud.entries)
                if (uploadCatalog || !sameCatalog(entries, local.entries)) applyingChanges.value = true

                const localHashes = new Set(hashes(local.entries))
                const remoteHashes = new Set(hashes(cloud.entries))
                const needed = hashes(entries)
                const downloaded: Record<string, string> = {}
                await transfer(
                    needed.filter((hash) => !localHashes.has(hash)),
                    async (hash) => {
                        if (isCurrent()) downloaded[hash] = await readRemoteBody(hash, current)
                    },
                )
                if ((await readLibrary()).generation !== local.generation) continue
                if (!isCurrent()) return
                let confirmed = cloud
                if (uploadCatalog) {
                    await transfer(
                        needed.filter((hash) => !remoteHashes.has(hash)),
                        async (hash) => {
                            const markdown = await readBody(hash)
                            if (isCurrent()) await remote.storeBody(hash, markdown)
                        },
                    )
                    if ((await readLibrary()).generation !== local.generation) continue
                    if (!isCurrent()) return
                    try {
                        const result = await remote.saveCatalog(cloud.revision, sortedEntries(outbound))
                        if (result.status === 'conflict') continue
                        if (result.status !== 'saved') throw new Error(t('notes.cloudSaveMismatch'))
                        confirmed = readCatalog(result.catalog)
                    } catch (error) {
                        if (!isCurrent()) return
                        const observed = readCatalog(await remote.readCatalog())
                        if (observed.revision !== cloud.revision + 1 || !sameCatalog(outbound, observed.entries))
                            throw error
                        confirmed = observed
                    }
                    if (!sameCatalog(outbound, confirmed.entries)) throw new Error(t('notes.cloudCatalogMismatch'))
                    accepted = { local, catalog: confirmed }
                }
                if (!isCurrent()) return
                if (
                    sameOwner &&
                    local.baseline?.catalog.revision === confirmed.revision &&
                    sameCatalog(local.entries, entries)
                ) {
                    conflict.value = undefined
                    status.value = 'synced'
                    return
                }
                try {
                    const synced = await replaceLibrary(
                        local.generation,
                        supportsLayout ? confirmed.entries : entries,
                        downloaded,
                        { owner: current.owner, catalog: confirmed },
                        isCurrent,
                    )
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
                return
            }
            if (isCurrent()) throw new Error(t('notes.syncCatalogChanged'))
        } catch (error) {
            if (isCurrent()) {
                status.value = conflict.value ? 'conflict' : 'offline'
                message.value = error instanceof Error ? error.message : t('notes.syncFailed')
                const temporary =
                    error instanceof AccountNetworkError ||
                    (error instanceof AccountHttpError && (error.status === 408 || error.status >= 500))
                if (temporary && !conflict.value && retries < 4) schedule(2000 * 2 ** retries++)
            }
        } finally {
            if (isCurrent()) {
                if (status.value === 'synced') {
                    retries = 0
                    lastChecked.value = Date.now()
                    if (applyingChanges.value) lastSynced.value = lastChecked.value
                }
                applyingChanges.value = false
                running = undefined
                if (requested) {
                    requested = false
                    schedule()
                }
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

    return {
        session,
        localLayout,
        status,
        applyingChanges,
        lastSynced,
        lastChecked,
        message,
        conflict,
        sync,
        resolve,
        reconsider,
        schedule,
        reset,
        readRemoteBody,
    }
}
