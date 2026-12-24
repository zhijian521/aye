import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from '../dist/app.js'

const endpoints = [
    ...['overview', 'sessions', 'batches', 'users', 'invites', 'workspaces', 'audit'].map((path) => ['GET', path]),
    ...['invites', 'revoke-invite', 'update-user', 'revoke-session'].map((path) => ['POST', path]),
]

test('管理读写都必须验证服务端会话和角色', async (t) => {
    let member
    const app = await buildApp({ execute: async () => [member ? [member] : []] })
    t.after(() => app.close())
    for (const [method, path] of endpoints) {
        const url = `/api/v1/admin/${path}${path === 'audit' ? '?action=auth.login' : ''}`
        assert.equal((await app.inject({ method, url })).statusCode, 401)
        const headers = { authorization: `Bearer ${'a'.repeat(43)}` }
        member = undefined
        assert.equal((await app.inject({ method, url, headers })).statusCode, 401)
        member = { id: 'member', username: 'member', nickname: 'member', role: 'member' }
        const result = await app.inject({ method, url, headers })
        assert.equal(result.statusCode, 403)
        assert.equal(result.headers['cache-control'], 'no-store')
    }
})

test('操作日志先按类型与用户名过滤，再分页；无效类型不执行查询', async (t) => {
    const queries = []
    const app = await buildApp({
        execute: async (sql, params) => {
            if (sql.includes('FROM aye_sessions')) return [[{ id: 'operator', role: 'admin' }]]
            if (sql.startsWith('SELECT COUNT(*) AS amount')) return [[{ amount: 41 }]]
            queries.push({ sql, params })
            return [Array.from({ length: 21 }, (_, id) => ({ id, action: 'invite.redeem' }))]
        },
    })
    t.after(() => app.close())
    const read = (query) =>
        app.inject({
            url: `/api/v1/admin/audit?${query}`,
            headers: { authorization: `Bearer ${'a'.repeat(43)}` },
        })
    const invalid = await read('action=invalid')
    assert.equal(invalid.statusCode, 400)
    assert.equal(queries.length, 0)
    const filtered = await read('page=2&search=reader&action=invite.redeem')
    assert.equal(filtered.statusCode, 200)
    assert.equal(filtered.json().items.length, 20)
    assert.equal(filtered.json().more, true)
    assert.equal(filtered.json().total, 41)
    assert.equal(filtered.json().appliedAction, 'invite.redeem')
    assert.match(queries[0].sql, /WHERE u.username LIKE \? AND a.action = \?\s+ORDER BY a.id DESC LIMIT 21 OFFSET 20/)
    assert.deepEqual(queries[0].params, ['%reader%', 'invite.redeem'])
    const unfiltered = await read('')
    assert.equal(unfiltered.statusCode, 200)
    assert.equal(unfiltered.json().appliedAction, null)
    assert.doesNotMatch(queries[1].sql, /AND a.action = \?/)
    assert.deepEqual(queries[1].params, ['%%'])
})

test('管理列表用多读一行判断下一页，刚好一页时不显示下一页', async (t) => {
    const queries = []
    let count = 21
    const app = await buildApp({
        execute: async (sql, params) => {
            if (sql.includes('WHERE s.digest=?')) return [[{ id: 'operator', role: 'admin' }]]
            if (sql.startsWith('SELECT COUNT(*) AS amount')) return [[{ amount: 40 }]]
            queries.push({ sql, params })
            return [Array.from({ length: count }, (_, id) => ({ id }))]
        },
    })
    t.after(() => app.close())
    const headers = { authorization: `Bearer ${'a'.repeat(43)}` }
    for (const [page, size, more] of [
        [1, 21, true],
        [2, 20, false],
        [3, 0, false],
    ]) {
        count = size
        const response = await app.inject({ url: `/api/v1/admin/users?page=${page}&search=reader`, headers })
        assert.equal(response.statusCode, 200)
        assert.deepEqual(response.json(), {
            items: Array.from({ length: Math.min(size, 20) }, (_, id) => ({ id })),
            more,
            total: 40,
            pageSize: 20,
            filtersApplied: true,
            permissions: ['users', 'invites', 'sessions'],
        })
    }
    assert.deepEqual(
        queries.map(({ sql }) => sql.match(/LIMIT 21 OFFSET (\d+)$/)?.[1]),
        ['0', '20', '40'],
    )
    assert.ok(queries.every(({ params }) => params.length === 3))
    count = 21
    for (const name of ['sessions', 'invites', 'batches', 'workspaces', 'audit']) {
        const response = await app.inject({ url: `/api/v1/admin/${name}?page=2`, headers })
        const result = response.json()
        assert.equal(result.pageSize, 20)
        assert.equal(result.items.length, 20)
        assert.match(queries.at(-1).sql, /LIMIT 21 OFFSET 20$/)
        if (name === 'batches') assert.ok(result.permissions.includes('invites'))
    }
})

test('管理筛选在分页前生效，非法状态与日期不发起列表查询', async (t) => {
    const queries = []
    const app = await buildApp({
        execute: async (sql, params) => {
            if (sql.includes('WHERE s.digest=?')) return [[{ id: 'operator', role: 'admin' }]]
            queries.push({ sql, params })
            return [[]]
        },
    })
    t.after(() => app.close())
    const read = (path) =>
        app.inject({ url: '/api/v1/admin/' + path, headers: { authorization: 'Bearer ' + 'a'.repeat(43) } })
    for (const bad of ['users?from=2025-02-29', 'invites?status=bad', 'audit?from=2026-12-10&to=2026-12-01'])
        assert.equal((await read(bad)).statusCode, 400)
    assert.equal(queries.length, 0)
    assert.equal((await read('users?status=disabled&batch=test&from=2026-12-01&to=2026-12-12')).json().total, 0)
    assert.deepEqual(queries[0].params, ['%%', '%%', '%%', '0', 'test', '2026-12-01', '2026-12-12'])
    assert.equal((await read('invites?status=expiring')).statusCode, 200)
    assert.match(queries[1].sql, /INTERVAL 72 HOUR.*ORDER BY i.expires_at/s)
    assert.equal((await read('sessions?search=a_b&match=exact')).statusCode, 200)
    assert.match(queries[2].sql, /u.username = \? ORDER BY/)
    assert.deepEqual(queries[2].params, ['a_b'])
})
