import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildApp } from '../dist/app.js'
import { digest } from '../dist/security.js'

test('项目板读写按会话隔离，版本冲突和创建重试均不会覆盖已保存内容', async (t) => {
    // 固定在共享命令样例的完成月份，避免日后自动归档改变样例的修订号。
    t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16) })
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
        if (sql.includes('FROM aye_users WHERE id=')) return [[...users.values()].filter((user) => user.id === key)]
        if (sql.startsWith('SELECT digest FROM aye_sessions')) return [users.has(key) ? [{ digest: key }] : []]
        assert.ok(
            [...users.values()].some((user) => user.id === key),
            '查询必须使用会话身份',
        )
        if (/^SELECT task_id(?:,project_id)? FROM aye_project_todo_archive WHERE owner_id=/.test(sql)) return [[]]
        if (sql.startsWith('SELECT MAX(seq)')) return [[{ latest: 0 }]]
        if (sql.startsWith('SELECT COALESCE(b.revision,0)'))
            return [[{ revision: boards.get(key)?.revision ?? 0, seq: null }]]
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
            query: async (sql) => assert.equal(sql, 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED'),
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
    const exchange = (payload, token) =>
        app.inject({ url: url + '/changes', method: 'POST', payload, headers: headers(token) })
    assert.equal((await exchange({ pull: { since: 0 } })).statusCode, 401)
    assert.equal((await exchange({ send: {} }, 'x'.repeat(43))).statusCode, 401)
    assert.equal((await exchange({ pull: { since: 0 }, ownerId: 'admin-id' }, memberToken)).statusCode, 400)
    const first = (await save(memberToken, 0, create)).json()
    assert.equal(first.status, 'saved')
    assert.equal(first.board.revision, 1)
    assert.deepEqual((await save(memberToken, 0, create)).json(), first)
    assert.deepEqual((await read(adminToken)).json(), {
        revision: 0,
        projects: [],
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
        },
    })
    const beforeNoops = writes
    const { id: importedTaskId, title: taskTitle, description, dueDate, completed } = imported.tasks[0]
    for (const unchanged of [
        { type: 'project.edit', id, title: imported.title },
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
            checklist: [{ id: randomUUID(), title: '运行检查', completed: true }],
            link: 'https://example.org/spec',
        },
    }
    assert.equal(
        (await save(memberToken, 11, { ...capture, plan: { ...capture.plan, link: 'file:///private' } })).statusCode,
        400,
    )
    assert.equal(
        (await save(memberToken, 11, { ...capture, plan: { ...capture.plan, date: '2026-12-06' } })).statusCode,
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
        (await save(memberToken, 13, { ...relocate, projectId: id, plan: null })).json().board.projects[0].tasks.at(-1)
            .plan,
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
    const finish = {
        type: 'task.complete',
        projectId: id,
        id: importedTaskId,
        completed: true,
        completedOn: '2026-12-07',
    }
    assert.equal((await save(memberToken, 17, { ...finish, completedOn: '2026-02-30' })).statusCode, 400)
    const finished = (await save(memberToken, 17, finish)).json().board
    assert.equal(finished.revision, 18)
    assert.equal(finished.projects[0].tasks[0].completedOn, finish.completedOn)
    assert.deepEqual((await read(memberToken)).json(), finished)
    assert.deepEqual((await save(memberToken, 18, { ...finish, completedOn: '2026-12-08' })).json().board, finished)
    const reopened = (await save(memberToken, 18, { ...finish, completed: false })).json().board
    assert.equal(reopened.revision, 19)
    assert.deepEqual(reopened.projects[0].tasks[0], imported.tasks[0])
    const project = {
        ...create,
        id: randomUUID(),
        title: '验收计划',
        description: '发布目标',
        dueDate: '2026-12-30',
    }
    assert.equal((await save(memberToken, 19, { ...project, dueDate: '2026-02-30' })).statusCode, 400)
    const withProject = (await save(memberToken, 19, project)).json().board
    assert.deepEqual(withProject.projects.at(-1), {
        id: project.id,
        title: project.title,
        archived: false,
        tasks: [],
        description: project.description,
        dueDate: project.dueDate,
    })
    assert.deepEqual((await save(memberToken, 19, project)).json(), { status: 'saved', board: withProject })
    assert.equal((await save(memberToken, 20, { ...project, description: '其他说明' })).statusCode, 409)
    const projectEdit = { type: 'project.edit', id: project.id, title: project.title, dueDate: null }
    assert.equal((await save(adminToken, 0, projectEdit)).statusCode, 404)
    assert.deepEqual((await save(memberToken, 19, projectEdit)).json(), {
        status: 'conflict',
        board: withProject,
    })
    const modified = (await save(memberToken, 20, projectEdit)).json().board
    assert.equal(modified.projects.at(-1).description, project.description)
    assert.equal(modified.projects.at(-1).dueDate, undefined)
    assert.deepEqual((await read(memberToken)).json(), modified)

    const projectId = project.id
    const multi = { type: 'task.create', projectId, id: taskId, title: '第一行\n第二行' }
    const second = { ...multi, id: randomUUID(), title: '第二条' }
    const third = { ...multi, id: randomUUID(), title: '第三条' }
    const revision = modified.revision
    for (const [index, item] of [multi, second, third].entries()) {
        assert.equal((await save(memberToken, revision + index, item)).statusCode, 200)
    }
    const complete = { type: 'task.complete', projectId, id: second.id, completed: true }
    const grouped = (await save(memberToken, revision + 3, complete)).json().board
    const taskReorder = { type: 'task.reorder', projectId, id: multi.id, index: 1 }
    assert.equal((await save(adminToken, 0, taskReorder)).statusCode, 404)
    assert.equal((await save(memberToken, grouped.revision, { ...taskReorder, index: 2 })).statusCode, 400)
    assert.deepEqual((await save(memberToken, grouped.revision - 1, taskReorder)).json(), {
        status: 'conflict',
        board: grouped,
    })
    const sorted = (await save(memberToken, grouped.revision, taskReorder)).json().board
    assert.deepEqual(
        sorted.projects.at(-1).tasks.map((task) => task.title),
        [third.title, second.title, multi.title],
    )
    assert.equal((await save(memberToken, sorted.revision, taskReorder)).json().board.revision, sorted.revision)

    const removeProject = { type: 'project.delete', id: projectId }
    assert.equal((await save(adminToken, 0, removeProject)).statusCode, 404)
    assert.equal(
        (
            await save(memberToken, sorted.revision, {
                ...removeProject,
                id: '00000000-0000-4000-8000-000000000001',
            })
        ).statusCode,
        400,
    )
    assert.deepEqual((await save(memberToken, grouped.revision, removeProject)).json(), {
        status: 'conflict',
        board: sorted,
    })
    const removedProject = (await save(memberToken, sorted.revision, removeProject)).json().board
    assert.deepEqual(removedProject.projects, sorted.projects.slice(0, -1))
    assert.deepEqual((await read(memberToken)).json(), removedProject)
    assert.deepEqual((await read(adminToken)).json(), {
        revision: 0,
        projects: [],
    })

    await t.test('归档入口需要登录，拒绝超量分页、指定其他账号和无效范围', async () => {
        const archive = `${url}/archive`
        for (const path of [archive, `${archive}/detail`, `${archive}/stats`])
            assert.equal((await app.inject(path)).statusCode, 401)
        for (const path of [archive, `${archive}/restore`])
            assert.equal((await app.inject({ method: 'POST', url: path, payload: {} })).statusCode, 401)
        const auth = headers(memberToken)
        for (const query of ['limit=26', 'page=-1', 'month=2026-13', 'ownerId=admin-id']) {
            const response = await app.inject({ url: `${archive}?${query}`, headers: auth })
            assert.equal(response.statusCode, 400, query)
        }
        const response = await app.inject({
            method: 'POST',
            url: archive,
            headers: auth,
            payload: { revision: removedProject.revision, scope: 'unknown' },
        })
        assert.equal(response.statusCode, 400)
        assert.deepEqual((await read(memberToken)).json(), removedProject)
    })

    await t.test('服务端执行与本机共用的待办命令用例', async () => {
        const fixture = JSON.parse(
            readFileSync(new URL('./fixtures/project-todo-commands.json', import.meta.url), 'utf8'),
        )
        boards.set('member-id', {
            revision: fixture.initial.revision,
            projects: JSON.stringify(fixture.initial.projects),
        })
        let lastBoard = (await read(memberToken)).json()
        for (const step of fixture.steps) {
            const response = await save(memberToken, step.revision, step.command)
            if (step.error) {
                assert.equal(response.statusCode, step.error.http, step.name)
                assert.equal(response.json().error, step.error.message, step.name)
            } else {
                assert.equal(response.statusCode, 200, step.name)
                const result = response.json()
                assert.equal(result.status, step.status ?? 'saved', step.name)
                assert.equal(result.board.revision, step.nextRevision, step.name)
                if (result.board.revision === lastBoard.revision) assert.deepEqual(result.board, lastBoard, step.name)
                lastBoard = result.board
            }
            assert.deepEqual((await read(memberToken)).json(), lastBoard, step.name)
        }
        assert.deepEqual(lastBoard.projects, fixture.finalProjects)
    })
})

