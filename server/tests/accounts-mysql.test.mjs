import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { migrateAccounts } from '../dist/admin-setup.js'
import test from 'node:test'
import { buildApp } from '../dist/app.js'
import { openDatabase, pruneSessions } from '../dist/db.js'
import { hashPassword, secret } from '../dist/security.js'

// 只接受显式启用的、无已有表的本机测试库，不删除数据，也不读取开发 .env。
test('注册核销、并发竞争、管理审计与撤销会话', { skip: process.env.AYE_TEST_MYSQL !== '1' }, async (t) => {
  assert.equal(process.env.MYSQL_HOST, '127.0.0.1')
  assert.equal(process.env.MYSQL_DATABASE, 'aye_ci_test')
  const db = openDatabase()
  t.after(() => db.end())
  const [tables] = await db.query('SHOW TABLES')
  assert.equal(tables.length, 0, '需要独立空库')
  await Promise.all([migrateAccounts(db), migrateAccounts(db)])
  const [versions] = await db.query('SELECT version FROM aye_schema_migrations ORDER BY version')
  assert.deepEqual(
    versions.map(({ version }) => version),
    [1, 2, 3, 4],
  )
  // 模拟旧库已建索引，或 DDL 完成后尚未来得及记下版本。
  await db.execute('DELETE FROM aye_schema_migrations WHERE version=3')
  await migrateAccounts(db)
  const [recorded] = await db.query('SELECT version FROM aye_schema_migrations WHERE version=3')
  assert.equal(recorded[0].version, 3)
  const password = secret()
  await db.execute("INSERT INTO aye_users(id,username,nickname,password_hash,role) VALUES(?,?,?,?,'admin')", [
    randomUUID(),
    'operator',
    'Operator',
    await hashPassword(password),
  ])
  const app = await buildApp(db)
  t.after(() => app.close())
  assert.equal((await app.inject('/api/v1/health')).statusCode, 200)
  const post = (route, payload, token) =>
    app.inject({
      method: 'POST',
      url: `/api/v1/${route}`,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })
  const login = (username) => post('login', { username, password, device: 'ci', version: 'test' })
  const { token } = (await login('operator')).json()
  const {
    codes: [invite],
  } = (await post('admin/invites', { batch: 'ci', count: 1, days: 1 }, token)).json()
  const register = (username) => post('register', { username, password, invite })
  assert.equal((await register('operator')).statusCode, 409)
  const race = await Promise.all(['member1', 'member2'].map(register))
  assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 400])
  const username = race[0].statusCode === 200 ? 'member1' : 'member2'
  const { user, token: session } = (await login(username)).json()
  const me = () =>
    app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${session}` } })
  assert.equal((await me()).json().user.role, 'member')
  const edit = (payload) =>
    app.inject({
      method: 'PATCH',
      url: '/api/v1/me',
      payload,
      headers: { authorization: `Bearer ${session}` },
    })
  assert.equal((await edit({ nickname: '读者', role: 'admin' })).statusCode, 400)
  assert.equal((await edit({ nickname: '读者', id: 'operator' })).statusCode, 400)
  const profile = await edit({
    nickname: '读者',
    avatarRgb: Buffer.alloc(96 * 96 * 3, 10).toString('base64'),
  })
  assert.equal(profile.statusCode, 200)
  assert.match(profile.json().user.avatar, /^data:image\/png;base64,/)
  assert.deepEqual((await me()).json(), profile.json())
  assert.deepEqual((await login(username)).json().user, profile.json().user)
  assert.equal((await edit({ nickname: '新昵称' })).json().user.avatar, profile.json().user.avatar)
  assert.equal((await edit({ nickname: '新昵称', avatarRgb: null })).json().user.avatar, null)
  const board = (token) =>
    app.inject({ url: '/api/v1/project-todos', headers: { authorization: `Bearer ${token}` } })
  const createProject = (title) =>
    post(
      'project-todos',
      { revision: 0, command: { type: 'project.create', id: randomUUID(), title } },
      session,
    )
  const boards = (await Promise.all([createProject('项目甲'), createProject('项目乙')])).map((response) =>
    response.json(),
  )
  assert.deepEqual(boards.map(({ status }) => status).sort(), ['conflict', 'saved'])
  assert.deepEqual(boards[0].board, boards[1].board)
  assert.equal(boards[0].board.projects.length, 1)
  assert.deepEqual((await board(session)).json(), boards[0].board)
  assert.deepEqual((await board(token)).json(), {
    revision: 0,
    projects: [],
    supportsPlanning: true,
    supportsTaskCreateDetails: true,
    supportsTaskRemoval: true,
    supportsProjectRemoval: true,
    supportsTaskReordering: true,
    supportsProjectDetails: true,
    supportsTaskCompletionDate: true,
  })
  const [expired] = await db.execute(
    'UPDATE aye_sessions SET expires_at=UTC_TIMESTAMP()-INTERVAL 1 SECOND WHERE user_id=?',
    [user.id],
  )
  assert.ok(expired.affectedRows > 0)
  await pruneSessions(db)
  const [remaining] = await db.execute('SELECT user_id FROM aye_sessions')
  assert.equal(remaining.length, 1)
  assert.equal((await me()).statusCode, 401)
  const renewed = (await login(username)).json().token
  assert.equal((await post('admin/update-user', { id: user.id, action: 'disable' }, token)).statusCode, 200)
  assert.equal(
    (
      await app.inject({
        method: 'PATCH',
        url: '/api/v1/me',
        payload: { nickname: '不应生效' },
        headers: { authorization: `Bearer ${renewed}` },
      })
    ).statusCode,
    401,
  )
  assert.equal((await login(username)).statusCode, 401)
  const [audit] = await db.execute('SELECT action FROM aye_audit ORDER BY id')
  assert.deepEqual(
    audit.map((row) => row.action),
    [
      'auth.login',
      'invite.create',
      'invite.redeem',
      'auth.login',
      'auth.login',
      'auth.login',
      'user.disable',
    ],
  )
  const readLog = (query) =>
    app.inject({ url: `/api/v1/admin/audit?${query}`, headers: { authorization: `Bearer ${token}` } })
  const created = (await readLog('action=invite.create')).json().items
  const redeemed = (await readLog(`search=${username}&action=invite.redeem`)).json().items
  assert.equal(created.length, 1)
  assert.equal(redeemed.length, 1)
  assert.equal(redeemed[0].username, username)
  assert.equal(redeemed[0].target, created[0].target)
  const logins = await readLog('action=auth.login')
  assert.equal(logins.json().items.length, 4)
  for (const value of [invite, password, token, session]) {
    assert.ok(!logins.body.includes(value))
    assert.ok(!JSON.stringify([...created, ...redeemed]).includes(value))
  }
  const [workspaces] = await db.execute('SELECT owner_id FROM aye_workspaces')
  assert.deepEqual(
    workspaces.map((row) => row.owner_id),
    [user.id],
  )
})
