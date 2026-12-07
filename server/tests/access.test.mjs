import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { buildApp } from '../dist/app.js'
import { digest } from '../dist/security.js'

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

test('项目板读写按会话隔离，版本冲突和创建重试均不会覆盖已保存内容', async (t) => {
  const memberToken = 'm'.repeat(43)
  const adminToken = 'a'.repeat(43)
  const users = new Map([
    [digest(memberToken), { id: 'member-id', role: 'member' }],
    [digest(adminToken), { id: 'admin-id', role: 'admin' }],
  ])
  const boards = new Map()
  let writes = 0
  const execute = async (sql, [key, revision, projects] = []) => {
    if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [users.has(key) ? [users.get(key)] : []]
    if (sql.startsWith('SELECT user_id FROM aye_sessions'))
      return [users.has(key) ? [{ user_id: users.get(key).id }] : []]
    if (sql.includes('FROM aye_users WHERE id='))
      return [[...users.values()].filter((user) => user.id === key)]
    if (sql.startsWith('SELECT digest FROM aye_sessions')) return [users.has(key) ? [{ digest: key }] : []]
    assert.ok(
      [...users.values()].some((user) => user.id === key),
      '查询必须使用会话身份',
    )
    if (sql.startsWith('SELECT revision,projects FROM aye_project_todos WHERE owner_id='))
      return [boards.has(key) ? [boards.get(key)] : []]
    assert.match(sql, /^INSERT INTO aye_project_todos\(owner_id,revision,projects\)/)
    boards.set(key, { revision, projects })
    writes++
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
  const url = '/api/v1/project-todos'
  const headers = (token) => (token ? { authorization: `Bearer ${token}` } : {})
  const read = (token) => app.inject({ url, headers: headers(token) })
  const save = (token, revision, command) =>
    app.inject({ url, method: 'POST', headers: headers(token), payload: { revision, command } })
  const id = 'b369a359-9af8-489a-98d7-a9f5be6c5ccf'
  const taskId = 'd61b78dc-6d53-4ff2-87da-4c6b4ca0193d'
  const create = { type: 'project.create', id, title: '成员的项目' }
  assert.equal((await read()).statusCode, 401)
  assert.equal((await save('x'.repeat(43), 0, create)).statusCode, 401)
  assert.equal((await save(memberToken, 0, { ...create, ownerId: 'admin-id' })).statusCode, 400)
  const first = (await save(memberToken, 0, create)).json()
  assert.equal(first.status, 'saved')
  assert.equal(first.board.revision, 1)
  assert.deepEqual((await save(memberToken, 0, create)).json(), first)
  assert.deepEqual((await read(adminToken)).json(), {
    revision: 0,
    projects: [],
    supportsPlanning: true,
    supportsTaskCreateDetails: true,
    supportsTaskRemoval: true,
  })
  assert.equal((await save(adminToken, 0, { type: 'project.archive', id, archived: true })).statusCode, 404)
  const add = { type: 'task.create', projectId: id, id: taskId, title: '待办' }
  assert.equal((await save(adminToken, 0, add)).statusCode, 404)
  assert.deepEqual((await save(memberToken, 0, add)).json(), { status: 'conflict', board: first.board })
  assert.equal(writes, 1)
  assert.equal((await save(memberToken, 1, add)).json().board.revision, 2)
  const edit = {
    type: 'task.edit',
    projectId: id,
    id: taskId,
    title: '待办',
    description: '说明',
    dueDate: '2026-12-30',
  }
  assert.equal((await save(memberToken, 2, { ...edit, dueDate: '2026-02-30' })).statusCode, 400)
  assert.equal((await save(memberToken, 2, edit)).json().board.projects[0].tasks[0].description, '说明')
  assert.equal((await save(memberToken, 3, { type: 'project.archive', id, archived: true })).statusCode, 200)
  assert.equal((await save(memberToken, 4, edit)).statusCode, 409)
  assert.equal((await save(memberToken, 4, { type: 'project.archive', id, archived: false })).statusCode, 200)
  assert.deepEqual((await read(memberToken)).json(), {
    revision: 5,
    supportsPlanning: true,
    supportsTaskCreateDetails: true,
    supportsTaskRemoval: true,
    projects: [
      {
        id,
        title: create.title,
        archived: false,
        tasks: [{ id: taskId, title: '待办', description: '说明', dueDate: '2026-12-30', completed: false }],
      },
    ],
  })
  const secondId = 'ac03f80a-3459-4689-b2b4-516c6cfd71fa'
  const archiveId = '407920ef-ad83-45e5-bbc4-e275b7da9139'
  const lastId = '8770c25c-d175-4fce-9eb8-a790a1af52c0'
  assert.equal((await save(memberToken, 5, { ...create, id: archiveId, title: '归档夹' })).statusCode, 200)
  assert.equal((await save(memberToken, 6, { ...create, id: secondId, title: '第二列' })).statusCode, 200)
  assert.equal((await save(memberToken, 7, { ...create, id: lastId, title: '最右列' })).statusCode, 200)
  assert.equal(
    (await save(memberToken, 8, { type: 'project.archive', id: archiveId, archived: true })).statusCode,
    200,
  )
  const reorder = { type: 'project.reorder', id, index: 2 }
  assert.equal((await save(memberToken, 9, { ...reorder, index: 3 })).statusCode, 400)
  assert.equal((await save(memberToken, 9, { ...reorder, id: archiveId })).statusCode, 409)
  const reordered = (await save(memberToken, 9, reorder)).json()
  assert.equal(reordered.status, 'saved')
  assert.equal(reordered.board.revision, 10)
  assert.deepEqual(
    reordered.board.projects.map((project) => project.id),
    [secondId, archiveId, lastId, id],
  )
  assert.equal(reordered.board.projects.at(-1).tasks[0].id, taskId)

  const imported = {
    id,
    title: '本机备忘',
    archived: false,
    tasks: Array.from({ length: 45 }, (_, index) => ({
      id: randomUUID(),
      title: `任务 ${index + 1}`,
      description: 'A'.repeat(1200),
      dueDate: null,
      completed: false,
    })),
  }
  const replace = { type: 'board.replace', projects: [imported] }
  assert.ok(Buffer.byteLength(JSON.stringify(replace)) > 42_000)
  assert.equal((await save('x'.repeat(43), 10, replace)).statusCode, 401)
  assert.equal((await save(memberToken, 10, { ...replace, projects: [imported, imported] })).statusCode, 400)
  const stale = (await save(memberToken, 9, replace)).json()
  assert.equal(stale.status, 'conflict')
  assert.deepEqual(stale.board, reordered.board)
  const replaced = (await save(memberToken, 10, replace)).json()
  assert.deepEqual(replaced, {
    status: 'saved',
    board: {
      revision: 11,
      projects: [imported],
      supportsPlanning: true,
      supportsTaskCreateDetails: true,
      supportsTaskRemoval: true,
    },
  })
  const beforeNoops = writes
  const { id: importedTaskId, title: taskTitle, description, dueDate, completed } = imported.tasks[0]
  for (const unchanged of [
    { type: 'project.rename', id, title: imported.title },
    { type: 'project.archive', id, archived: false },
    { type: 'task.edit', projectId: id, id: importedTaskId, title: taskTitle, description, dueDate },
    { type: 'task.complete', projectId: id, id: importedTaskId, completed },
    replace,
  ]) {
    assert.deepEqual((await save(memberToken, 11, unchanged)).json(), replaced)
  }
  assert.equal(writes, beforeNoops)
  const inboxId = '00000000-0000-4000-8000-000000000001'
  const entryId = randomUUID()
  const capture = {
    type: 'task.create',
    projectId: inboxId,
    id: entryId,
    title: '待整理',
    description: '准备测试记录',
    dueDate: '2026-12-10',
    plan: {
      date: '2026-12-06',
      checklist: [{ id: randomUUID(), title: '运行检查', completed: true }],
      link: 'https://example.org/spec',
    },
  }
  assert.equal(
    (await save(memberToken, 11, { ...capture, plan: { ...capture.plan, link: 'file:///private' } }))
      .statusCode,
    400,
  )
  assert.equal((await save(memberToken, 11, { ...capture, dueDate: '2026-02-30' })).statusCode, 400)
  assert.equal((await save(memberToken, 11, { ...capture, description: 'x'.repeat(1501) })).statusCode, 400)
  const captured = (await save(memberToken, 11, capture)).json().board
  assert.equal(captured.revision, 12)
  assert.deepEqual(captured.projects.at(-1).tasks[0], {
    id: entryId,
    title: capture.title,
    description: capture.description,
    dueDate: capture.dueDate,
    completed: false,
    plan: capture.plan,
  })
  assert.deepEqual((await save(memberToken, 11, capture)).json(), { status: 'saved', board: captured })
  const changedCapture = { ...capture, description: '不同的说明' }
  assert.equal((await save(memberToken, 12, changedCapture)).statusCode, 409)
  assert.deepEqual((await save(memberToken, 11, changedCapture)).json(), {
    status: 'conflict',
    board: captured,
  })
  assert.equal((await save(memberToken, 12, { type: 'project.reorder', id, index: 1 })).statusCode, 400)
  assert.equal(
    (await save(memberToken, 12, { type: 'project.archive', id: inboxId, archived: true })).statusCode,
    400,
  )
  const relocate = {
    type: 'task.edit',
    projectId: inboxId,
    id: entryId,
    title: capture.title,
    description: capture.description,
    dueDate: '2026-12-09',
    destinationProjectId: id,
  }
  assert.equal((await save(memberToken, 11, relocate)).json().status, 'conflict')
  const moved = (await save(memberToken, 12, relocate)).json().board
  assert.equal(moved.revision, 13)
  assert.deepEqual(
    moved.projects.map((project) => project.id),
    [id],
  )
  assert.deepEqual(moved.projects[0].tasks.at(-1), {
    ...captured.projects.at(-1).tasks[0],
    dueDate: relocate.dueDate,
  })
  assert.equal(
    (await save(memberToken, 13, { ...relocate, projectId: id, plan: null }))
      .json()
      .board.projects[0].tasks.at(-1).plan,
    undefined,
  )
  const snapshot = captured.projects.at(-1).tasks[0]
  const remove = { type: 'task.delete', projectId: id, id: entryId }
  assert.equal((await save(adminToken, 0, remove)).statusCode, 404)
  assert.equal((await save(memberToken, 13, remove)).json().status, 'conflict')
  const removed = (await save(memberToken, 14, remove)).json().board
  assert.ok(removed.projects[0].tasks.every((task) => task.id !== entryId))
  const restore = { type: 'task.restore', projectId: inboxId, id: entryId, task: snapshot, index: 0 }
  assert.equal((await save(memberToken, 15, { ...restore, id: randomUUID() })).statusCode, 400)
  const restored = (await save(memberToken, 15, restore)).json().board
  assert.deepEqual(restored.projects.at(-1).tasks, [snapshot])
  assert.equal((await save(memberToken, 16, restore)).statusCode, 409)
  const emptyInbox = (await save(memberToken, 16, { ...remove, projectId: inboxId })).json().board
  assert.ok(emptyInbox.projects.every((project) => project.id !== inboxId))
  assert.deepEqual((await read(adminToken)).json(), {
    revision: 0,
    projects: [],
    supportsPlanning: true,
    supportsTaskCreateDetails: true,
    supportsTaskRemoval: true,
  })
})
