import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { rows } from '../../db.js'
import { ApiError } from '../../security.js'
import type { GoalValue, HabitChange, RecordValue } from './schema.js'

interface HabitRow extends RowDataPacket {
    revision: number
    habits: unknown
}
interface ItemRow extends RowDataPacket {
    habit_id: string
    record_id: string
    payload: GoalValue | RecordValue | string
}
export const pageSize = 200

export async function readRoot(connection: PoolConnection, owner: string, lock = false) {
    const [row] = await rows<HabitRow>(
        connection,
        `SELECT revision,habits FROM aye_habits WHERE owner_id=?${lock ? ' FOR UPDATE' : ''}`,
        [owner],
    )
    if (!row) return { revision: 0, itemizedAt: 0, exists: false }
    // Never treat an unrecognized root as an empty set of items.
    const marker = typeof row.habits === 'string' ? JSON.parse(row.habits) : row.habits
    const itemizedAt = marker?.itemizedAt
    if (!Number.isInteger(itemizedAt) || itemizedAt < 0 || itemizedAt > row.revision)
        throw new ApiError(409, '习惯存储格式不受支持，已停止同步。', 'habit_storage_invalid')
    return { revision: row.revision, itemizedAt, exists: true }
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

export async function readChanges(
    connection: PoolConnection,
    owner: string,
    since: number | undefined,
    offset: number,
) {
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

async function writeItems(connection: PoolConnection, owner: string, revision: number, changes: HabitChange[]) {
    const params = changes.flatMap((change) => [
        owner,
        change.habitId,
        change.type === 'record' ? change.recordId : '',
        revision,
        change.value === null ? null : JSON.stringify(change.value),
    ])
    // VALUES(column) is supported by both the deployed MySQL 5.7 and the MySQL 8.4 CI.
    await connection.execute(
        `INSERT INTO aye_habit_items(owner_id,habit_id,record_id,revision,payload) VALUES ${changes.map(() => '(?,?,?,?,?)').join(',')}
       ON DUPLICATE KEY UPDATE revision=VALUES(revision),payload=VALUES(payload)`,
        params,
    )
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
    exists: boolean,
) {
    await validateChanges(connection, owner, changes)
    if (!exists)
        await connection.execute('INSERT INTO aye_habits(owner_id,revision,habits) VALUES(?,?,?)', [
            owner,
            revision,
            JSON.stringify({ itemizedAt: 0 }),
        ])
    for (const change of changes) {
        if (change.type === 'goal' && change.value === null) {
            await connection.execute(
                "UPDATE aye_habit_items SET revision=?,payload=NULL WHERE owner_id=? AND habit_id=? AND record_id<>'' AND payload IS NOT NULL",
                [revision, owner, change.habitId],
            )
        }
    }
    await writeItems(connection, owner, revision, changes)
    if (exists) await connection.execute('UPDATE aye_habits SET revision=? WHERE owner_id=?', [revision, owner])
}