test('习惯接口校验记录并按账号隔离，过期修订号不覆盖另一设备打卡', async (t) => {
    const alice = 'a'.repeat(43)
    const bob = 'b'.repeat(43)
    const owners = new Map([
        [digest(alice), { id: 'alice', role: 'member' }],
        [digest(bob), { id: 'bob', role: 'admin' }],
    ])
    const boards = new Map()
    const items = new Map()
    let lockedReads = 0
    const execute = async (sql, params = []) => {
        const [key, revision, habits] = params
        if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [owners.has(key) ? [owners.get(key)] : []]
        if (sql.startsWith('SELECT user_id FROM aye_sessions'))
            return [owners.has(key) ? [{ user_id: owners.get(key).id }] : []]
        if (sql.includes('FROM aye_users WHERE id=')) return [[...owners.values()].filter(({ id }) => id === key)]
        if (sql.startsWith('SELECT digest FROM aye_sessions')) return [owners.has(key) ? [{ digest: key }] : []]
        if (sql.startsWith('SELECT revision,habits FROM aye_habits WHERE owner_id=')) {
            if (sql.endsWith(' FOR UPDATE')) lockedReads++
            return [boards.has(key) ? [boards.get(key)] : []]
        }
        if (sql.startsWith('SELECT habit_id,payload')) return [(items.get(key) ?? []).filter((row) => !row.record_id)]
        if (sql.startsWith('UPDATE aye_habits SET revision=')) {
            boards.get(params[1]).revision = params[0]
            return [{}]
        }
        if (sql.startsWith('SELECT habit_id,record_id,payload')) return [items.get(key) ?? []]
        if (sql.startsWith('INSERT INTO aye_habit_items')) {
            const records = []
            for (let i = 0; i < params.length; i += 5)
                records.push({ habit_id: params[i + 1], record_id: params[i + 2], payload: params[i + 4] })
            items.set(key, records)
            return [{}]
        }
        assert.match(sql, /^INSERT INTO aye_habits/)
        boards.set(key, { revision, habits })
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
    const url = '/api/v1/habits/changes'
    const read = (token) => app.inject({ url, headers: token ? { authorization: `Bearer ${token}` } : {} })
    const write = (token, payload) =>
        app.inject({ method: 'POST', url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} })
    const habitId = randomUUID()
    const goal = {
        type: 'goal',
        habitId,
        value: { title: '跑步', period: 'week', unit: 'times', target: 3, paused: false, position: 0 },
    }
    const entry = {
        type: 'record',
        habitId,
        recordId: randomUUID(),
        value: { date: '2026-12-07', amount: 1, reflection: '跑完一圈。\n明天继续。' },
    }
    const plan = {
        start: '2026-12-01',
        weeks: 8,
        weekdays: [2, 4, 6],
        noteId: randomUUID(),
        sections: Array(7).fill(''),
        activities: [],
        pinned: false,
        archived: false,
    }
    const batch = { revision: 0, changes: [{ ...goal, value: { ...goal.value, plan } }, entry] }
    assert.equal((await read()).statusCode, 401)
    assert.equal((await write(undefined, batch)).statusCode, 401)
    assert.equal((await write(alice, { ...batch, owner: 'bob' })).statusCode, 400)
    assert.equal((await write(alice, { revision: 0, changes: [batch.changes[0], entry, entry] })).statusCode, 400)
    assert.deepEqual((await write(alice, batch)).json(), { status: 'saved', revision: 1 })
    const empty = { status: 'ready', revision: 0, reset: true, changes: [], nextOffset: null }
    assert.deepEqual((await read(bob)).json(), empty)
    assert.deepEqual((await write(alice, batch)).json(), { status: 'conflict', revision: 1 })
    assert.deepEqual((await read(alice)).json(), { ...empty, revision: 1, changes: batch.changes })
    assert.equal(lockedReads, 3)
    assert.equal((await write(alice, { revision: 1, changes: [goal] })).statusCode, 400)
    const rename = { ...goal, value: { ...goal.value, title: '慢跑', plan } }
    assert.deepEqual((await write(alice, { revision: 1, changes: [rename] })).json(), { status: 'saved', revision: 2 })
    assert.deepEqual((await read(alice)).json().changes[0].value, rename.value)
    assert.deepEqual((await read(bob)).json(), empty)
    boards.set('bob', { revision: 0, habits: [] })
    assert.equal((await read(bob)).json().code, 'habit_storage_invalid')
    assert.equal((await write(bob, batch)).statusCode, 409)
    assert.equal(items.has('bob'), false)
    for (const method of ['GET', 'POST']) {
        const response = await app.inject({
            method,
            url: '/api/v1/habits',
            headers: { authorization: `Bearer ${alice}` },
        })
        assert.equal(response.statusCode, 404)
    }
})

