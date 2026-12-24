import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'mysql2/promise'
import { transaction } from '../../db.js'
import { ApiError } from '../../security.js'
import type { AccessControl } from '../account/access.js'
import { pageSize, readChanges, readRoot, saveItems } from './repository.js'
import { changeBatch, changeQuery } from './schema.js'

export const habitRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (app, { db, access }) => {
    app.get('/habits/changes', async (req) => {
        const { id } = await access.actor(req)
        const { since, through, offset } = changeQuery.parse(req.query)
        return transaction(
            db,
            async (connection) => {
                const root = await readRoot(connection, id)
                if (through !== undefined && through !== root.revision) return { status: 'conflict' }
                const reset = since === undefined || since < root.itemizedAt || since > root.revision
                const changes = await readChanges(connection, id, reset ? undefined : since, offset)
                return {
                    status: 'ready',
                    revision: root.revision,
                    reset,
                    changes: changes.slice(0, pageSize),
                    nextOffset: changes.length > pageSize ? offset + pageSize : null,
                }
            },
            'REPEATABLE READ',
        )
    })
    app.post('/habits/changes', { bodyLimit: 256 * 1024 }, async (req) =>
        transaction(
            db,
            async (connection) => {
                const { id } = await access.writeActor(connection, req)
                const input = changeBatch.parse(req.body)
                const root = await readRoot(connection, id, true)
                if (input.revision !== root.revision) return { status: 'conflict', revision: root.revision }
                const revision = nextRevision(root.revision)
                await saveItems(connection, id, revision, input.changes, root.exists)
                return { status: 'saved', revision }
            },
            'READ COMMITTED',
        ),
    )
}

function nextRevision(revision: number) {
    if (revision === 0xffffffff) throw new ApiError(409, '习惯同步修订号已达上限。', 'habit_revision_limit')
    return revision + 1
}
