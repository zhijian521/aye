import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { rows, transaction } from '../../db.js'
import { ApiError } from '../../security.js'
import type { AccessControl } from '../account/access.js'
import { createSiteIconLookup, iconHostname } from './favicon.js'

const id = z.uuid()
const url = z
    .string()
    .max(2048)
    .refine((value) => {
        const parsed = URL.parse(value)
        return parsed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password
    })
const folderPath = z.array(z.string().trim().min(1).max(80)).min(1).max(12)
const bookmark = z.strictObject({
    id,
    title: z.string().trim().min(1).max(160),
    url,
    folderPath: folderPath.optional(),
})
const input = z.strictObject({
    changes: z
        .array(
            z.discriminatedUnion('type', [
                z.strictObject({ type: z.literal('add'), bookmark }),
                z.strictObject({ type: z.literal('edit'), id, title: bookmark.shape.title, url }),
                z.strictObject({ type: z.literal('remove'), id }),
                z.strictObject({ type: z.literal('move'), id, beforeId: id.nullable() }),
            ]),
        )
        .min(1)
        .max(50),
})

interface BookmarkRow extends RowDataPacket {
    id: string
    title: string
    url: string
    folder_path: string[] | string | null
}

async function readBookmarks(db: Pool | PoolConnection, owner: string) {
    const stored = await rows<BookmarkRow>(
        db,
        'SELECT id,title,url,folder_path FROM aye_bookmarks WHERE owner_id=? AND deleted=FALSE ORDER BY created_at,id',
        [owner],
    )
    const [order] = await rows<RowDataPacket & { bookmark_ids: string[] | string }>(
        db,
        'SELECT bookmark_ids FROM aye_bookmark_orders WHERE owner_id=?',
        [owner],
    )
    const sequence =
        typeof order?.bookmark_ids === 'string'
            ? (JSON.parse(order.bookmark_ids) as string[])
            : (order?.bookmark_ids ?? [])
    const ranks = new Map(sequence.map((id, index) => [id, index]))
    stored.sort((a, b) => (ranks.get(a.id) ?? sequence.length) - (ranks.get(b.id) ?? sequence.length))
    return stored.map(({ id, title, url, folder_path }) => ({
        id,
        title,
        url,
        ...(folder_path && {
            folderPath: typeof folder_path === 'string' ? (JSON.parse(folder_path) as string[]) : folder_path,
        }),
    }))
}

export const bookmarkRoutes: FastifyPluginAsync<{
    db: Pool
    access: AccessControl
    bookmarkDnsOverHttps: boolean
}> = async (app, { db, access, bookmarkDnsOverHttps }) => {
    const siteIcon = createSiteIconLookup(bookmarkDnsOverHttps)
    app.get(
        '/bookmark-icon',
        { config: { rateLimit: { max: 120, timeWindow: '1 minute', groupId: 'bookmark-icons' } } },
        async (req) => {
            const { host } = z.strictObject({ host: z.string().refine(iconHostname) }).parse(req.query)
            return { icon: await siteIcon(host) }
        },
    )
    app.get('/bookmarks', async (req) => {
        const owner = await access.actor(req)
        return { bookmarks: await readBookmarks(db, owner.id) }
    })
    app.post('/bookmarks', { bodyLimit: 512 * 1024 }, async (req) => {
        const { changes } = input.parse(req.body)
        return transaction(
            db,
            async (connection) => {
                const owner = await access.writeActor(connection, req)
                for (const change of changes) {
                    if (change.type === 'add') {
                        const { id, title, url, folderPath } = change.bookmark
                        // An acknowledged delete also wins over late or repeated adds for the same ID.
                        await connection.execute(
                            'INSERT INTO aye_bookmarks(owner_id,id,title,url,folder_path) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id',
                            [owner.id, id, title, url, folderPath ? JSON.stringify(folderPath) : null],
                        )
                    } else if (change.type === 'edit') {
                        await connection.execute(
                            'UPDATE aye_bookmarks SET title=?,url=? WHERE owner_id=? AND id=? AND deleted=FALSE',
                            [change.title, change.url, owner.id, change.id],
                        )
                    } else if (change.type === 'remove') {
                        await connection.execute(
                            "UPDATE aye_bookmarks SET deleted=TRUE,title='',url='',folder_path=NULL WHERE owner_id=? AND id=?",
                            [owner.id, change.id],
                        )
                    } else if (change.id !== change.beforeId) {
                        const ids = (await readBookmarks(connection, owner.id)).map(({ id }) => id)
                        const index = ids.indexOf(change.id)
                        const target = change.beforeId === null ? ids.length : ids.indexOf(change.beforeId)
                        if (index < 0 || target < 0) continue
                        ids.splice(index, 1)
                        ids.splice(target > index ? target - 1 : target, 0, change.id)
                        const order = JSON.stringify(ids)
                        await connection.execute(
                            'INSERT INTO aye_bookmark_orders(owner_id,bookmark_ids) VALUES(?,?) ON DUPLICATE KEY UPDATE bookmark_ids=?',
                            [owner.id, order, order],
                        )
                    }
                }
                const bookmarks = await readBookmarks(connection, owner.id)
                if (bookmarks.length > 1000)
                    throw new ApiError(409, '云端最多保留 1000 条书签，请删除一些后重试。', 'bookmark_count_limit')
                if (Buffer.byteLength(JSON.stringify({ bookmarks })) > 4 * 1024 * 1024)
                    throw new ApiError(409, '云端书签超过容量，请删除一些后重试。', 'bookmark_storage_full')
                return { bookmarks }
            },
            'READ COMMITTED',
        )
    })
}
