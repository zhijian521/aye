import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { z } from 'zod'
import { rows, transaction } from '../../db.js'
import { ApiError } from '../../security.js'

type Project = { id: string; tasks: { id: string }[] }
type Entry = { kind: 'project' | 'task'; id: string; project: string; position: number; value: unknown }
function records(projects: Project[]) {
    const result = new Map<string, Entry>()
    projects.forEach(({ tasks, ...value }, position) => {
        const project = value.id
        result.set('p:' + project, { kind: 'project', project, id: project, position, value })
        tasks.forEach((task, position) =>
            result.set('t:' + project + ':' + task.id, {
                kind: 'task',
                project,
                id: task.id,
                position,
                value: task,
            }),
        )
    })
    return result
}

export function differences(before: Project[], after: Project[]) {
    return compare(records(before), after)
}

function compare(previous: Map<string, Entry>, after: Project[]) {
    const result = new Map<string, Entry>()
    for (const [key, entry] of records(after)) {
        if (!isDeepStrictEqual(previous.get(key), entry)) result.set(key, entry)
        previous.delete(key)
    }
    for (const [key, entry] of previous) result.set(key, { ...entry, value: null })
    return result
}

export async function track(db: PoolConnection, owner: string, before: Project[], after: Project[], revision: number) {
    await append(db, owner, differences(before, after))
    await checkpoint(db, owner, revision)
}

async function append(db: PoolConnection, owner: string, entries: Map<string, Entry>) {
    const diff = [...entries]
    for (let i = 0; i < diff.length; i += 50) {
        const batch = diff.slice(i, i + 50)
        await db.execute(
            `INSERT INTO aye_todo_changes(owner_id,record_key,entry) VALUES ` + batch.map(() => '(?,?,?)').join(','),
            batch.flatMap(([key, value]) => [owner, key, JSON.stringify(value)]),
        )
    }
}

export async function trackHistory(db: PoolConnection, owner: string, filter?: { id: string } | { tasks: string[] }) {
    const ids = !filter ? [] : 'id' in filter ? [filter.id] : filter.tasks
    const where = !filter ? '' : 'id' in filter ? ' AND id=?' : ' AND task_id IN (' + ids.map(() => '?').join(',') + ')'
    await db.execute(
        `INSERT INTO aye_todo_changes(owner_id,record_key,entry)
    SELECT owner_id,CONCAT('h:',id),JSON_OBJECT('kind','history','id',id,'project',project_id,'title',project_title,
    'archived',DATE_FORMAT(archived_at,'%Y-%m-%dT%H:%i:%sZ'),'restored',DATE_FORMAT(restored_at,'%Y-%m-%dT%H:%i:%sZ'),'snapshot',snapshot)
    FROM aye_project_todo_archive WHERE owner_id=?` + where,
        [owner, ...ids],
    )
}

export async function latest(db: PoolConnection, owner: string) {
    const [row] = await rows(db, 'SELECT MAX(seq) AS latest FROM aye_todo_changes WHERE owner_id=?', [owner])
    return Number(row?.latest ?? 0)
}

async function checkpoint(db: PoolConnection, owner: string, revision: number) {
    await db.execute(
        "UPDATE aye_todo_changes SET entry=JSON_OBJECT('kind','start','revision',?) WHERE owner_id=? AND record_key='start'",
        [revision, owner],
    )
}

// A server predating the change stream can still advance the authoritative board during rollout.
// Only repair a revision gap, and append deletions so existing download cursors remain valid.
async function previousItems(db: PoolConnection, owner: string) {
    const items = await rows<RowDataPacket & { record_key: string; entry: Entry | string }>(
        db,
        `SELECT c.record_key,c.entry FROM aye_todo_changes c
      JOIN (SELECT MAX(seq) seq FROM aye_todo_changes WHERE owner_id=? AND
        (record_key LIKE 'p:%' OR record_key LIKE 't:%') GROUP BY record_key) latest ON latest.seq=c.seq`,
        [owner],
    )
    const previous = new Map<string, Entry>()
    for (const item of items) {
        const entry = typeof item.entry === 'string' ? JSON.parse(item.entry) : item.entry
        if (entry.value !== null) previous.set(item.record_key, entry)
    }
    return previous
}

// The caller holds the user row lock, including when seeding a previously empty board.
export async function ensureStream(db: PoolConnection, owner: string, create = true) {
    const [state] = await rows(
        db,
        `SELECT COALESCE(b.revision,0) revision,s.seq,
       JSON_EXTRACT(s.entry,'$.revision') tracked
     FROM aye_users u LEFT JOIN aye_project_todos b ON b.owner_id=u.id
     LEFT JOIN aye_todo_changes s ON s.owner_id=u.id AND s.record_key='start'
     WHERE u.id=?`,
        [owner],
    )
    if (!state) throw new Error('Missing stream owner')
    if (!state.seq && !create) return false
    if (state.seq && state.tracked != null && Number(state.tracked) === state.revision) return true
    const [board] = await rows(db, 'SELECT projects FROM aye_project_todos WHERE owner_id=? FOR UPDATE', [owner])
    const projects: Project[] =
        typeof board?.projects === 'string' ? JSON.parse(board.projects) : (board?.projects ?? [])
    if (!state.seq) {
        await db.execute(
            "INSERT INTO aye_todo_changes(owner_id,record_key,entry) VALUES(?,'start',JSON_OBJECT('kind','start','revision',?))",
            [owner, state.revision],
        )
        await append(db, owner, records(projects))
    } else {
        await append(db, owner, compare(await previousItems(db, owner), projects))
        await checkpoint(db, owner, state.revision)
    }
    await trackHistory(db, owner)
    return true
}

