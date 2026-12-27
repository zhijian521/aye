import { z } from 'zod'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection } from 'mysql2/promise'
import { rows, transaction } from '../../db.js'
import { ApiError, digest } from '../../security.js'
import type { AccessControl } from '../account/access.js'
import { pull, send, recordKey, type Change } from './schema.js'
import { check, dependencies, invalid } from './check.js'

const limit = 4 * 1024 * 1024
const hash = (c: Change) => digest(recordKey(c.kind, c.id))
async function head(db: Pool | PoolConnection, owner: string) {
    const [row] = await rows(db, 'SELECT MAX(seq) AS latest FROM aye_fantasy_changes WHERE owner_id=?', [owner])
    return Number(row.latest ?? 0)
}

async function read(db: Pool, owner: string, input: unknown) {
    const { since, through } = pull.parse(input).pull
    const latest = await head(db, owner)
    const end = through ?? latest
    if (since > end || end > latest) return { status: 'reset', latest }
    if (since === end) return { status: 'ready', through: end, groups: [] }
    // 先分页取大小，再取整笔操作。不可在出售与出库间截断，不能把后续写入混进同一轮。
    const sizes = await rows(
        db,
        'SELECT seq,OCTET_LENGTH(payload) AS bytes FROM aye_fantasy_changes WHERE owner_id=? AND seq>? AND seq<=? ORDER BY seq LIMIT 64',
        [owner, since, end],
    )
    let bytes = 0,
        last = since
    for (const row of sizes) {
        if (last > since && bytes + Number(row.bytes) > limit) break
        bytes += Number(row.bytes)
        last = row.seq
    }
    if (last === since) return { status: 'reset', latest }
    const selected = await rows(
        db,
        'SELECT seq,operation,payload FROM aye_fantasy_changes WHERE owner_id=? AND seq>? AND seq<=? ORDER BY seq',
        [owner, since, last],
    )
    return {
        status: 'ready',
        through: end,
        groups: selected.map((row) => ({ seq: row.seq, operation: row.operation, changes: JSON.parse(row.payload) })),
    }
}

// 仅在恢复较早的档案时核对已有历史。普通编辑不扫描成长记录，回退也不读取装备等正文。
async function checkRollback(c: PoolConnection, owner: string, changes: Change[], stored: Change[]) {
    const revisions = new Map<string, number>()
    for (const { kind, id, value } of changes) {
        if (kind === 'profile' && value) revisions.set(id, Number(value.revision))
    }
    if (
        !revisions.size ||
        !stored.some((v) => v.kind === 'profile' && Number(v.value?.revision) > (revisions.get(v.id) ?? Infinity))
    )
        return
    const removed = new Set(changes.filter((v) => v.kind === 'history' && !v.value).map((v) => v.id))
    const history = await rows(
        c,
        `SELECT JSON_EXTRACT(payload,'$.value.draft.id') AS profile_id, JSON_EXTRACT(payload,'$.value.revision') AS revision
         FROM aye_fantasy_records WHERE owner_id=? AND kind='history'`,
        [owner],
    )
    for (const { profile_id, revision } of history) {
        const target = revisions.get(profile_id)
        if (target !== undefined && revision > target && !removed.has(profile_id + ':' + revision)) invalid()
    }
}

async function save(c: PoolConnection, owner: string, input: unknown) {
    const batch = send.parse(input).send
    const { operation, changes, since } = batch
    const signature = digest(JSON.stringify(batch))
    const [prior] = await rows(c, 'SELECT seq,digest FROM aye_fantasy_changes WHERE owner_id=? AND operation=?', [
        owner,
        operation,
    ])
    if (prior) {
        if (prior.digest !== signature) throw new ApiError(409, '请求编号已使用。', 'fantasy_operation_reused')
        return { status: 'saved', seq: prior.seq, operation }
    }
    const latest = await head(c, owner)
    if (since !== latest) return { status: 'conflict', latest }
    if (latest === 0xffffffff) throw new ApiError(409, '同步序号已达上限。', 'fantasy_revision_limit')
    const kinds = dependencies(changes)
    // 修改当前档案只需多取同版历史，避免每次编辑都扫描整个成长记录。
    const keys = changes.map(hash)
    for (const change of changes) {
        if (change.kind === 'profile' && change.value) {
            keys.push(digest(recordKey('history', change.id + ':' + change.value.revision)))
        }
    }
    const marks = (values: string[]) => values.map(() => '?').join(',')
    const query =
        'SELECT seq,payload FROM aye_fantasy_records WHERE owner_id=? AND (record_key IN (' +
        marks(keys) +
        ')' +
        (kinds.length ? ' OR kind IN (' + marks(kinds) + ')' : '') +
        ')'
    const versions = new Map<string, number>()
    const stored = (await rows(c, query, [owner, ...keys, ...kinds])).map((row) => {
        const record: Change = JSON.parse(row.payload)
        versions.set(hash(record), row.seq)
        return record
    })
    if (changes.some((change) => change.base !== (versions.get(hash(change)) ?? 0)))
        return { status: 'conflict', latest }
    if (changes.some((c) => c.kind === 'timer' && c.value && c.value.device !== batch.device))
        throw new ApiError(409, '计时设备已变化。', 'fantasy_inconsistent')
    check(changes, stored)
    await checkRollback(c, owner, changes, stored)
    const seq = latest + 1
    await c.execute('INSERT INTO aye_fantasy_changes(owner_id,seq,operation,digest,payload) VALUES(?,?,?,?,?)', [
        owner,
        seq,
        operation,
        signature,
        JSON.stringify(changes),
    ])
    if (batch.device)
        await c.execute(
            'INSERT INTO aye_fantasy_devices(owner_id,device,seq) VALUES(?,?,?) ON DUPLICATE KEY UPDATE seq=VALUES(seq)',
            [owner, batch.device, seq],
        )
    for (let offset = 0; offset < changes.length; offset += 200) {
        const records = changes.slice(offset, offset + 200)
        const values = records.map(() => '(?,?,?,?,?)').join(',')
        await c.execute(
            'INSERT INTO aye_fantasy_records(owner_id,record_key,kind,seq,payload) VALUES ' +
                values +
                ' ON DUPLICATE KEY UPDATE seq=VALUES(seq), payload=VALUES(payload)',
            records.flatMap((change) => [owner, hash(change), change.kind, seq, JSON.stringify(change)]),
        )
    }
    return { status: 'saved', seq, operation }
}

