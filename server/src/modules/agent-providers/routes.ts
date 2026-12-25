import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { rows, transaction } from '../../db.js'
import type { AccessControl } from '../account/access.js'

const text = (max: number) =>
    z
        .string()
        .trim()
        .min(1)
        .max(max)
        .refine((value) => !/\p{Cc}/u.test(value))
const model = text(160)
const effort = z.enum(['low', 'medium', 'high', 'xhigh'])
const contextWindow = z.number().int().min(1024).max(2_000_000)
const provider = z
    .strictObject({
        name: text(80),
        baseUrl: z
            .string()
            .max(2048)
            .refine((value) => {
                if (!/^https?:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/i.test(value)) return false
                const url = URL.parse(value)
                return (
                    !!url &&
                    (url.protocol === 'https:' || ['127.0.0.1', '[::1]'].includes(url.hostname)) &&
                    url.href.replace(/\/+$/, '') === value &&
                    !value.endsWith('/responses')
                )
            }),
        model,
        keyBundle: z
            .string()
            .min(65)
            .max(262144)
            .regex(/^v2\.[A-Za-z0-9_-]+$/)
            .refine((value) => value.length % 4 !== 0),
        models: z.array(model).max(40).optional(),
        effort: effort.optional(),
        contextWindow: contextWindow.optional(),
        modelSettings: z
            .record(z.string(), z.strictObject({ effort: effort.optional(), contextWindow: contextWindow.optional() }))
            .optional(),
    })
    .refine((value) =>
        Object.keys(value.modelSettings ?? {}).every((id) => id !== value.model && value.models?.includes(id)),
    )
const snapshot = z.strictObject({
    revision: z.number().int().min(0).max(0xffff_ffff),
    providers: z.array(provider).max(30),
})
type Snapshot = z.infer<typeof snapshot>

async function read(db: Pool | PoolConnection, owner: string): Promise<Snapshot> {
    const [row] = await rows<RowDataPacket & { revision: number; providers: Snapshot['providers'] | string }>(
        db,
        'SELECT revision,providers FROM aye_agent_providers WHERE owner_id=?',
        [owner],
    )
    if (!row) return { revision: 0, providers: [] }
    return snapshot.parse({
        revision: row.revision,
        providers: typeof row.providers === 'string' ? JSON.parse(row.providers) : row.providers,
    })
}

export const agentProviderRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (
    app,
    { db, access },
) => {
    app.get('/agent/providers', async (req) => {
        const owner = await access.actor(req)
        return read(db, owner.id)
    })
    app.post('/agent/providers', { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
        const { revision, providers } = snapshot.parse(req.body)
        return transaction(
            db,
            async (connection) => {
                // writeActor locks the account before reading the snapshot, including its first write.
                const owner = await access.writeActor(connection, req)
                const current = await read(connection, owner.id)
                const json = JSON.stringify(providers)
                if (json === JSON.stringify(current.providers)) return { status: 'saved', snapshot: current }
                if (revision !== current.revision) return { status: 'conflict', snapshot: current }
                const next = { revision: revision + 1, providers }
                await connection.execute(
                    'INSERT INTO aye_agent_providers(owner_id,revision,providers) VALUES(?,?,?) ON DUPLICATE KEY UPDATE revision=?,providers=?',
                    [owner.id, next.revision, json, next.revision, json],
                )
                return { status: 'saved', snapshot: next }
            },
            'READ COMMITTED',
        )
    })
}
