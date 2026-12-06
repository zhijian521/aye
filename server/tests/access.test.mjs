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
    const url = `/api/v1/admin/${path}`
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
