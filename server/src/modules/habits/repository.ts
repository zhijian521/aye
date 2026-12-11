import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { rows } from '../../db.js'
import { ApiError } from '../../security.js'
import { changesBetween, materialize } from './changes.js'
import type { GoalValue, Habit, HabitBoard, HabitChange, RecordValue } from './schema.js'

type Storage = Habit[] | { itemizedAt: number }
interface HabitRow extends RowDataPacket {
  revision: number
  habits: Storage | string
}
interface ItemRow extends RowDataPacket {
  habit_id: string
  record_id: string
  payload: GoalValue | RecordValue | string
}
export const capacity = 240 * 1024
export const pageSize = 200

export async function readRoot(connection: PoolConnection, owner: string, lock = false) {
  const [row] = await rows<HabitRow>(
    connection,
    `SELECT revision,habits FROM aye_habits WHERE owner_id=?${lock ? ' FOR UPDATE' : ''}`,
    [owner],
  )
  const revision = row?.revision ?? 0
  const value = !row ? [] : typeof row.habits === 'string' ? (JSON.parse(row.habits) as Storage) : row.habits
  return {
    revision,
    legacy: Array.isArray(value) ? value : undefined,
    itemizedAt: Array.isArray(value) ? revision : value.itemizedAt,
    exists: !!row,
  }
}

function readValue(value: ItemRow['payload']) {
  return typeof value === 'string' ? (JSON.parse(value) as GoalValue | RecordValue) : value
}
function changeFromRow(row: ItemRow): HabitChange {
  const value = readValue(row.payload)
  return row.record_id
    ? { type: 'record', habitId: row.habit_id, recordId: row.record_id, value: value as RecordValue }
    : { type: 'goal', habitId: row.habit_id, value: value as GoalValue }
}

export async function legacyBoard(
  connection: PoolConnection,
  owner: string,
  root: Awaited<ReturnType<typeof readRoot>>,
): Promise<HabitBoard> {
  if (root.legacy) return { revision: root.revision, habits: root.legacy }
  // Even the smallest valid item uses more than 48 JSON bytes; never return a truncated snapshot.
  const items = await rows<ItemRow>(
    connection,
    'SELECT habit_id,record_id,payload FROM aye_habit_items WHERE owner_id=? AND payload IS NOT NULL LIMIT 5200',
    [owner],
  )
  const board = { revision: root.revision, habits: materialize(items.map(changeFromRow)) }
  if (items.length === 5200 || Buffer.byteLength(JSON.stringify(board)) > capacity)
    throw new ApiError(413, '习惯历史超过旧版客户端容量，请更新 Aye 后同步。', 'habit_upgrade_required')
  return board
}

export async function saveLegacy(connection: PoolConnection, owner: string, board: HabitBoard) {
  const serialized = JSON.stringify(board.habits)
  await connection.execute(
    `INSERT INTO aye_habits(owner_id,revision,habits) VALUES(?,?,?)
    ON DUPLICATE KEY UPDATE revision=?,habits=?`,
    [owner, board.revision, serialized, board.revision, serialized],
  )
}

export async function readChanges(
  connection: PoolConnection,
  owner: string,
  root: Awaited<ReturnType<typeof readRoot>>,
  since: number | undefined,
  offset: number,
) {
  if (root.legacy)
    return since === root.revision ? [] : changesBetween([], root.legacy).slice(offset, offset + pageSize + 1)
  const predicate = since === undefined ? '' : ' AND revision>?'
  const args = since === undefined ? [owner] : [owner, since]
  const result = await rows<ItemRow>(
    connection,
    `SELECT habit_id,record_id,payload FROM aye_habit_items WHERE owner_id=?${predicate}
     ORDER BY revision,habit_id,record_id LIMIT ? OFFSET ?`,
    [...args, pageSize + 1, offset],
  )
  return result.map(changeFromRow)
}

async function writeItems(
  connection: PoolConnection,
  owner: string,
  revision: number,
  changes: HabitChange[],
) {
  for (let i = 0; i < changes.length; i += 256) {
    const batch = changes.slice(i, i + 256)
    const params = batch.flatMap((change) => [
      owner,
      change.habitId,
      change.type === 'record' ? change.recordId : '',
      revision,
      change.value === null ? null : JSON.stringify(change.value),
    ])
    // VALUES(column) is supported by both the deployed MySQL 5.7 and the MySQL 8.4 CI.
    await connection.execute(
      `INSERT INTO aye_habit_items(owner_id,habit_id,record_id,revision,payload) VALUES ${batch.map(() => '(?,?,?,?,?)').join(',')}
       ON DUPLICATE KEY UPDATE revision=VALUES(revision),payload=VALUES(payload)`,
      params,
    )
  }
}

export async function promoteRoot(
  connection: PoolConnection,
  owner: string,
  root: Awaited<ReturnType<typeof readRoot>>,
) {
  if (!root.legacy) return
  const marker = JSON.stringify({ itemizedAt: root.revision })
  if (!root.exists)
    await connection.execute('INSERT INTO aye_habits(owner_id,revision,habits) VALUES(?,?,?)', [
      owner,
      root.revision,
      marker,
    ])
  else await connection.execute('UPDATE aye_habits SET habits=? WHERE owner_id=?', [marker, owner])
  await writeItems(connection, owner, root.revision, changesBetween([], root.legacy))
}

async function validateChanges(connection: PoolConnection, owner: string, changes: HabitChange[]) {
  const incoming = new Map(
    changes.filter((change) => change.type === 'goal').map(({ habitId, value }) => [habitId, value]),
  )
  const affected = [...new Set(changes.map(({ habitId }) => habitId))]
  const current = await rows<ItemRow>(
    connection,
    `SELECT habit_id,payload FROM aye_habit_items WHERE owner_id=? AND record_id='' AND habit_id IN (${affected.map(() => '?').join(',')})`,
    [owner, ...affected],
  )
  const stored = new Map(current.map(({ habit_id, payload }) => [habit_id, readValue(payload) as GoalValue]))
  const seen = new Set<string>()
  for (const change of changes) {
    const { habitId } = change
    const key = change.type === 'record' ? `${habitId}/${change.recordId}` : habitId
    if (seen.has(key)) throw new ApiError(400, '习惯增量含重复条目。', 'habit_duplicate_change')
    seen.add(key)
    const previous = stored.get(habitId)
    if (change.type === 'goal') {
      const { value } = change
      if (
        value &&
        ((stored.has(habitId) && !previous) ||
          (previous && (value.unit !== previous.unit || value.period !== previous.period)))
      )
        throw new ApiError(400, '无法恢复已删除的习惯或更改其周期和单位。', 'habit_change_forbidden')
    } else {
      const goal = incoming.has(habitId) ? incoming.get(habitId) : previous
      const { value } = change
      if (!goal || (value && goal.unit === 'times' && value.amount !== 1))
        throw new ApiError(400, '习惯不存在或打卡单位不匹配。', 'habit_entry_invalid')
    }
  }
}

export async function saveItems(
  connection: PoolConnection,
  owner: string,
  revision: number,
  changes: HabitChange[],
) {
  await validateChanges(connection, owner, changes)
  for (const change of changes) {
    if (change.type === 'goal' && change.value === null) {
      await connection.execute(
        "UPDATE aye_habit_items SET revision=?,payload=NULL WHERE owner_id=? AND habit_id=? AND record_id<>'' AND payload IS NOT NULL",
        [revision, owner, change.habitId],
      )
    }
  }
  await writeItems(connection, owner, revision, changes)
  await connection.execute('UPDATE aye_habits SET revision=? WHERE owner_id=?', [revision, owner])
}
