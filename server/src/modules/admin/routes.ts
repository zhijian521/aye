import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection } from 'mysql2/promise'
import { z } from 'zod'
import { lifetimeDays, validSession, type AccessControl } from '../account/access.js'

import { audit, rows, transaction } from '../../db.js'
import { ApiError, digest, secret } from '../../security.js'

import { overview, inviteStatus, expiring, auditSelect } from './overview.js'

const pageSchema = z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    search: z.string().trim().max(80).default(''),
})
const sessionFilters = pageSchema.extend({ match: z.literal('exact').optional() })
const dateFilters = { from: z.iso.date().optional(), to: z.iso.date().optional() }
const userFilters = pageSchema.extend({
    ...dateFilters,
    status: z.enum(['enabled', 'disabled', 'today']).optional(),
    batch: z.string().trim().min(1).max(80).optional(),
})
const codeFilters = pageSchema.extend({
    status: z.enum(['available', 'used', 'revoked', 'expired', 'expiring']).optional(),
    batch: z.string().trim().min(1).max(80).optional(),
})
const auditQuerySchema = pageSchema.extend({
    ...dateFilters,
    action: z
        .enum([
            'auth.login',
            'invite.create',
            'invite.redeem',
            'invite.revoke',
            'user.edit',
            'user.enable',
            'user.disable',
            'user.revoke',
            'user.revokeSession',
        ])
        .optional(),
})
const pageSize = 20
function period(column: string, filters: { from?: string; to?: string }, params: string[]) {
    if (filters.from && filters.to && filters.from > filters.to)
        throw new ApiError(400, '日期范围无效', 'invalid_input')
    let sql = ''
    if (filters.from) {
        sql += ' AND ' + column + '>=?'
        params.push(filters.from)
    }
    if (filters.to) {
        sql += ' AND ' + column + '<DATE_ADD(?,INTERVAL 1 DAY)'
        params.push(filters.to)
    }
    return sql
}
async function readPage(db: Pool, sql: string, params: string[], page: number) {
    const offset = (page - 1) * pageSize
    const records = await rows(db, `${sql} LIMIT ${pageSize + 1} OFFSET ${offset}`, params)
    const more = records.length > pageSize
    // MySQL 5.7 has no window functions. The final nonempty page already gives an exact count.
    const total =
        more || (page > 1 && !records.length)
            ? (await rows(db, `SELECT COUNT(*) AS amount FROM (${sql}) filtered`, params))[0].amount
            : offset + records.length
    return {
        items: records.slice(0, pageSize),
        more,
        total,
        pageSize,
        filtersApplied: true,
    }
}

