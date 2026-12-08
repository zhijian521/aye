import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { buildApp } from '../dist/app.js'
import { digest } from '../dist/security.js'

const contentHash = (markdown) => createHash('sha256').update(markdown).digest('hex')

test('笔记目录和正文按会话隔离，版本冲突和重复提交返回当前目录', async (t) => {
  const alice = 'a'.repeat(43)
  const bob = 'b'.repeat(43)
  const users = new Map([
    [digest(alice), { id: 'alice', role: 'member' }],
    [digest(bob), { id: 'bob', role: 'member' }],
  ])
  const catalogs = new Map()
  const bodies = new Map()
  let writes = 0

  async function execute(sql, [key, value, markdown, bytes] = []) {
    const user = users.get(key)
    if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [user ? [user] : []]
    if (sql.startsWith('SELECT user_id FROM aye_sessions')) return [user ? [{ user_id: user.id }] : []]
    if (sql.includes('FROM aye_users WHERE id='))
      return [[...users.values()].filter((item) => item.id === key)]
    if (sql.startsWith('SELECT digest FROM aye_sessions'))
      return [user?.id === value ? [{ digest: key }] : []]
    assert.ok(
      [...users.values()].some((item) => item.id === key),
      '笔记查询必须传入当前会话的账号',
    )
    const bodyKey = JSON.stringify([key, value])
    if (sql.startsWith('SELECT revision,entries')) return [catalogs.has(key) ? [catalogs.get(key)] : []]
    if (sql.startsWith('SELECT markdown')) return [bodies.has(bodyKey) ? [bodies.get(bodyKey)] : []]
    if (sql.startsWith('SELECT COALESCE')) return [[{ bytes: 0 }]]
    if (sql.startsWith('SELECT hash')) return [bodies.has(bodyKey) ? [{ hash: value }] : []]
    if (sql.startsWith('INSERT INTO aye_note_bodies')) {
      bodies.set(bodyKey, { markdown, bytes })
      return [{}]
    }
    if (sql.startsWith('INSERT INTO aye_note_catalogs')) {
      catalogs.set(key, { revision: value, entries: markdown })
      writes += 1
      return [{}]
    }
    assert.match(sql, /^(UPDATE|DELETE FROM) aye_note_bodies /)
    return [{}]
  }

  const noop = () => {}
  const app = await buildApp({
    execute,
    getConnection: async () => ({
      execute,
      query: noop,
      beginTransaction: noop,
      commit: noop,
      rollback: noop,
      release: noop,
    }),
  })
  t.after(() => app.close())
  const request = (token, path, payload) =>
    app.inject({
      method: payload ? 'POST' : 'GET',
      url: `/api/v1/notes/${path}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload,
    })

  const markdown = '# 私有笔记'
  const hash = contentHash(markdown)
  const entry = {
    id: randomUUID(),
    kind: 'document',
    parentId: null,
    title: '笔记',
    updatedAt: 1,
    deletedAt: null,
    hash,
  }
  const initial = { revision: 0, entries: [entry] }
  assert.equal((await request('', 'catalog')).statusCode, 401)
  assert.equal((await request('', `body?hash=${hash}`)).statusCode, 401)
  assert.equal((await request('', 'body', { hash, markdown })).statusCode, 401)
  assert.equal((await request('', 'catalog', initial)).statusCode, 401)
  assert.equal((await request(alice, 'body', { hash, markdown: '摘要不匹配' })).statusCode, 400)
  const oversized = '字'.repeat(32769)
  assert.equal(
    (await request(alice, 'body', { hash: contentHash(oversized), markdown: oversized })).statusCode,
    413,
  )
  assert.equal((await request(alice, 'catalog', initial)).statusCode, 409)
  assert.equal((await request(alice, 'body', { hash, markdown })).json().status, 'saved')
  assert.deepEqual((await request(alice, `body?hash=${hash}`)).json(), { markdown })
  assert.equal((await request(bob, `body?hash=${hash}`)).statusCode, 404)
  assert.equal((await request(bob, 'catalog', initial)).statusCode, 409)

  const saved = { status: 'saved', catalog: { revision: 1, entries: [entry] } }
  assert.deepEqual((await request(alice, 'catalog', initial)).json(), saved)
  assert.deepEqual((await request(alice, 'catalog', initial)).json(), saved)
  assert.deepEqual(
    (await request(alice, 'catalog', { ...initial, entries: [{ ...entry, title: '其他版本' }] })).json(),
    {
      status: 'conflict',
      catalog: saved.catalog,
    },
  )
  assert.deepEqual((await request(bob, 'catalog')).json(), { revision: 0, entries: [] })
  assert.equal(
    (await request(alice, 'catalog', { revision: 1, entries: [{ ...entry, parentId: entry.id }] }))
      .statusCode,
    400,
  )
  assert.deepEqual((await request(alice, 'catalog')).json(), saved.catalog)
  assert.equal(writes, 1)
})