test('提醒规则按账号隔离，仅凭当前版本写入，拒绝设备状态和重复关联', async (t) => {
    const alice = 'a'.repeat(43)
    const bob = 'b'.repeat(43)
    const owners = new Map([
        [digest(alice), { id: 'alice', role: 'member' }],
        [digest(bob), { id: 'bob', role: 'admin' }],
    ])
    const boards = new Map()
    const execute = async (sql, params = []) => {
        const [key, owner] = params
        if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [owners.has(key) ? [owners.get(key)] : []]
        if (sql.startsWith('SELECT user_id FROM aye_sessions'))
            return [owners.has(key) ? [{ user_id: owners.get(key).id }] : []]
        if (sql.includes('FROM aye_users WHERE id=')) return [[...owners.values()].filter(({ id }) => id === key)]
        if (sql.startsWith('SELECT digest FROM aye_sessions')) return [owners.has(key) ? [{ digest: key }] : []]
        if (sql.startsWith('SELECT revision,rules FROM aye_reminders'))
            return [boards.has(key) ? [boards.get(key)] : []]
        if (sql.startsWith('INSERT IGNORE INTO aye_reminders')) {
            if (!boards.has(key)) boards.set(key, { revision: 0, rules: [] })
            return [{}]
        }
        assert.match(sql, /^UPDATE aye_reminders/)
        boards.set(owner, { revision: boards.get(owner).revision + 1, rules: key })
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
    const url = '/api/v1/reminders'
    const read = (token) => app.inject({ url, headers: token ? { authorization: `Bearer ${token}` } : {} })
    const write = (token, payload) =>
        app.inject({ method: 'POST', url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} })
    const task = {
        id: 'task:id1',
        kind: 'task',
        target: 'id1',
        name: '',
        time: '10:00',
        date: '',
        repeat: 'once',
        weekdays: [],
        lead: 0,
        zone: 'local',
        enabled: true,
        start: 5,
    }
    const body = { revision: 0, rules: [task] }
    assert.equal((await read()).statusCode, 401)
    assert.equal((await write(undefined, body)).statusCode, 401)
    assert.deepEqual((await write(alice, body)).json(), { revision: 1, rules: [task], conflict: false })
    assert.deepEqual((await write(alice, { revision: 0, rules: [] })).json(), {
        revision: 1,
        rules: [task],
        conflict: true,
    })
    assert.deepEqual((await read(bob)).json(), { revision: 0, rules: [] })
    assert.deepEqual((await read(alice)).json(), { revision: 1, rules: [task] })
    for (const payload of [
        { ...body, owner: 'bob' },
        { ...body, sent: [] },
        { ...body, rules: [task, { ...task, id: 'duplicate' }] },
        { ...body, rules: [{ ...task, name: '复制标题' }] },
        { ...body, rules: [{ ...task, time: '25:00' }] },
        { ...body, rules: [{ ...task, date: '2026-02-30' }] },
        { ...body, rules: [{ ...task, id: 'habit:h1', kind: 'habit', date: '2026-12-27', repeat: 'daily' }] },
    ]) {
        assert.equal((await write(bob, payload)).statusCode, 400)
    }
    assert.deepEqual((await write(alice, { revision: 1, rules: [] })).json(), {
        revision: 2,
        rules: [],
        conflict: false,
    })
    // 待办提醒可以带自己的日期；习惯提醒仍然不能带日期。
    const dated = { ...task, date: '2026-12-27' }
    assert.deepEqual((await write(alice, { revision: 2, rules: [dated] })).json(), {
        revision: 3,
        rules: [dated],
        conflict: false,
    })
})

