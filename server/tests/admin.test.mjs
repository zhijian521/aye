import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from '../dist/app.js'

const endpoints = [
  ...['users', 'invites', 'workspaces', 'audit'].map((path) => ['GET', path]),
  ...['invites', 'revoke-invite', 'update-user'].map((path) => ['POST', path]),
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
      queries.push({ sql, params })
      return [Array.from({ length: 26 }, (_, id) => ({ id, action: 'invite.redeem' }))]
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
  assert.equal(filtered.json().items.length, 25)
  assert.equal(filtered.json().more, true)
  assert.equal(filtered.json().appliedAction, 'invite.redeem')
  assert.match(
    queries[0].sql,
    /WHERE u.username LIKE \? AND a.action = \?\s+ORDER BY a.id DESC LIMIT 26 OFFSET 25/,
  )
  assert.deepEqual(queries[0].params, ['%reader%', 'invite.redeem'])
  const unfiltered = await read('')
  assert.equal(unfiltered.statusCode, 200)
  assert.equal(unfiltered.json().appliedAction, null)
  assert.doesNotMatch(queries[1].sql, /AND a.action/)
  assert.deepEqual(queries[1].params, ['%%'])
})

test('管理列表用多读一行判断下一页，刚好一页时不显示下一页', async (t) => {
  const queries = []
  let count = 26
  const app = await buildApp({
    execute: async (sql, params) => {
      if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [[{ id: 'operator', role: 'admin' }]]
      queries.push({ sql, params })
      return [Array.from({ length: count }, (_, id) => ({ id }))]
    },
  })
  t.after(() => app.close())
  const headers = { authorization: `Bearer ${'a'.repeat(43)}` }
  for (const [page, size, more] of [
    [1, 26, true],
    [2, 25, false],
    [3, 0, false],
  ]) {
    count = size
    const response = await app.inject({ url: `/api/v1/admin/users?page=${page}&search=reader`, headers })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), {
      items: Array.from({ length: Math.min(size, 25) }, (_, id) => ({ id })),
      more,
    })
  }
  assert.deepEqual(
    queries.map(({ sql }) => sql.match(/LIMIT 26 OFFSET (\d+)$/)?.[1]),
    ['0', '25', '50'],
  )
  assert.ok(queries.every(({ params }) => params.length === 3))
})
