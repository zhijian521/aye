import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import type { AccessControl } from '../account/access.js'
import { rows, transaction } from '../../db.js'
import { ApiError } from '../../security.js'

const bodyBytes = 96 * 1024
const stagedBytes = 64 * 1024 * 1024
const catalogBytes = 224 * 1024
const bodyRate = { rateLimit: { max: 600, timeWindow: '1 minute' } }
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
const date = z.number().int().nonnegative().max(8640000000000000)
const common = {
    id,
    parentId: id.nullable(),
    title: z.string().trim().min(1).max(80),
    rank: z.number().int().min(0).max(239).optional(),
    favorite: z.boolean().optional(),
    updatedAt: date,
    deletedAt: date.nullable(),
}
const entry = z.discriminatedUnion('kind', [
    z.strictObject({ ...common, kind: z.literal('folder'), hash: z.null() }),
    z.strictObject({ ...common, kind: z.literal('document'), hash }),
])
const change = z.strictObject({
    revision: z.number().int().nonnegative().max(0xffffffff),
    entries: z.array(entry).max(240),
})
const body = z.strictObject({ hash, markdown: z.string().max(bodyBytes) })
type Entry = z.infer<typeof entry>
type Catalog = z.infer<typeof change>
interface CatalogRow extends RowDataPacket {
    revision: number
    entries: Entry[] | string
}

async function readCatalog(db: Pool | PoolConnection, owner: string): Promise<Catalog> {
    const [stored] = await rows<CatalogRow>(db, 'SELECT revision,entries FROM aye_note_catalogs WHERE owner_id=?', [
        owner,
    ])
    if (!stored) return { revision: 0, entries: [] }
    return {
        revision: stored.revision,
        entries: typeof stored.entries === 'string' ? JSON.parse(stored.entries) : stored.entries,
    }
}

function validateTree(entries: Entry[]) {
    const byId = new Map(entries.map((item) => [item.id, item]))
    if (byId.size !== entries.length) throw new ApiError(400, '文档目录含重复 ID。', 'note_duplicate_ids')
    for (const item of entries) {
        const visited = new Set([item.id])
        let parentId = item.parentId
        while (parentId) {
            const parent = byId.get(parentId)
            if (parent?.kind !== 'folder' || visited.has(parentId) || visited.size > 12)
                throw new ApiError(400, '文件夹关系无效或嵌套过深。', 'note_invalid_tree')
            visited.add(parentId)
            parentId = parent.parentId
        }
    }
}