test('工作台偏好校验字段、快捷入口顺序、修订号和当前会话', async (t) => {
    const alice = 'a'.repeat(43)
    const bob = 'b'.repeat(43)
    const users = new Map([
        [digest(alice), { id: 'alice', role: 'member' }],
        [digest(bob), { id: 'bob', role: 'admin' }],
    ])
    const layouts = new Map()
    let writes = 0
    const execute = async (sql, [key, revision, ids, preferences] = []) => {
        if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [users.has(key) ? [users.get(key)] : []]
        if (sql.startsWith('SELECT user_id FROM aye_sessions'))
            return [users.has(key) ? [{ user_id: users.get(key).id }] : []]
        if (sql.includes('FROM aye_users WHERE id=')) return [[...users.values()].filter(({ id }) => id === key)]
        if (sql.startsWith('SELECT digest FROM aye_sessions')) return [users.has(key) ? [{ digest: key }] : []]
        if (sql.startsWith('SELECT revision,shortcut_ids,preferences FROM aye_home_shortcuts'))
            return [layouts.has(key) ? [layouts.get(key)] : []]
        assert.match(sql, /^INSERT INTO aye_home_shortcuts\(owner_id,revision,shortcut_ids,preferences\)/)
        layouts.set(key, { revision, shortcut_ids: ids, preferences })
        writes++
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
    const call = (token, payload) =>
        app.inject({
            method: payload ? 'POST' : 'GET',
            url: '/api/v1/home-shortcuts',
            headers: token ? { authorization: `Bearer ${token}` } : {},
            payload,
        })
    const body = { revision: 0, ids: ['action-note', 'action-task'], searchEngine: 'bing', sidebarOpen: false }
    assert.equal((await call()).statusCode, 401)
    assert.equal((await call(undefined, body)).statusCode, 401)
    assert.deepEqual((await call(alice)).json(), { revision: 0, ids: null })
    const saved = { ...body, revision: 1, conflict: false }
    assert.deepEqual((await call(alice, body)).json(), saved)
    assert.deepEqual((await call(alice, body)).json(), saved)
    assert.deepEqual((await call(alice, { revision: 0, ids: [...body.ids].reverse() })).json(), {
        ...saved,
        conflict: true,
    })
    assert.deepEqual((await call(bob)).json(), { revision: 0, ids: null })
    for (const invalid of [
        { ...body, owner: 'alice' },
        { ...body, searchEngine: 'invalid' },
        { ...body, sidebarOpen: 'false' },
        { revision: 0, ids: null },
        { ...body, ids: ['action-note', 'action-note'] },
        { ...body, ids: [] },
        { ...body, ids: Array.from({ length: 9 }, (_, index) => `action-${index}`) },
        { ...body, ids: ['https://example.test/'] },
    ])
        assert.equal((await call(bob, invalid)).statusCode, 400)
    assert.equal((await call('x'.repeat(43), body)).statusCode, 401)
    assert.equal(writes, 1)
    const preferencesOnly = { revision: 0, ids: null, sidebarOpen: false }
    assert.deepEqual((await call(bob, preferencesOnly)).json(), { ...preferencesOnly, revision: 1, conflict: false })
    assert.deepEqual((await call(bob)).json(), { ...preferencesOnly, revision: 1 })
    assert.deepEqual((await call(alice)).json(), { ...body, revision: 1 })
})
