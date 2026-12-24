import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool, PoolConnection } from 'mysql2/promise'
import { z } from 'zod'
import { audit, rows, transaction } from '../../db.js'
import { ApiError, digest, hashPassword, matches, password, secret, username } from '../../security.js'
import {
    browserSessionId,
    idleDays,
    lifetimeDays,
    sessionCookie,
    sessionDigest,
    type AccessControl,
    type Identity,
} from './access.js'
import { avatarPng, profileInput } from './profile.js'

const credentials = z.object({ username, password }).strict()
const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }

async function identityWithAvatar(connection: Pool | PoolConnection, identity: Identity) {
    const [avatar] = await rows(connection, 'SELECT image FROM aye_user_avatars WHERE user_id=?', [identity.id])
    return { ...identity, avatar: avatar?.image ?? null }
}

export const accountRoutes: FastifyPluginAsync<{
    db: Pool
    access: AccessControl
    announcement: string
}> = async (app, { db, access, announcement }) => {
    const { actor, writeActor } = access
    const notice = announcement ? { announcement } : {}
    app.post('/register', authLimit, async (req) => {
        const data = credentials.extend({ invite: z.string().trim().length(43) }).parse(req.body)
        const hash = await hashPassword(data.password)
        return transaction(db, async (c) => {
            const [i] = await rows(
                c,
                'SELECT id FROM aye_invites WHERE digest=? AND revoked=0 AND redeemed_by IS NULL AND expires_at>UTC_TIMESTAMP() FOR UPDATE',
                [digest(data.invite)],
            )
            if (!i) throw new ApiError(400, '注册码无效或已使用', 'invite_invalid')
            const id = randomUUID()
            try {
                await c.execute('INSERT INTO aye_users(id,username,nickname,password_hash) VALUES(?,?,?,?)', [
                    id,
                    data.username,
                    data.username,
                    hash,
                ])
            } catch (e) {
                if ((e as { code: string }).code === 'ER_DUP_ENTRY')
                    throw new ApiError(409, '用户名不可用', 'username_unavailable')
                throw e
            }
            await c.execute('INSERT INTO aye_workspaces(id,owner_id) VALUES(?,?)', [randomUUID(), id])
            await c.execute('UPDATE aye_invites SET redeemed_by=? WHERE id=?', [id, i.id])
            await audit(c, id, 'invite.redeem', i.id)
            return { ok: true }
        })
    })
    const dummy = await hashPassword(secret())
    app.post('/login', authLimit, async (req, reply) => {
        const data = credentials
            .extend({ device: z.string().trim().min(1).max(80), version: z.string().max(32) })
            .parse(req.body)
        const [u] = await rows(db, 'SELECT id,password_hash FROM aye_users WHERE username=?', [data.username])
        if (!(await matches(data.password, u?.password_hash ?? dummy)) || !u)
            throw new ApiError(401, '账号或密码不正确', 'invalid_credentials')
        const session = await transaction(db, async (c) => {
            const [user] = await rows<Identity>(
                c,
                'SELECT id,username,nickname,role FROM aye_users WHERE id=? AND password_hash=? AND enabled=1 FOR UPDATE',
                [u.id, u.password_hash],
            )
            if (!user) throw new ApiError(401, '账号不可用', 'account_unavailable')
            const token = secret()
            await c.execute(
                `INSERT INTO aye_sessions(digest,user_id,device,client_version,created_at,expires_at)
         VALUES(?,?,?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP()+INTERVAL ${idleDays} DAY)`,
                [digest(token), u.id, data.device, data.version],
            )
            await c.execute('UPDATE aye_users SET last_login=UTC_TIMESTAMP() WHERE id=?', [u.id])
            await audit(c, u.id, 'auth.login', u.id)
            return { token, user: await identityWithAvatar(c, user) }
        })
        if (req.headers['x-aye-session'] === 'cookie' && req.headers['sec-fetch-site'] === 'same-origin') {
            reply.header(
                'Set-Cookie',
                `${sessionCookie}=${session.token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${lifetimeDays * 86400}`,
            )
            return { ...notice, user: session.user, browserSession: browserSessionId(session.token), rolling: true }
        }
        return { ...notice, ...session, rolling: true }
    })
    app.post('/logout', async (req, reply) => {
        await db.execute('DELETE FROM aye_sessions WHERE digest=?', [sessionDigest(req)])
        if (req.headers.authorization?.startsWith('Aye '))
            reply.header('Set-Cookie', `${sessionCookie}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`)
        return { ok: true }
    })
    app.get('/me', async (req) => ({ ...notice, user: await identityWithAvatar(db, await actor(req)) }))
    app.patch('/me', { bodyLimit: 42000 }, async (req) => {
        sessionDigest(req)
        return transaction(db, async (c) => {
            const me = await writeActor(c, req)
            const { nickname, avatarRgb } = profileInput.parse(req.body)
            await c.execute('UPDATE aye_users SET nickname=? WHERE id=?', [nickname, me.id])
            if (avatarRgb === null) await c.execute('DELETE FROM aye_user_avatars WHERE user_id=?', [me.id])
            else if (avatarRgb !== undefined) {
                const image = avatarPng(avatarRgb)
                await c.execute(
                    'INSERT INTO aye_user_avatars(user_id,image) VALUES(?,?) ON DUPLICATE KEY UPDATE image=?',
                    [me.id, image, image],
                )
            }
            return { user: await identityWithAvatar(c, { ...me, nickname }) }
        })
    })
}