export const noteRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (app, { db, access }) => {
    const { actor: readOwner, writeActor: writeOwner } = access
    const path = '/notes'
    app.get(`${path}/catalog`, async (req) => ({
        ...(await readCatalog(db, (await readOwner(req)).id)),
        directoryMetadata: true,
    }))
    app.get(`${path}/body`, { config: bodyRate }, async (req) => {
        const owner = await readOwner(req)
        const input = z.strictObject({ hash }).parse(req.query)
        const [stored] = await rows(db, 'SELECT markdown FROM aye_note_bodies WHERE owner_id=? AND hash=?', [
            owner.id,
            input.hash,
        ])
        if (!stored) throw new ApiError(404, '文档正文不存在，请重新同步。', 'note_body_missing')
        return { markdown: stored.markdown as string }
    })
    app.post(`${path}/body`, { bodyLimit: 640 * 1024, config: bodyRate }, async (req) => {
        const input = body.parse(req.body)
        const bytes = Buffer.byteLength(input.markdown)
        if (bytes > bodyBytes) throw new ApiError(413, '单篇 Markdown 超过 96 KiB。', 'note_body_too_large')
        if (createHash('sha256').update(input.markdown).digest('hex') !== input.hash)
            throw new ApiError(400, '文档内容校验失败。', 'note_body_invalid')
        return transaction(
            db,
            async (connection) => {
                const owner = await writeOwner(connection, req)
                const [existing] = await rows(
                    connection,
                    'SELECT hash FROM aye_note_bodies WHERE owner_id=? AND hash=? FOR UPDATE',
                    [owner.id, input.hash],
                )
                if (existing) {
                    await connection.execute(
                        'UPDATE aye_note_bodies SET retained_at=CURRENT_TIMESTAMP WHERE owner_id=? AND hash=?',
                        [owner.id, input.hash],
                    )
                    return { status: 'saved' }
                }

                // 保留仍被目录或近期同步引用的正文，暂存空间按账号限制。
                await connection.execute(
                    'DELETE FROM aye_note_bodies WHERE owner_id=? AND referenced=FALSE AND retained_at<CURRENT_TIMESTAMP-INTERVAL 1 DAY',
                    [owner.id],
                )
                const [usage] = await rows(
                    connection,
                    'SELECT COALESCE(SUM(bytes + 256),0) AS bytes FROM aye_note_bodies WHERE owner_id=?',
                    [owner.id],
                )
                if (Number(usage.bytes) + bytes + 256 > stagedBytes)
                    throw new ApiError(409, '笔记暂存空间已满，请稍后重试。', 'note_staging_full')
                await connection.execute('INSERT INTO aye_note_bodies(owner_id,hash,markdown,bytes) VALUES(?,?,?,?)', [
                    owner.id,
                    input.hash,
                    input.markdown,
                    bytes,
                ])
                return { status: 'saved' }
            },
            'READ COMMITTED',
        )
    })
    app.post(`${path}/catalog`, { bodyLimit: 240 * 1024 }, async (req) => {
        const input = change.parse(req.body)
        validateTree(input.entries)
        const entries = input.entries.sort((a, b) => a.id.localeCompare(b.id))
        const json = JSON.stringify(entries)
        if (Buffer.byteLength(json) > catalogBytes) throw new ApiError(413, '笔记目录超过容量。', 'note_catalog_full')
        return transaction(
            db,
            async (connection) => {
                const owner = await writeOwner(connection, req)
                const current = await readCatalog(connection, owner.id)
                if (isDeepStrictEqual(current.entries, entries)) return { status: 'saved', catalog: current }
                if (current.revision !== input.revision) return { status: 'conflict', catalog: current }
                const previous = new Set(current.entries.flatMap((item) => (item.hash ? [item.hash] : [])))
                const next = new Set(entries.flatMap((item) => (item.hash ? [item.hash] : [])))
                const added = [...next].filter((value) => !previous.has(value))
                if (added.length) {
                    const stored = await rows(
                        connection,
                        `SELECT hash FROM aye_note_bodies WHERE owner_id=? AND hash IN (${added.map(() => '?').join(',')}) FOR UPDATE`,
                        [owner.id, ...added],
                    )
                    if (stored.length !== added.length)
                        throw new ApiError(409, '部分正文尚未上传，请重试同步。', 'note_upload_incomplete')
                    await connection.execute(
                        `UPDATE aye_note_bodies SET referenced=TRUE WHERE owner_id=? AND hash IN (${added.map(() => '?').join(',')})`,
                        [owner.id, ...added],
                    )
                }
                const retired = [...previous].filter((value) => !next.has(value))
                if (retired.length) {
                    await connection.execute(
                        `UPDATE aye_note_bodies SET referenced=FALSE,retained_at=CURRENT_TIMESTAMP WHERE owner_id=? AND hash IN (${retired.map(() => '?').join(',')})`,
                        [owner.id, ...retired],
                    )
                }
                const revision = current.revision + 1
                await connection.execute(
                    'INSERT INTO aye_note_catalogs(owner_id,revision,entries) VALUES(?,?,?) ON DUPLICATE KEY UPDATE revision=?,entries=?',
                    [owner.id, revision, json, revision, json],
                )
                return { status: 'saved', catalog: { revision, entries } }
            },
            'READ COMMITTED',
        )
    })
}
