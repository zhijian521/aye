import { isDeepStrictEqual } from 'node:util'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { rows, transaction } from './db.js'
import { ApiError } from './security.js'

const capacity = 240 * 1024
const record = z.strictObject({ id: z.uuid(), date: z.iso.date(), amount: z.number().int().min(1).max(1440) })
const distinctIds = (items: { id: string }[]) => new Set(items.map(({ id }) => id)).size === items.length
const habit = z
  .strictObject({
    id: z.uuid(),
    title: z.string().trim().min(1).max(80),
    period: z.enum(['day', 'week', 'month']),
    unit: z.enum(['times', 'minutes']),
    target: z.number().int().min(1).max(9999),
    paused: z.boolean(),
    records: z.array(record).refine(distinctIds),
  })
  .refine(({ unit, records }) => unit !== 'times' || records.every(({ amount }) => amount === 1))
const mutation = z.strictObject({
  revision: z.number().int().min(0).max(0xffffffff),
  habits: z.array(habit).refine(distinctIds),
})
type Habit = z.infer<typeof habit>
interface HabitRow extends RowDataPacket {
  revision: number
  habits: Habit[] | string
}

async function readBoard(connection: Pool | PoolConnection, owner: string, lock = false) {
  const [row] = await rows<HabitRow>(
    connection,
    `SELECT revision,habits FROM aye_habits WHERE owner_id=?${lock ? ' FOR UPDATE' : ''}`,
    [owner],
  )
  return row
    ? {
        revision: row.revision,
        habits: typeof row.habits === 'string' ? (JSON.parse(row.habits) as Habit[]) : row.habits,
      }
    : { revision: 0, habits: [] as Habit[] }
}

export function registerHabitRoutes(
  app: FastifyInstance,
  db: Pool,
  prefix: string,
  readOwner: (req: FastifyRequest) => Promise<{ id: string }>,
  writeOwner: (connection: PoolConnection, req: FastifyRequest) => Promise<{ id: string }>,
) {
  const path = `${prefix}/habits`
  app.get(path, async (req) => readBoard(db, (await readOwner(req)).id))
  app.post(path, { bodyLimit: 256 * 1024 }, async (req) =>
    transaction(db, async (connection) => {
      const { id } = await writeOwner(connection, req)
      const input = mutation.parse(req.body)
      const current = await readBoard(connection, id, true)
      if (input.revision !== current.revision) return { status: 'conflict', board: current }
      if (isDeepStrictEqual(input.habits, current.habits)) return { status: 'saved', board: current }
      const board = { revision: current.revision + 1, habits: input.habits }
      if (Buffer.byteLength(JSON.stringify(board)) > capacity)
        throw new ApiError(413, '习惯记录超过同步容量，已保留在本机。')
      await connection.execute(
        `INSERT INTO aye_habits(owner_id,revision,habits) VALUES(?,?,?)
       ON DUPLICATE KEY UPDATE revision=?,habits=?`,
        [id, board.revision, JSON.stringify(board.habits), board.revision, JSON.stringify(board.habits)],
      )
      return { status: 'saved', board }
    }),
  )
}