export const fantasyRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (app, { db, access }) => {
    // 每个连接只发一次信号。到期后重新鉴权，等待期间不持有数据库连接。
    const listeners = new Map<string, Set<(changed: boolean) => void>>()
    app.get('/fantasy/events', async (req, reply) => {
        const { id } = await access.actor(req)
        const { since } = z.strictObject({ since: z.coerce.number().int().min(0).max(0xffffffff) }).parse(req.query)
        const group = listeners.get(id) ?? new Set()
        if (group.size >= 16) throw new ApiError(429, '请稍后再试', 'rate_limited')
        listeners.set(id, group)
        let signal!: (changed: boolean) => void
        const wake = new Promise<boolean>((resolve) => {
            signal = resolve
        })
        group.add(signal)
        const end = () => signal(false)
        const timer = setTimeout(end, 10000)
        reply.raw.once('close', end)
        try {
            const changed = (await head(db, id)) !== since || (await wake)
            return reply
                .header('X-Accel-Buffering', 'no')
                .type('text/event-stream')
                .send(changed ? 'data: 1\n\n' : 'data: 0\n\n')
        } finally {
            clearTimeout(timer)
            reply.raw.off('close', end)
            group.delete(signal)
            if (!group.size) listeners.delete(id)
        }
    })
    app.post('/fantasy/timeline', async (req) => {
        const { id } = await access.actor(req)
        z.strictObject({}).parse(req.body)
        const latest = await head(db, id)
        // 只读取操作时间和序号。相同恢复点去重，固定上界保证同时写入不会混入预览。
        const points = new Map<number, number>()
        const range = ' FROM aye_fantasy_changes WHERE owner_id=? AND seq<=?'
        const recent = await rows(
            db,
            'SELECT seq,UNIX_TIMESTAMP(created_at) AS stamp' + range + ' ORDER BY seq DESC LIMIT 11',
            [id, latest],
        )
        for (const row of recent) points.set(row.seq, Number(row.stamp) * 1000)
        for (const [period, count] of [
            ['%Y-%m-%d', 7],
            ['%x-%v', 4],
            ['%Y-%m', 6],
        ] as const) {
            const results = await rows(
                db,
                'SELECT MAX(seq) AS seq, UNIX_TIMESTAMP(MAX(created_at)) AS stamp' +
                    range +
                    ` GROUP BY DATE_FORMAT(created_at,'${period}') ORDER BY seq DESC LIMIT ${count}`,
                [id, latest],
            )
            for (const row of results) points.set(row.seq, Number(row.stamp) * 1000)
        }
        const devices = await rows(
            db,
            'SELECT d.device,d.seq,UNIX_TIMESTAMP(c.created_at) AS stamp FROM aye_fantasy_devices d JOIN aye_fantasy_changes c ON c.owner_id=d.owner_id AND c.seq=d.seq WHERE d.owner_id=? AND d.seq<=? ORDER BY d.seq DESC LIMIT 32',
            [id, latest],
        )
        return {
            latest,
            points: [...points]
                .filter(([seq]) => seq < latest)
                .sort(([a], [b]) => b - a)
                .map(([seq, at]) => ({ seq, at })),
            devices: devices.map((row) => ({ device: row.device, seq: row.seq, at: Number(row.stamp) * 1000 })),
        }
    })
    app.post('/fantasy/changes', { bodyLimit: limit }, async (req) => {
        if (req.body && typeof req.body === 'object' && 'pull' in req.body) {
            const { id } = await access.actor(req)
            return read(db, id, req.body)
        }
        let owner = ''
        const saved = await transaction(
            db,
            async (c) => {
                const { id } = await access.writeActor(c, req)
                owner = id
                return save(c, id, req.body)
            },
            'READ COMMITTED',
        )
        if (saved.status === 'saved') for (const notify of listeners.get(owner) ?? []) notify(true)
        return saved
    })
}
