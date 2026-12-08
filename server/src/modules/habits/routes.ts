import { isDeepStrictEqual } from 'node:util'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'mysql2/promise'
import { transaction } from '../../db.js'
import { ApiError } from '../../security.js'
import type { AccessControl } from '../account/access.js'
import { changesBetween } from './changes.js'
import {
  capacity,
  legacyBoard,
  pageSize,
  promoteRoot,
  readChanges,
  readRoot,
  saveItems,
  saveLegacy,
  validateChanges,
} from './repository.js'
import { changeBatch, changeQuery, mutation } from './schema.js'

export const habitRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (
  app,
  { db, access },
) => {
  app.get('/habits', async (req) => {
    const { id } = await access.actor(req)
    return transaction(
      db,
      async (connection) => legacyBoard(connection, id, await readRoot(connection, id)),
      'REPEATABLE READ',
    )
  })
  app.post('/habits', { bodyLimit: 256 * 1024 }, async (req) =>
    transaction(
      db,
      async (connection) => {
        const { id } = await access.writeActor(connection, req)
        const input = mutation.parse(req.body)
        const root = await readRoot(connection, id, true)
        // An over-capacity board must not be replaced by an old client's blind snapshot.
        const current = await legacyBoard(connection, id, root)
        if (input.revision !== current.revision) return { status: 'conflict', board: current }
        if (isDeepStrictEqual(input.habits, current.habits)) return { status: 'saved', board: current }
        const revision = nextRevision(current.revision)
        const board = { revision, habits: input.habits }
        if (Buffer.byteLength(JSON.stringify(board)) > capacity)
          throw new ApiError(413, '习惯记录超过旧版同步容量，已保留在本机。')
        if (root.legacy) await saveLegacy(connection, id, board)
        else {
          const changes = changesBetween(current.habits, input.habits)
          if (!changes.length) return { status: 'saved', board: current }
          await saveItems(connection, id, revision, changes)
          return { status: 'saved', board: await legacyBoard(connection, id, { ...root, revision }) }
        }
        return { status: 'saved', board }
      },
      'READ COMMITTED',
    ),
  )
  app.get('/habits/changes', async (req) => {
    const { id } = await access.actor(req)
    const { since, through, offset } = changeQuery.parse(req.query)
    return transaction(
      db,
      async (connection) => {
        const root = await readRoot(connection, id)
        if (through !== undefined && through !== root.revision) return { status: 'conflict' }
        const reset = since === undefined || since < root.itemizedAt || since > root.revision
        const changes = await readChanges(connection, id, root, reset ? undefined : since, offset)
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
        await promoteRoot(connection, id, root)
        await validateChanges(connection, id, input.changes)
        await saveItems(connection, id, revision, input.changes)
        return { status: 'saved', revision }
      },
      'READ COMMITTED',
    ),
  )
}

function nextRevision(revision: number) {
  if (revision === 0xffffffff) throw new ApiError(409, '习惯同步修订号已达上限。')
  return revision + 1
}
