import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from '../dist/app.js'
import { digest, hashPassword, secret } from '../dist/security.js'

const webOrigin = 'https://workbench.example.test'

test('same-origin sessions require the active cookie and its matching handle, and can be revoked', async (t) => {
    const password = secret()
    const passwordHash = await hashPassword(password)
    const user = { id: 'one', username: 'reader', nickname: 'Reader', role: 'member' }
    let session
    let renewals = 0
    const execute = async (sql, [key]) => {
        if (sql.startsWith('SELECT id,password_hash')) return [[{ id: user.id, password_hash: passwordHash }]]
        if (sql.startsWith('SELECT id,username')) return [[user]]
        if (sql.startsWith('INSERT INTO aye_sessions')) session = key
        if (sql.startsWith('SELECT image')) return [[]]
        if (sql.includes('FROM aye_sessions s JOIN')) return [session === key ? [user] : []]
        if (sql.startsWith('UPDATE aye_sessions ')) {
            assert.equal(key, session)
            renewals++
        }
        if (sql.startsWith('DELETE FROM aye_sessions') && key === session) session = undefined
        return [{}]
    }
    const noop = () => {}
    const app = await buildApp({
        execute,
        getConnection: async () => ({
            execute,
            beginTransaction: noop,
            commit: noop,
            rollback: noop,
            release: noop,
        }),
    })
    t.after(() => app.close())
    const login = (site) =>
        app.inject({
            method: 'POST',
            url: '/api/v1/login',
            headers: { 'sec-fetch-site': site, 'x-aye-session': 'cookie' },
            payload: { username: user.username, password, device: 'browser', version: 'test' },
        })
    const other = await login('cross-site')
    assert.equal(other.headers['set-cookie'], undefined)
    assert.equal(digest(other.json().token), session)
    const response = await login('same-origin')
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().token, undefined)
    const cookie = response.headers['set-cookie']
    assert.match(cookie, /^__Host-aye-session=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000$/)
    const headers = {
        'sec-fetch-site': 'same-origin',
        cookie: cookie.split(';')[0],
        authorization: `Aye ${response.json().browserSession}`,
    }
    const me = (overrides) => app.inject({ url: '/api/v1/me', headers: { ...headers, ...overrides } })
    assert.equal((await me({ authorization: '' })).statusCode, 401)
    assert.equal((await me({ cookie: '' })).statusCode, 401)
    assert.equal((await me({ authorization: `Aye ${'0'.repeat(64)}` })).statusCode, 401)
    assert.equal((await me({ 'sec-fetch-site': 'cross-site' })).statusCode, 401)
    assert.equal((await me({ 'x-aye-activity': 'background' })).statusCode, 200)
    assert.equal((await me()).statusCode, 200)
    assert.equal(renewals, 0)
    assert.equal((await me({ 'x-aye-activity': 'active' })).statusCode, 200)
    assert.equal(renewals, 1)
    const logout = await app.inject({ method: 'POST', url: '/api/v1/logout', headers })
    assert.equal(logout.statusCode, 200)
    assert.match(logout.headers['set-cookie'], /Max-Age=0/)
    assert.equal((await me()).statusCode, 401)
})

test('connection probe exposes readiness and permits only configured web origins', async (t) => {
    const before = process.env.AYE_WEB_ORIGINS
    process.env.AYE_WEB_ORIGINS = webOrigin
    t.after(() => {
        if (before === undefined) delete process.env.AYE_WEB_ORIGINS
        else process.env.AYE_WEB_ORIGINS = before
    })
    let missingTable = false
    const app = await buildApp({
        async query(sql) {
            if (missingTable && sql.includes('aye_user_avatars'))
                throw Object.assign(new Error(), { code: 'ER_NO_SUCH_TABLE' })
        },
    })
    t.after(() => app.close())
    const url = '/api/v1/health'
    const ready = await app.inject({ url, headers: { origin: webOrigin } })
    assert.deepEqual(ready.json(), { service: 'aye', apiVersion: 1, status: 'ready' })
    assert.equal(ready.headers['access-control-allow-origin'], webOrigin)
    assert.equal(ready.headers['cache-control'], 'no-store')
    const preflight = await app.inject({
        method: 'OPTIONS',
        url: '/api/v1/me',
        headers: {
            origin: webOrigin,
            'access-control-request-method': 'PATCH',
            'access-control-request-headers': 'Authorization, Content-Type, X-Aye-Activity',
        },
    })
    assert.equal(preflight.statusCode, 204)
    assert.match(preflight.headers['access-control-allow-headers'], /Authorization/i)
    assert.match(preflight.headers['access-control-allow-headers'], /X-Aye-Activity/i)
    const other = await app.inject({ url, headers: { origin: 'https://other.example.test' } })
    assert.equal(other.headers['access-control-allow-origin'], undefined)
    missingTable = true
    assert.equal((await app.inject(url)).statusCode, 503)
})

test('trusted local proxy keeps per-client login limits separate', async (t) => {
    const before = process.env.TRUST_LOCAL_PROXY
    process.env.TRUST_LOCAL_PROXY = 'true'
    t.after(() => {
        if (before === undefined) delete process.env.TRUST_LOCAL_PROXY
        else process.env.TRUST_LOCAL_PROXY = before
    })
    const app = await buildApp({})
    t.after(() => app.close())
    const login = (address) =>
        app.inject({
            method: 'POST',
            url: '/api/v1/login',
            remoteAddress: '127.0.0.1',
            headers: { 'x-forwarded-for': address },
            payload: {},
        })
    for (let i = 0; i < 10; i++) assert.equal((await login('192.0.2.1')).statusCode, 400)
    assert.equal((await login('192.0.2.1')).statusCode, 429)
    assert.equal((await login('192.0.2.2')).statusCode, 400)
})

test('profile mutations re-check the active session under lock before updating', async (t) => {
    const queries = []
    const app = await buildApp({
        getConnection: async () => ({
            beginTransaction: async () => {},
            rollback: async () => {},
            release() {},
            execute: async (sql) => {
                queries.push(sql)
                if (sql.startsWith('SELECT user_id')) return [[{ user_id: 'member' }]]
                if (sql.startsWith('SELECT id')) return [[{ id: 'member', role: 'member' }]]
                if (sql.startsWith('SELECT digest')) return [[]]
                throw new Error('unexpected database mutation')
            },
        }),
    })
    t.after(() => app.close())
    const result = await app.inject({
        method: 'PATCH',
        url: '/api/v1/me',
        payload: { nickname: '读者' },
        headers: { authorization: `Bearer ${'a'.repeat(43)}` },
    })
    assert.equal(result.statusCode, 401)
    assert.match(queries[1], /aye_users.*FOR UPDATE/)
    assert.match(queries[2], /aye_sessions.*FOR UPDATE/)
    assert.equal(queries.length, 3)
})
