import Fastify, { type FastifyRequest } from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import { randomUUID } from 'node:crypto'
import { z, ZodError } from 'zod'
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'
import { registerAdminRoutes } from './admin.js'
import { audit, rows, transaction, verifySchema } from './db.js'
import { ApiError, digest, hashPassword, matches, password, secret, username } from './security.js'

import { avatarPng, profileInput } from './profile.js'
import { registerProjectTodoRoutes } from './project-todos.js'
import { registerHabitRoutes } from './habits.js'
import { registerNotesRoutes } from './notes.js'

interface Identity extends RowDataPacket {
  id: string
  username: string
  nickname: string
  role: 'member' | 'admin'
}

const credentials = z.object({ username, password }).strict()
const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }
function token(req: FastifyRequest) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')
  if (!match) throw new ApiError(401, '请重新登录')
  return digest(match[1])
}
function webOrigins() {
  return z
    .array(
      z.url().refine((value) => {
        const url = new URL(value)
        return ['https:', 'http:'].includes(url.protocol) && value === url.origin
      }),
    )
    .parse(
      (process.env.AYE_WEB_ORIGINS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
}

export async function buildApp(db: Pool) {
  const app = Fastify({
    bodyLimit: 16384,
    requestTimeout: 15000,
    logger: false,
    trustProxy: process.env.TRUST_LOCAL_PROXY === 'true' ? '127.0.0.1' : false,
  })
  const origins = webOrigins()
  if (origins.length)
    await app.register(cors, {
      origin: origins,
      methods: ['GET', 'POST', 'PATCH'],
      allowedHeaders: ['Authorization', 'Content-Type'],
    })
  await app.register(rateLimit, { max: 180, timeWindow: '1 minute' })
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
  })
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: err.message })
    if (err instanceof ZodError) return reply.code(400).send({ error: '输入格式不正确' })
    const code = (err as { statusCode?: number }).statusCode
    if (code && code >= 400 && code < 500)
      return reply.code(code).send({ error: code === 429 ? '请求过于频繁，请稍后再试' : '请求无效' })
    console.error('Request failed', req.id, (err as { code?: string }).code ?? 'internal')
    reply.code(503).send({ error: '服务暂不可用' })
  })
  async function actor(req: FastifyRequest, admin = false) {
    const [u] = await rows<Identity>(
      db,
      `SELECT u.id,u.username,u.nickname,u.role FROM aye_sessions s JOIN aye_users u ON u.id=s.user_id WHERE s.digest=? AND s.expires_at>UTC_TIMESTAMP() AND u.enabled=1`,
      [token(req)],
    )
    if (!u) throw new ApiError(401, '登录已失效')
    if (admin && u.role !== 'admin') throw new ApiError(403, '需要管理员权限')
    return u
  }
  async function identityWithAvatar(connection: Pool | PoolConnection, identity: Identity) {
    const [avatar] = await rows(connection, 'SELECT image FROM aye_user_avatars WHERE user_id=?', [
      identity.id,
    ])
    return { ...identity, avatar: avatar?.image ?? null }
  }
  // 与登录、停用和密码重置按相同顺序加锁：用户在先，会话在后。
  async function writeActor(c: PoolConnection, req: FastifyRequest, admin = false) {
    const digest = token(req)
    const [session] = await rows(c, 'SELECT user_id FROM aye_sessions WHERE digest=?', [digest])
    if (!session) throw new ApiError(401, '登录已失效')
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
    if (!user || !active) throw new ApiError(401, '登录已失效')
    if (admin && user.role !== 'admin') throw new ApiError(403, '需要管理员权限')
    return user
  }
  const prefix = '/api/v1'
  const health = async () => {
    await verifySchema(db)
    return { service: 'aye', apiVersion: 1, status: 'ready' }
  }
  app.get('/health', health)
  app.get(`${prefix}/health`, health)
  app.post(`${prefix}/register`, authLimit, async (req) => {
    const data = credentials.extend({ invite: z.string().trim().length(43) }).parse(req.body)
    const hash = await hashPassword(data.password)
    return transaction(db, async (c) => {
      const [i] = await rows(
        c,
        'SELECT id FROM aye_invites WHERE digest=? AND revoked=0 AND redeemed_by IS NULL AND expires_at>UTC_TIMESTAMP() FOR UPDATE',
        [digest(data.invite)],
      )
      if (!i) throw new ApiError(400, '注册码无效或已使用')
      const id = randomUUID()
      try {
        await c.execute('INSERT INTO aye_users(id,username,nickname,password_hash) VALUES(?,?,?,?)', [
          id,
          data.username,
          data.username,
          hash,
        ])
      } catch (e) {
        if ((e as { code: string }).code === 'ER_DUP_ENTRY') throw new ApiError(409, '用户名不可用')
        throw e
      }
      await c.execute('INSERT INTO aye_workspaces(id,owner_id) VALUES(?,?)', [randomUUID(), id])
      await c.execute('UPDATE aye_invites SET redeemed_by=? WHERE id=?', [id, i.id])
      await audit(c, id, 'invite.redeem', i.id)
      return { ok: true }
    })
  })
  const dummy = await hashPassword(secret())
  app.post(`${prefix}/login`, authLimit, async (req) => {
    const data = credentials
      .extend({ device: z.string().trim().min(1).max(80), version: z.string().max(32) })
      .parse(req.body)
    const [u] = await rows(db, 'SELECT id,password_hash FROM aye_users WHERE username=?', [data.username])
    if (!(await matches(data.password, u?.password_hash ?? dummy)) || !u)
      throw new ApiError(401, '账号或密码不正确')
    return transaction(db, async (c) => {
      const [user] = await rows<Identity>(
        c,
        'SELECT id,username,nickname,role FROM aye_users WHERE id=? AND password_hash=? AND enabled=1 FOR UPDATE',
        [u.id, u.password_hash],
      )
      if (!user) throw new ApiError(401, '账号不可用')
      const token = secret()
      await c.execute(
        'INSERT INTO aye_sessions(digest,user_id,device,client_version,expires_at) VALUES(?,?,?,?,UTC_TIMESTAMP()+INTERVAL 1 DAY)',
        [digest(token), u.id, data.device, data.version],
      )
      await c.execute('UPDATE aye_users SET last_login=UTC_TIMESTAMP() WHERE id=?', [u.id])
      await audit(c, u.id, 'auth.login', u.id)
      return { token, user: await identityWithAvatar(c, user) }
    })
  })
  app.post(`${prefix}/logout`, async (req) => {
    await db.execute('DELETE FROM aye_sessions WHERE digest=?', [token(req)])
    return { ok: true }
  })
  app.get(`${prefix}/me`, async (req) => ({ user: await identityWithAvatar(db, await actor(req)) }))
  app.patch(`${prefix}/me`, { bodyLimit: 42000 }, async (req) => {
    token(req)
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
  registerProjectTodoRoutes(app, db, prefix, actor, writeActor)
  registerHabitRoutes(app, db, prefix, actor, writeActor)
  registerNotesRoutes(app, db, prefix, actor, writeActor)
  registerAdminRoutes(
    app,
    db,
    prefix,
    (req) => actor(req, true),
    (c, req) => writeActor(c, req, true),
  )
  return app
}
