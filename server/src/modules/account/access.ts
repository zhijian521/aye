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

export const idleDays = 7
export const lifetimeDays = 30
export const sessionCookie = '__Host-aye-session'

// Each tab must present the handle for its own cookie, even after another tab signs in.
export function browserSessionId(token: string) {
    return digest(`aye-browser:${token}`)
}

export function sessionDigest(req: FastifyRequest) {
    const authorization = req.headers.authorization ?? ''
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization)
    if (match) return digest(match[1])
    if (req.headers['sec-fetch-site'] === 'same-origin' && authorization.startsWith('Aye ')) {
        const cookie = req.headers.cookie?.split(/;\s*/).find((entry) => entry.startsWith(`${sessionCookie}=`))
        const token = cookie?.slice(sessionCookie.length + 1)
        if (token && /^[A-Za-z0-9_-]{43}$/.test(token) && authorization === `Aye ${browserSessionId(token)}`)
            return digest(token)
        throw new ApiError(401, '登录已失效', 'session_expired')
    }
    throw new ApiError(401, '请重新登录', 'sign_in_required')
}

export const validSession = `s.expires_at>UTC_TIMESTAMP() AND s.created_at>UTC_TIMESTAMP()-INTERVAL ${lifetimeDays} DAY`
const deadline = `LEAST(UTC_TIMESTAMP()+INTERVAL ${idleDays} DAY, s.created_at+INTERVAL ${lifetimeDays} DAY)`

async function renew(connection: Pool | PoolConnection, req: FastifyRequest, key: string) {
    if (req.headers['x-aye-activity'] !== 'active') return
    // Re-check under the row lock so a late read cannot revive a revoked or expired session.
    await connection.execute(
        `UPDATE aye_sessions s SET expires_at=${deadline} WHERE s.digest=? AND ${validSession} AND s.expires_at<${deadline}`,
        [key],
    )
}

export type AccessControl = ReturnType<typeof createAccessControl>

export function createAccessControl(db: Pool) {
    async function actor(req: FastifyRequest, admin = false) {
        const key = sessionDigest(req)
        const [u] = await rows<Identity>(
            db,
            `SELECT u.id,u.username,u.nickname,u.role FROM aye_sessions s JOIN aye_users u ON u.id=s.user_id WHERE s.digest=? AND ${validSession} AND u.enabled=1`,
            [key],
        )
        if (!u) throw new ApiError(401, '登录已失效', 'session_expired')
        if (admin && u.role !== 'admin') throw new ApiError(403, '需要管理员权限', 'admin_required')
        await renew(db, req, key)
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
            `SELECT digest FROM aye_sessions s WHERE digest=? AND user_id=? AND ${validSession} FOR UPDATE`,
            [digest, session.user_id],
        )
        if (!user || !active) throw new ApiError(401, '登录已失效', 'session_expired')
        if (admin && user.role !== 'admin') throw new ApiError(403, '需要管理员权限', 'admin_required')
        await renew(c, req, digest)
        return user
    }
    return { actor, writeActor }
}
