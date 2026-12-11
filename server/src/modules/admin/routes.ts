import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection } from 'mysql2/promise'
import { z } from 'zod'
import type { AccessControl } from '../account/access.js'

import { audit, rows, transaction } from '../../db.js'
import { ApiError, digest, secret } from '../../security.js'

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  search: z.string().trim().max(80).default(''),
})
const auditQuerySchema = pageSchema.extend({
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
    ])
    .optional(),
})
const pageSize = 25

export const adminRoutes: FastifyPluginAsync<{ db: Pool; access: AccessControl }> = async (
  app,
  { db, access },
) => {
  const requireAdmin = (req: Parameters<AccessControl['actor']>[0]) => access.actor(req, true)
  const requireWriteAdmin = (connection: PoolConnection, req: Parameters<AccessControl['actor']>[0]) =>
    access.writeActor(connection, req, true)
  const lists = {
    users: `SELECT u.id, u.username, u.nickname, u.role, u.enabled, u.note, u.last_login, u.created_at, i.batch
            FROM aye_users u LEFT JOIN aye_invites i ON i.redeemed_by = u.id
            WHERE u.username LIKE ? OR u.nickname LIKE ? OR i.batch LIKE ? ORDER BY u.created_at DESC, u.id`,
    invites: `SELECT i.id, i.suffix, i.batch, i.expires_at, u.username AS redeemed_by,
                CASE WHEN i.redeemed_by IS NOT NULL THEN 'used' WHEN i.revoked THEN 'revoked'
                     WHEN i.expires_at <= UTC_TIMESTAMP() THEN 'expired' ELSE 'available' END AS status
              FROM aye_invites i LEFT JOIN aye_users u ON u.id = i.redeemed_by
              WHERE i.batch LIKE ? ORDER BY i.created_at DESC, i.id`,
    workspaces: `SELECT w.id, u.username, w.created_at, u.last_login,
                   (SELECT COUNT(*) FROM aye_sessions s WHERE s.user_id = u.id AND s.expires_at > UTC_TIMESTAMP()) AS sessions,
                   (SELECT client_version FROM aye_sessions s WHERE s.user_id = u.id AND s.expires_at > UTC_TIMESTAMP() ORDER BY s.created_at DESC, s.digest LIMIT 1) AS client_version
                 FROM aye_workspaces w JOIN aye_users u ON u.id = w.owner_id
                 WHERE u.username LIKE ? ORDER BY w.created_at DESC, w.id`,
  }
  for (const [name, sql] of Object.entries(lists))
    app.get(`/admin/${name}`, async (req) => {
      await requireAdmin(req)
      const { page, search } = pageSchema.parse(req.query)
      const q = `%${search}%`
      const records = await rows(
        db,
        `${sql} LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}`,
        name === 'users' ? [q, q, q] : [q],
      )
      return { items: records.slice(0, pageSize), more: records.length > pageSize }
    })
  app.get('/admin/audit', async (req) => {
    await requireAdmin(req)
    const { page, search, action } = auditQuerySchema.parse(req.query)
    const records = await rows(
      db,
      `SELECT a.id, u.username, a.action, a.target, a.created_at FROM aye_audit a
       JOIN aye_users u ON u.id = a.actor_id WHERE u.username LIKE ?${action ? ' AND a.action = ?' : ''}
       ORDER BY a.id DESC LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}`,
      action ? [`%${search}%`, action] : [`%${search}%`],
    )
    return {
      items: records.slice(0, pageSize),
      more: records.length > pageSize,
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
      await requireWriteAdmin(c, req)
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
      await requireWriteAdmin(c, req)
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
      await requireWriteAdmin(c, req)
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
