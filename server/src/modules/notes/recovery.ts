import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import type { Pool } from 'mysql2/promise'
import { z } from 'zod'
import { rows } from '../../db.js'
import { ApiError, matches } from '../../security.js'
import type { AccessControl } from '../account/access.js'

const recovery = z.strictObject({
    ticket: z.string().regex(/^[A-Za-z0-9_-]{80}$/),
    password: z.string().min(1).max(128),
})
const limits = { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }
const throttled = () => new ApiError(429, '请稍后再试', 'rate_limited')

// Each server-issued wrapping key is escrowed in an authenticated ticket.
// Its owner comes solely from the active session. A ticket never contains a PIN.
export const noteRecoveryRoutes: FastifyPluginAsync<{
    db: Pool
    access: AccessControl
    master?: Buffer
}> = async (app, { db, access, master }) => {
    const attempts = new Map<string, { failed: number[]; until: number }>()
    const busy = new Set<string>()
    const sweep = setInterval(() => {
        const now = Date.now()
        for (const [owner, state] of attempts) {
            if (state.until <= now && state.failed.every((time) => time <= now - 60000)) attempts.delete(owner)
        }
    }, 60000)
    sweep.unref()
    app.addHook('onClose', async () => {
        clearInterval(sweep)
    })
    function secret() {
        if (!master) throw new ApiError(503, '尚未配置笔记恢复密钥', 'note_recovery_disabled')
        return master
    }
    const binding = (owner: string) => Buffer.from('aye:note-recovery:1:' + owner)
    app.post('/notes/recovery/create', limits, async (req) => {
        const { id } = await access.actor(req)
        z.strictObject({}).parse(req.body)
        const key = randomBytes(32)
        const iv = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', secret(), iv)
        cipher.setAAD(binding(id))
        const ticket = Buffer.concat([iv, cipher.update(key), cipher.final(), cipher.getAuthTag()])
        return { ticket: ticket.toString('base64url'), key: key.toString('base64') }
    })
    app.post('/notes/recovery/open', limits, async (req) => {
        const { id } = await access.actor(req)
        const root = secret()
        const input = recovery.parse(req.body)
        const state = attempts.get(id) ?? { failed: [], until: 0 }
        if (busy.has(id) || state.until > Date.now()) throw throttled()
        busy.add(id)
        try {
            const [user] = await rows(db, 'SELECT password_hash FROM aye_users WHERE id=? AND enabled=1', [id])
            if (!user || !(await matches(input.password, user.password_hash))) {
                const now = Date.now()
                state.failed = state.failed.filter((time) => time > now - 60000)
                state.failed.push(now)
                if (state.failed.length >= 3) state.until = now + 60000
                attempts.set(id, state)
                if (state.until > now) throw throttled()
                throw new ApiError(403, '登录密码不正确', 'invalid_credentials')
            }
            // Password verification is asynchronous. Recheck session revocation before releasing a key.
            const [current] = await rows(db, 'SELECT password_hash FROM aye_users WHERE id=? AND enabled=1', [id])
            if (current?.password_hash !== user.password_hash || (await access.actor(req)).id !== id)
                throw new ApiError(401, '登录已失效', 'session_expired')
            attempts.delete(id)
            const ticket = Buffer.from(input.ticket, 'base64url')
            try {
                const cipher = createDecipheriv('aes-256-gcm', root, ticket.subarray(0, 12))
                cipher.setAAD(binding(id))
                cipher.setAuthTag(ticket.subarray(-16))
                const key = Buffer.concat([cipher.update(ticket.subarray(12, -16)), cipher.final()])
                return { key: key.toString('base64') }
            } catch {
                throw new ApiError(403, '无法使用当前账号找回这篇笔记', 'note_recovery_invalid')
            }
        } finally {
            busy.delete(id)
        }
    })
}
