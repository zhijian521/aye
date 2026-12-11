import type { FastifyRequest } from 'fastify'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { rows } from '../../db.js'
import { ApiError, digest } from '../../security.js'

export interface Identity extends RowDataPacket {
  id: string
  username: string
  nickname: string
  role: 'member' | 'admin'
}

export function sessionDigest(req: FastifyRequest) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')
  if (!match) throw new ApiError(401, '请重新登录', 'sign_in_required')
  return digest(match[1])
}

export type AccessControl = ReturnType<typeof createAccessControl>

export function createAccessControl(db: Pool) {
  async function actor(req: FastifyRequest, admin = false) {
    const [u] = await rows<Identity>(
      db,
      `SELECT u.id,u.username,u.nickname,u.role FROM aye_sessions s JOIN aye_users u ON u.id=s.user_id WHERE s.digest=? AND s.expires_at>UTC_TIMESTAMP() AND u.enabled=1`,
      [sessionDigest(req)],
    )
    if (!u) throw new ApiError(401, '登录已失效', 'session_expired')
    if (admin && u.role !== 'admin') throw new ApiError(403, '需要管理员权限', 'admin_required')
    return u
  }
  // 与登录、停用和密码重置按相同顺序加锁：用户在先，会话在后。
  async function writeActor(c: PoolConnection, req: FastifyRequest, admin = false) {
    const digest = sessionDigest(req)
    const [session] = await rows(c, 'SELECT user_id FROM aye_sessions WHERE digest=?', [digest])
    if (!session) throw new ApiError(401, '登录已失效', 'session_expired')
    const [user] = await rows<Identity>(
      c,
      'SELECT id,username,nickname,role FROM aye_users WHERE id=? AND enabled=1 FOR UPDATE',
      [session.user_id],
    )
    const [active] = await rows(
      c,
      'SELECT digest FROM aye_sessions WHERE digest=? AND user_id=? AND expires_at>UTC_TIMESTAMP() FOR UPDATE',
      [digest, session.user_id],
    )
    if (!user || !active) throw new ApiError(401, '登录已失效', 'session_expired')
    if (admin && user.role !== 'admin') throw new ApiError(403, '需要管理员权限', 'admin_required')
    return user
  }
  return { actor, writeActor }
}
