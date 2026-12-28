import Fastify, { LogController, type FastifyServerOptions } from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import type { Pool } from 'mysql2/promise'
import { verifySchema } from './db.js'
import { ApiError } from './security.js'
import { createAccessControl } from './modules/account/access.js'
import { accountRoutes } from './modules/account/routes.js'
import { registerActivity } from './platform/activity.js'
import { adminRoutes } from './modules/admin/routes.js'
import { agentProviderRoutes } from './modules/agent-providers/routes.js'
import { bookmarkRoutes } from './modules/bookmarks/routes.js'
import { homeShortcutRoutes } from './modules/home-shortcuts/routes.js'
import { reminderRoutes } from './modules/reminders/routes.js'
import { fantasyRoutes } from './modules/fantasy/routes.js'
import { habitRoutes } from './modules/habits/routes.js'
import { noteRecoveryRoutes } from './modules/notes/recovery.js'
import { noteRoutes } from './modules/notes/routes.js'
import { projectTodoRoutes } from './modules/project-todos/routes.js'

import { readServerConfig } from './platform/config.js'
import { failureCode, registerRequestLogging, routeName } from './platform/request-logging.js'

export async function buildApp(
    db: Pool,
    {
        config = readServerConfig(),
        logger = false,
    }: {
        config?: ReturnType<typeof readServerConfig>
        logger?: FastifyServerOptions['logger']
    } = {},
) {
    const app = Fastify({
        bodyLimit: 16384,
        requestTimeout: 15000,
        logger,
        logController: new LogController({ disableRequestLogging: true }),
        requestIdHeader: false,
        genReqId: () => randomUUID(),
        trustProxy: config.trustProxy ? '127.0.0.1' : false,
    })
    registerRequestLogging(app)
    const { origins } = config
    if (origins.length)
        await app.register(cors, {
            origin: origins,
            methods: ['GET', 'POST', 'PATCH'],
            allowedHeaders: ['Authorization', 'Content-Type', 'X-Aye-Activity'],
        })
    await app.register(rateLimit, { max: 180, timeWindow: '1 minute' })
    app.addHook('onRequest', async (_req, reply) => {
        reply.header('Cache-Control', 'no-store')
    })
    app.setErrorHandler((err, req, reply) => {
        if (err instanceof ApiError) return reply.code(err.status).send({ error: err.message, code: err.code })
        if (err instanceof ZodError) return reply.code(400).send({ error: '输入格式不正确', code: 'invalid_input' })
        const code = (err as { statusCode?: number }).statusCode
        if (code && code >= 400 && code < 500)
            return reply.code(code).send({
                error: code === 429 ? '请求过于频繁，请稍后再试' : '请求无效',
                code: code === 429 ? 'rate_limited' : code === 413 ? 'payload_too_large' : 'invalid_request',
            })
        req.log.error({ route: routeName(req), failure: failureCode(err) }, 'request failed')
        reply.code(503).send({ error: '服务暂不可用', code: 'service_unavailable' })
    })
    const prefix = '/api/v1'
    const health = async () => {
        await verifySchema(db)
        return { service: 'aye', apiVersion: 1, status: 'ready' }
    }
    app.get('/health', health)
    app.get(`${prefix}/health`, health)
    const options = { prefix, db, access: createAccessControl(db) }
    const activity = registerActivity(app)
    await app.register(accountRoutes, { ...options, announcement: config.announcement })
    await app.register(projectTodoRoutes, options)
    await app.register(habitRoutes, options)
    await app.register(fantasyRoutes, options)
    await app.register(reminderRoutes, options)
    await app.register(noteRoutes, options)
    await app.register(noteRecoveryRoutes, { ...options, master: config.noteRecoveryKey })
    await app.register(bookmarkRoutes, { ...options, bookmarkDnsOverHttps: config.bookmarkDnsOverHttps })
    await app.register(homeShortcutRoutes, options)
    await app.register(agentProviderRoutes, options)
    await app.register(adminRoutes, {
        ...options,
        activity,
        adminWrites: config.adminWrites,
        announcement: config.announcement,
    })
    return app
}
