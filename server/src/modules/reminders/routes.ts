import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { rows, transaction } from '../../db.js'
import type { AccessControl } from '../account/access.js'

const rule = z
    .strictObject({
        id: z.string().min(1).max(100),
        kind: z.enum(['alarm', 'task', 'habit']),
        target: z.string().max(100),
        name: z.string().max(80),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        date: z.union([z.literal(''), z.iso.date()]),
        repeat: z.enum(['once', 'daily', 'weekly', 'hourly']),
        weekdays: z.array(z.int().min(0).max(6)).max(7),
        lead: z.int().min(0).max(60),
        zone: z.enum(['local', 'beijing']),
        enabled: z.boolean(),
        start: z.int().min(0).max(253402300799999),
    })
    .refine(
        (r) =>
            (r.repeat === 'weekly') === !!r.weekdays.length &&
            new Set(r.weekdays).size === r.weekdays.length &&
            (r.kind === 'alarm'
                ? !r.target && (r.repeat === 'once') === !!r.date
                : !!r.target &&
                  !r.name &&
                  (r.kind === 'task' || !r.date) &&
                  !r.lead &&
                  r.zone === 'local' &&
                  r.repeat === (r.kind === 'task' ? 'once' : 'daily')),
    )

export const snapshot = z.strictObject({
    revision: z.int().nonnegative(),
    rules: z
        .array(rule)
        .max(500)
        .refine(
            (items) =>
                new Set(items.map((item) => item.id)).size === items.length &&
                new Set(items.map((item) => item.kind + ':' + (item.target || item.id))).size === items.length,
        ),
})

async function read(db: Pool | PoolConnection, id: string, lock = false) {
    const [record] = await rows<RowDataPacket>(
        db,
        'SELECT revision,rules FROM aye_reminders WHERE owner_id=?' + (lock ? ' FOR UPDATE' : ''),
        [id],
    )
    return record
        ? snapshot.parse({
              revision: record.revision,
              rules: typeof record.rules === 'string' ? JSON.parse(record.rules) : record.rules,
          })
        : { revision: 0, rules: [] }
}

export const reminderRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (app, { db, access }) => {
    app.get('/reminders', async (req) => read(db, (await access.actor(req)).id))
    app.post('/reminders', { bodyLimit: 1024 * 1024 }, async (req) => {
        const { revision, rules } = snapshot.parse(req.body)
        return transaction(
            db,
            async (connection) => {
                const owner = await access.writeActor(connection, req)
                await connection.execute(
                    'INSERT IGNORE INTO aye_reminders(owner_id,revision,rules) VALUES(?,0,JSON_ARRAY())',
                    [owner.id],
                )
                const current = await read(connection, owner.id, true)
                if (current.revision !== revision) return { ...current, conflict: true }
                await connection.execute('UPDATE aye_reminders SET revision=revision+1,rules=? WHERE owner_id=?', [
                    JSON.stringify(rules),
                    owner.id,
                ])
                return { revision: revision + 1, rules, conflict: false }
            },
            'READ COMMITTED',
        )
    })
}