export async function backfillTodoStreams(db: Pool) {
    const owners = await rows(
        db,
        `SELECT owner_id FROM aye_project_todos UNION SELECT owner_id FROM aye_project_todo_archive`,
    )
    let count = 0
    for (const { owner_id: owner } of owners) {
        const synced = await transaction(
            db,
            async (connection) => {
                const [user] = await rows(connection, 'SELECT id FROM aye_users WHERE id=? FOR UPDATE', [owner])
                return user && (await ensureStream(connection, owner))
            },
            'READ COMMITTED',
        )
        if (synced) count++
    }
    return count
}

const cursor = z.strictObject({
    since: z.int().nonnegative(),
    through: z.int().nonnegative().optional(),
    after: z
        .string()
        .regex(/^\d{1,16}$/)
        .optional(),
    recent: z.boolean().optional(),
    phase: z.enum(['active', 'history']).optional(),
})

export async function download(db: PoolConnection, owner: string, input: unknown) {
    const { since, through, after, recent, phase } = cursor.parse(input)
    if (phase && (since !== 0 || (phase === 'history' && through === undefined)))
        throw new ApiError(400, '首次下载范围无效。', 'invalid_cursor')
    const upper = await latest(db, owner)
    const end = through ?? upper
    const start = after ? Number(after) : since
    if (start < since || start > end || end > upper || (after && through === undefined))
        return { status: 'reset', through: upper, next: null, entries: [] }
    // A fixed upper bound makes retries stable even if another client edits the same row.
    const changes = await rows<RowDataPacket & { seq: number; entry: Entry | string }>(
        db,
        `SELECT c.seq,c.entry FROM aye_todo_changes c WHERE c.owner_id=? AND c.seq>? AND c.seq<=?
    AND NOT EXISTS(SELECT 1 FROM aye_todo_changes n WHERE n.owner_id=c.owner_id AND n.record_key=c.record_key AND n.seq>c.seq AND n.seq<=?)
    ` +
            (phase === 'active'
                ? ` AND (c.record_key NOT LIKE 'h:%' OR JSON_UNQUOTE(JSON_EXTRACT(c.entry,'$.restored')) <> 'null')`
                : phase === 'history'
                  ? ` AND c.record_key LIKE 'h:%' AND JSON_UNQUOTE(JSON_EXTRACT(c.entry,'$.restored')) = 'null'`
                  : '') +
            (recent && !since
                ? ` AND (c.record_key NOT LIKE 'h:%' OR JSON_UNQUOTE(JSON_EXTRACT(c.entry,'$.restored')) <> 'null'
      OR JSON_UNQUOTE(JSON_EXTRACT(c.entry,'$.archived')) >= DATE_FORMAT(UTC_TIMESTAMP()-INTERVAL 3 MONTH,'%Y-%m-%d'))`
                : '') +
            ' ORDER BY c.seq LIMIT 101',
        [owner, start, end, end],
    )
    const entries: unknown[] = []
    let bytes = 0
    let next: string | null = null
    let last = start
    for (const row of changes) {
        const entry = typeof row.entry === 'string' ? JSON.parse(row.entry) : row.entry
        bytes += Buffer.byteLength(JSON.stringify(entry)) + 1
        if (entries.length >= 100 || bytes > 230 * 1024) {
            if (!entries.length) throw new ApiError(413, '同步条目超出限制。', 'payload_too_large')
            next = String(last)
            break
        }
        entries.push(entry)
        last = Number(row.seq)
    }
    return { status: 'ready', through: end, next, entries }
}

function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object')
        return Object.fromEntries(
            Object.entries(value)
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([k, v]) => [k, canonical(v)]),
        )
    return value
}
export function contentHash(value: unknown) {
    return createHash('sha256')
        .update(JSON.stringify(canonical(value)))
        .digest('hex')
}
export async function once(
    db: PoolConnection,
    owner: string,
    operation: string,
    body: unknown,
    apply: () => Promise<object>,
) {
    const sum = contentHash(body)
    const [prior] = await rows(db, 'SELECT digest,receipt FROM aye_todo_receipts WHERE owner_id=? AND operation=?', [
        owner,
        operation,
    ])
    if (prior) {
        if (prior.digest !== sum) throw new ApiError(409, '此操作编号已使用。', 'operation_reused')
        return typeof prior.receipt === 'string' ? JSON.parse(prior.receipt) : prior.receipt
    }
    const receipt = { operation, ...(await apply()) }
    await db.execute('INSERT INTO aye_todo_receipts(owner_id,operation,digest,receipt) VALUES(?,?,?,?)', [
        owner,
        operation,
        sum,
        JSON.stringify(receipt),
    ])
    return receipt
}

// Preserve independent edits. A field changed differently on both devices needs a decision.
export function mergeFields(
    base: Record<string, unknown>,
    current: Record<string, unknown>,
    edit: Record<string, unknown>,
) {
    const merged = { ...edit }
    for (const key of ['title', 'description', 'dueDate', 'plan', 'completed', 'archived']) {
        if (!(key in edit)) continue
        const old = base[key] ?? null,
            local = edit[key] ?? null,
            remote = current[key] ?? null
        if (isDeepStrictEqual(old, local)) merged[key] = current[key] ?? (key === 'description' ? '' : null)
        else if (!isDeepStrictEqual(remote, old) && !isDeepStrictEqual(local, remote)) return
    }
    return merged
}