const handle = "SHA2(CONCAT('aye-admin-session:',s.digest),256)"
type WriteScope = 'users' | 'invites' | 'sessions'
type Options = {
    db: Pool
    access: AccessControl
    announcement: string
    adminWrites: Record<string, WriteScope[]>
    activity: () => {
        startedAt: string
        requests: number
        errors: number
        meanMs: number | null
        loginFailures: number
        sync: Record<string, { requests: number; failed: number }>
        incidents: { at: string; kind: string; status: number }[]
    }
}
export const adminRoutes: FastifyPluginAsync<Options> = async (
    app,
    { db, access, activity, adminWrites, announcement },
) => {
    const requireAdmin = (req: Parameters<AccessControl['actor']>[0]) => access.actor(req, true)
    const scopes = (id: string): WriteScope[] =>
        Object.keys(adminWrites).length ? (adminWrites[id] ?? []) : ['users', 'invites', 'sessions']
    const requireWriteAdmin = async (
        c: PoolConnection,
        req: Parameters<AccessControl['actor']>[0],
        scope: WriteScope,
    ) => {
        const operator = await access.writeActor(c, req, true)
        if (!scopes(operator.id).includes(scope)) throw new ApiError(403, '当前管理员没有此操作权限', 'forbidden')
    }
    app.get('/admin/overview', async (req) => {
        const user = await requireAdmin(req)
        return { ...(await overview(db)), activity: activity(), announcement, permissions: scopes(user.id) }
    })
    app.get('/admin/users', async (req) => {
        const actor = await requireAdmin(req)
        const filter = userFilters.parse(req.query)
        const q = '%' + filter.search + '%'
        const params = [q, q, q]
        let sql = `SELECT u.id,u.username,u.nickname,u.role,u.enabled,u.note,u.last_login,u.created_at,i.batch,av.image AS avatar,
     (SELECT COUNT(*) FROM aye_sessions s WHERE s.user_id=u.id AND ${validSession}) AS sessions
     FROM aye_users u LEFT JOIN aye_user_avatars av ON av.user_id=u.id LEFT JOIN aye_invites i ON i.redeemed_by=u.id
     WHERE (u.username LIKE ? OR u.nickname LIKE ? OR i.batch LIKE ?)`
        if (filter.status === 'today')
            sql +=
                " AND EXISTS(SELECT 1 FROM aye_audit a WHERE a.actor_id=u.id AND a.action='auth.login' AND a.created_at>=CURRENT_DATE)"
        else if (filter.status) {
            sql += ' AND u.enabled=?'
            params.push(filter.status === 'enabled' ? '1' : '0')
        }
        if (filter.batch) {
            sql += ' AND i.batch=?'
            params.push(filter.batch)
        }
        sql += period('u.created_at', filter, params)
        return {
            ...(await readPage(db, sql + ' ORDER BY u.created_at DESC,u.id', params, filter.page)),
            permissions: scopes(actor.id),
        }
    })
    app.get('/admin/invites', async (req) => {
        const actor = await requireAdmin(req)
        const { page, search, status, batch } = codeFilters.parse(req.query)
        const params = ['%' + search + '%']
        let sql = `SELECT i.id,i.suffix,i.batch,i.expires_at,u.username AS redeemed_by,${inviteStatus} AS status
       FROM aye_invites i LEFT JOIN aye_users u ON u.id=i.redeemed_by WHERE i.batch LIKE ?`
        if (status === 'expiring') sql += ' AND ' + expiring
        else if (status) {
            sql += ' AND (' + inviteStatus + ')=?'
            params.push(status)
        }
        if (batch) {
            sql += ' AND i.batch=?'
            params.push(batch)
        }
        return {
            ...(await readPage(
                db,
                sql + (status === 'expiring' ? ' ORDER BY i.expires_at,i.id' : ' ORDER BY i.created_at DESC,i.id'),
                params,
                page,
            )),
            permissions: scopes(actor.id),
        }
    })
    app.get('/admin/batches', async (req) => {
        const actor = await requireAdmin(req)
        const { page, search } = pageSchema.parse(req.query)
        const result = await readPage(
            db,
            `SELECT i.batch AS id,i.batch, COUNT(*) AS issued,COUNT(i.redeemed_by) AS used,
    COUNT(IF((${inviteStatus})='available',1,NULL)) AS available
    FROM aye_invites i WHERE i.batch LIKE ? GROUP BY i.batch ORDER BY MAX(i.created_at) DESC,i.batch`,
            ['%' + search + '%'],
            page,
        )
        return { ...result, permissions: scopes(actor.id) }
    })
    app.get('/admin/workspaces', async (req) => {
        await requireAdmin(req)
        const { page, search } = pageSchema.parse(req.query)
        return readPage(
            db,
            `SELECT w.id,u.username,w.created_at,u.last_login,
     (SELECT COUNT(*) FROM aye_sessions s WHERE s.user_id=u.id AND ${validSession}) AS sessions,
     (SELECT client_version FROM aye_sessions s WHERE s.user_id=u.id AND ${validSession} ORDER BY s.created_at DESC,s.digest LIMIT 1) AS client_version
     FROM aye_workspaces w JOIN aye_users u ON u.id=w.owner_id WHERE u.username LIKE ? ORDER BY w.created_at DESC,w.id`,
            ['%' + search + '%'],
            page,
        )
    })
    app.get('/admin/sessions', async (req) => {
        const actor = await requireAdmin(req)
        const { page, search, match } = sessionFilters.parse(req.query)
        const exact = match === 'exact' && !!search
        return {
            ...(await readPage(
                db,
                `SELECT ${handle} AS id,u.id AS user_id,u.username,u.role,s.device,s.client_version,s.created_at,
    LEAST(s.expires_at,s.created_at+INTERVAL ${lifetimeDays} DAY) AS expires_at
    FROM aye_sessions s JOIN aye_users u ON u.id=s.user_id WHERE ${validSession} AND u.username ${exact ? '=' : 'LIKE'} ? ORDER BY s.created_at DESC,s.digest`,
                [exact ? search : '%' + search + '%'],
                page,
            )),
            permissions: scopes(actor.id),
        }
    })
    app.post('/admin/revoke-session', async (req) => {
        const actor = await requireAdmin(req)
        const { id, userId } = z
            .object({ id: z.string().regex(/^[a-f0-9]{64}$/), userId: z.uuid() })
            .strict()
            .parse(req.body)
        return transaction(db, async (c) => {
            await requireWriteAdmin(c, req, 'sessions')
            const [owner] = await rows(c, 'SELECT role FROM aye_users WHERE id=? FOR UPDATE', [userId])
            if (!owner || owner.role !== 'member')
                throw new ApiError(403, '管理员账户仅限服务器维护', 'admin_server_only')
            const [result] = await c.execute(
                `DELETE s FROM aye_sessions s WHERE s.user_id=? AND ${validSession} AND ${handle}=?`,
                [userId, id],
            )
            if (!('affectedRows' in result) || result.affectedRows !== 1)
                throw new ApiError(409, '会话已失效', 'invalid_request')
            await audit(c, actor.id, 'user.revokeSession', userId)
            return { ok: true }
        })
    })
    app.get('/admin/audit', async (req) => {
        await requireAdmin(req)
        const filters = auditQuerySchema.parse(req.query)
        const { page, search, action } = filters
        const params = action ? ['%' + search + '%', action] : ['%' + search + '%']
        const sql =
            auditSelect +
            ' WHERE u.username LIKE ?' +
            (action ? ' AND a.action = ?' : '') +
            period('a.created_at', filters, params)
        return {
            ...(await readPage(db, sql + ' ORDER BY a.id DESC', params, page)),
            appliedAction: action ?? null,
        }
    })
    app.post('/admin/invites', async (req) => {
        const user = await requireAdmin(req)
        const { count, days, batch } = z
            .object({
                count: z.number().int().min(1).max(50),
                days: z.number().int().min(1).max(90),
                batch: z.string().trim().min(1).max(80),
            })
            .strict()
            .parse(req.body)
        return transaction(db, async (c) => {
            await requireWriteAdmin(c, req, 'invites')
            const codes: string[] = []
            for (let n = 0; n < count; n++) {
                const code = secret()
                const id = randomUUID()
                await c.execute(
                    'INSERT INTO aye_invites(id,digest,suffix,batch,issuer,expires_at) VALUES(?,?,?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL ? DAY))',
                    [id, digest(code), code.slice(-6), batch, user.id, days],
                )
                await audit(c, user.id, 'invite.create', id)
                codes.push(code)
            }
            return { codes }
        })
    })
    app.post('/admin/revoke-invite', async (req) => {
        const u = await requireAdmin(req)
        const { id } = z.object({ id: z.uuid() }).strict().parse(req.body)
        return transaction(db, async (c) => {
            await requireWriteAdmin(c, req, 'invites')
            const [i] = await rows(
                c,
                'SELECT id FROM aye_invites WHERE id=? AND redeemed_by IS NULL AND revoked=0 AND expires_at>UTC_TIMESTAMP() FOR UPDATE',
                [id],
            )
            if (!i) throw new ApiError(409, '注册码当前不可撤销', 'invite_not_revocable')
            await c.execute('UPDATE aye_invites SET revoked=1 WHERE id=?', [id])
            await audit(c, u.id, 'invite.revoke', id)
            return { ok: true }
        })
    })
    app.post('/admin/update-user', async (req) => {
        const admin = await requireAdmin(req)
        const op = z
            .discriminatedUnion('action', [
                z
                    .object({
                        action: z.literal('edit'),
                        id: z.uuid(),
                        nickname: z.string().trim().min(1).max(80),
                        note: z.string().max(240),
                    })
                    .strict(),
                z.object({ action: z.enum(['disable', 'enable', 'revoke']), id: z.uuid() }).strict(),
            ])
            .parse(req.body)
        return transaction(db, async (c) => {
            await requireWriteAdmin(c, req, op.action === 'revoke' ? 'sessions' : 'users')
            const [target] = await rows(c, 'SELECT role FROM aye_users WHERE id=? FOR UPDATE', [op.id])
            if (!target) throw new ApiError(404, '用户不存在', 'user_not_found')
            if (target.role === 'admin') throw new ApiError(403, '管理员账户仅限服务器维护', 'admin_server_only')
            if (op.action === 'edit')
                await c.execute('UPDATE aye_users SET nickname=?,note=? WHERE id=?', [op.nickname, op.note, op.id])
            else if (op.action !== 'revoke')
                await c.execute('UPDATE aye_users SET enabled=? WHERE id=?', [op.action === 'enable', op.id])
            if (op.action === 'disable' || op.action === 'revoke')
                await c.execute('DELETE FROM aye_sessions WHERE user_id=?', [op.id])
            await audit(c, admin.id, `user.${op.action}`, op.id)
            return { ok: true }
        })
    })
}
