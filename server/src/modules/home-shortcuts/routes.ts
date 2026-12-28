import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { rows, transaction } from '../../db.js'
import type { AccessControl } from '../account/access.js'

const preferences = z.strictObject({
    searchEngine: z.enum(['google', 'bing', 'duckduckgo']).optional(),
    sidebarOpen: z.boolean().optional(),
})
const snapshot = preferences.extend({
    revision: z.number().int().min(0).max(0xffffffff),
    ids: z
        .array(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/))
        .min(1)
        .max(8)
        .refine((ids) => new Set(ids).size === ids.length)
        .nullable(),
})
const input = snapshot.refine(
    ({ ids, searchEngine, sidebarOpen }) => ids !== null || searchEngine !== undefined || sidebarOpen !== undefined,
)

async function read(db: Pool | PoolConnection, owner: string) {
    const [row] = await rows<RowDataPacket & { revision: number; shortcut_ids: unknown; preferences: unknown }>(
        db,
        'SELECT revision,shortcut_ids,preferences FROM aye_home_shortcuts WHERE owner_id=?',
        [owner],
    )
    if (!row) return { revision: 0, ids: null }
    const stored = typeof row.preferences === 'string' ? JSON.parse(row.preferences) : row.preferences
    return snapshot.parse({
        ...preferences.parse(stored ?? {}),
        revision: row.revision,
        ids: typeof row.shortcut_ids === 'string' ? JSON.parse(row.shortcut_ids) : row.shortcut_ids,
    })
}

export const homeShortcutRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (
    app,
    { db, access },
) => {
    app.get('/home-shortcuts', async (req) => read(db, (await access.actor(req)).id))
    app.post('/home-shortcuts', async (req) => {
        const { revision, ids, searchEngine, sidebarOpen } = input.parse(req.body)
        return transaction(
            db,
            async (connection) => {
                // writeActor locks the owner row, including when the layout has not been created yet.
                const owner = await access.writeActor(connection, req)
                const current = await read(connection, owner.id)
                if (
                    JSON.stringify(ids) === JSON.stringify(current.ids) &&
                    searchEngine === current.searchEngine &&
                    sidebarOpen === current.sidebarOpen
                )
                    return { ...current, conflict: false }
                if (current.revision !== revision) return { ...current, conflict: true }
                const next = revision + 1
                const orderedIds = JSON.stringify(ids)
                const settings = { searchEngine, sidebarOpen }
                const savedPreferences = JSON.stringify(settings)
                await connection.execute(
                    'INSERT INTO aye_home_shortcuts(owner_id,revision,shortcut_ids,preferences) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE revision=?,shortcut_ids=?,preferences=?',
                    [owner.id, next, orderedIds, savedPreferences, next, orderedIds, savedPreferences],
                )
                return { revision: next, ids, ...settings, conflict: false }
            },
            'READ COMMITTED',
        )
    })
}
