import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { readServerConfig } from '../dist/platform/config.js'
import { buildApp } from '../dist/app.js'
import { openDatabase } from '../dist/db.js'
import { pruneSessions } from '../dist/modules/account/maintenance.js'
import { createAdmin, resetAdminPassword } from '../dist/modules/admin/credentials.js'
import { pruneNoteBodies } from '../dist/modules/notes/maintenance.js'
import { migrateDatabase } from '../dist/platform/migrations.js'
import { digest, hashPassword, secret } from '../dist/security.js'

// 只接受显式启用的、无已有表的本机测试库，不删除数据，也不读取开发 .env。
test('注册核销、并发竞争、管理审计与撤销会话', { skip: process.env.AYE_TEST_MYSQL !== '1' }, async (t) => {
    assert.equal(process.env.MYSQL_HOST, '127.0.0.1')
    assert.equal(process.env.MYSQL_DATABASE, 'aye_ci_test')
    const db = openDatabase()
    t.after(() => db.end())
    const [tables] = await db.query('SHOW TABLES')
    assert.equal(tables.length, 0, '需要独立空库')
    await Promise.all([migrateDatabase(db), migrateDatabase(db)])
    const [versions] = await db.query('SELECT version FROM aye_schema_migrations ORDER BY version')
    assert.deepEqual(
        versions.map(({ version }) => version),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21],
    )
    // 模拟旧库已建索引，或 DDL 完成后尚未来得及记下版本。
    await db.execute('DELETE FROM aye_schema_migrations WHERE version IN (3,21)')
    await migrateDatabase(db)
    const [recorded] = await db.query(
        'SELECT version FROM aye_schema_migrations WHERE version IN (3,21) ORDER BY version',
    )
    assert.deepEqual(
        recorded.map(({ version }) => version),
        [3, 21],
    )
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
    const layouts = await Promise.all([
        post('home-shortcuts', { revision: 0, ids: null, searchEngine: 'bing', sidebarOpen: false }, session),
        post('home-shortcuts', { revision: 0, ids: ['action-alarm'] }, session),
    ])
    const [savedLayout, staleLayout] = layouts
        .map((response) => response.json())
        .sort((a, b) => a.conflict - b.conflict)
    assert.equal(savedLayout.conflict, false)
    assert.equal(savedLayout.revision, 1)
    assert.deepEqual(staleLayout, { ...savedLayout, conflict: true })
    const shortcuts = await app.inject({
        url: '/api/v1/home-shortcuts',
        headers: { authorization: `Bearer ${session}` },
    })
    const { conflict: _, ...snapshot } = savedLayout
    assert.deepEqual(shortcuts.json(), snapshot)
    assert.deepEqual(
        (await app.inject({ url: '/api/v1/home-shortcuts', headers: { authorization: `Bearer ${token}` } })).json(),
        { revision: 0, ids: null },
    )
    const fantasy = (payload, auth = session) => post('fantasy/changes', payload, auth)
    const sync = {
        send: {
            operation: randomUUID(),
            since: 0,
            changes: [{ kind: 'role', id: 'r', base: 0, value: { id: 'r', name: '测试' } }],
        },
    }
    const writes = await Promise.all([fantasy(sync), fantasy(sync)])
    for (const response of writes)
        assert.deepEqual(response.json(), { status: 'saved', seq: 1, operation: sync.send.operation })
    assert.equal((await fantasy({ pull: { since: 0 } }, token)).json().through, 0)
    assert.deepEqual((await fantasy({ pull: { since: 0 } })).json().groups[0].changes, sync.send.changes)
    const editRole = (name) => ({
        send: {
            operation: randomUUID(),
            since: 1,
            changes: [{ kind: 'role', id: 'r', base: 1, value: { id: 'r', name } }],
        },
    })
    const concurrent = await Promise.all([fantasy(editRole('左')), fantasy(editRole('右'))])
    assert.deepEqual(concurrent.map((r) => r.json().status).sort(), ['conflict', 'saved'])
    // 用全新的连接池和服务实例读取，确认回执与分页不依赖进程内状态。
    const nextPool = openDatabase()
    const restarted = await buildApp(nextPool)
    try {
        const retry = (payload) =>
            restarted.inject({
                method: 'POST',
                url: '/api/v1/fantasy/changes',
                payload,
                headers: { authorization: 'Bearer ' + session },
            })
        assert.deepEqual((await retry(sync)).json(), writes[0].json())
        const fixed = (await retry({ pull: { since: 0, through: 1 } })).json()
        assert.deepEqual(
            fixed.groups.map((g) => g.seq),
            [1],
        )
        const last = (await retry({ pull: { since: 1 } })).json()
        assert.equal(last.through, 2)
        assert.equal(last.groups.length, 1)
        assert.equal(last.groups[0].operation, concurrent.find((r) => r.json().status === 'saved').json().operation)
    } finally {
        await restarted.close()
        await nextPool.end()
    }
    await t.test('档案回退与移除更高版本的成长记录必须原子提交', async () => {
        const draft = { id: 'p', name: '测试', server: '', school: '', equipment: [], pets: [], metrics: [] }
        const value = { draft, revision: 2, savedAt: '2026-12-01' }
        const profile = { kind: 'profile', id: 'p', base: 0, value }
        const history = { ...profile, kind: 'history', id: 'p:2' }
        const save = (since, changes) => fantasy({ send: { operation: randomUUID(), since, changes } })
        assert.equal((await save(2, [profile, history])).json().seq, 3)
        const rollback = { ...profile, base: 3, value: { ...value, revision: 1 } }
        assert.equal((await save(3, [rollback])).json().code, 'fantasy_inconsistent')
        assert.equal((await save(3, [rollback, { ...history, base: 3, value: null }])).json().seq, 4)
    })
    const providers = (name) => [
        { name, baseUrl: 'https://models.example/v1', model: 'example', keyBundle: 'v2.' + 'a'.repeat(80) },
    ]
    const snapshots = await Promise.all([
        post('agent/providers', { revision: 0, providers: providers('First') }, session),
        post('agent/providers', { revision: 0, providers: providers('Second') }, session),
    ])
    assert.deepEqual(snapshots.map((response) => response.json().status).sort(), ['conflict', 'saved'])
    const saved = snapshots.find((response) => response.json().status === 'saved').json().snapshot
    assert.equal(saved.revision, 1)
    assert.deepEqual(snapshots.find((response) => response.json().status === 'conflict').json().snapshot, saved)
    const readProviders = (auth) =>
        app.inject({ url: '/api/v1/agent/providers', headers: { authorization: 'Bearer ' + auth } })
    assert.deepEqual((await readProviders(session)).json(), saved)
    assert.deepEqual((await readProviders(token)).json(), { revision: 0, providers: [] })
    const sessionKey = digest(session)
    async function validity() {
        const [[record]] = await db.execute(
            `SELECT TIMESTAMPDIFF(SECOND,created_at,expires_at) AS duration,
       TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),expires_at) AS remaining FROM aye_sessions WHERE digest=?`,
            [sessionKey],
        )
        return record
    }
    assert.equal((await validity()).duration, 7 * 86400)
    const me = () =>
        app.inject({
            method: 'GET',
            url: '/api/v1/me',
            headers: { authorization: `Bearer ${session}`, 'x-aye-activity': 'active' },
        })
    await db.execute(
        'UPDATE aye_sessions SET created_at=UTC_TIMESTAMP()-INTERVAL 6 DAY, expires_at=UTC_TIMESTAMP()+INTERVAL 1 DAY WHERE digest=?',
        [sessionKey],
    )
    const poll = await app.inject({
        url: '/api/v1/me',
        headers: { authorization: `Bearer ${session}` },
    })
    assert.equal(poll.statusCode, 200)
    assert.equal((await validity()).duration, 7 * 86400)
    assert.equal((await me()).json().user.role, 'member')
    assert.ok((await validity()).remaining >= 7 * 86400 - 5)
    const edit = (payload) =>
        app.inject({
            method: 'PATCH',
            url: '/api/v1/me',
            payload,
            headers: { authorization: `Bearer ${session}`, 'x-aye-activity': 'active' },
        })
    assert.equal((await edit({ nickname: '读者', role: 'admin' })).statusCode, 400)
    assert.equal((await edit({ nickname: '读者', id: 'operator' })).statusCode, 400)
    await db.execute(
        'UPDATE aye_sessions SET created_at=UTC_TIMESTAMP()-INTERVAL 29 DAY, expires_at=UTC_TIMESTAMP()+INTERVAL 1 HOUR WHERE digest=?',
        [sessionKey],
    )
    const profile = await edit({
        nickname: '读者',
        avatarRgb: Buffer.alloc(96 * 96 * 3, 10).toString('base64'),
    })
    assert.equal(profile.statusCode, 200)
    assert.equal((await validity()).duration, 30 * 86400)
    assert.match(profile.json().user.avatar, /^data:image\/png;base64,/)
    assert.deepEqual((await me()).json(), profile.json())
    assert.deepEqual((await login(username)).json().user, profile.json().user)
    assert.equal((await edit({ nickname: '新昵称' })).json().user.avatar, profile.json().user.avatar)
    assert.equal((await edit({ nickname: '新昵称', avatarRgb: null })).json().user.avatar, null)
    const readBookmarks = (auth) =>
        app.inject({ url: '/api/v1/bookmarks', headers: auth ? { authorization: `Bearer ${auth}` } : {} })
    const writeBookmarks = (changes, auth = session) => post('bookmarks', { changes }, auth)
    const firstBookmark = {
        id: randomUUID(),
        title: '文档',
        url: 'https://example.com/docs',
        folderPath: ['书签栏', '工作', '文档'],
    }
    const secondBookmark = { id: randomUUID(), title: '主页', url: 'https://example.com/' }
    const addBookmark = (bookmark) => ({ type: 'add', bookmark })
    assert.equal((await readBookmarks()).statusCode, 401)
    assert.equal((await writeBookmarks([addBookmark(firstBookmark)], '')).statusCode, 401)
    assert.equal((await writeBookmarks([addBookmark({ ...firstBookmark, url: 'file:///local' })])).statusCode, 400)
    assert.equal((await writeBookmarks([addBookmark({ ...firstBookmark, ownerId: 'operator' })])).statusCode, 400)
    assert.equal(
        (await writeBookmarks([addBookmark({ ...firstBookmark, folderPath: Array(13).fill('目录') })])).statusCode,
        400,
    )
    const bookmarkWrites = await Promise.all(
        [firstBookmark, secondBookmark].map((item) => writeBookmarks([addBookmark(item)])),
    )
    assert.deepEqual(
        bookmarkWrites.map((reply) => reply.statusCode),
        [200, 200],
    )
    assert.deepEqual(new Set((await readBookmarks(session)).json().bookmarks), new Set([firstBookmark, secondBookmark]))
    assert.deepEqual((await readBookmarks(token)).json(), { bookmarks: [] })
    const edited = { ...secondBookmark, title: '更新的主页', url: 'https://example.org/' }
    const order = await writeBookmarks([
        { type: 'edit', id: edited.id, title: edited.title, url: edited.url },
        { type: 'move', id: edited.id, beforeId: firstBookmark.id },
    ])
    assert.deepEqual(order.json(), { bookmarks: [edited, firstBookmark] })
    assert.deepEqual((await readBookmarks(session)).json(), order.json())
    assert.deepEqual((await readBookmarks(token)).json(), { bookmarks: [] })
    for (const host of ['127.0.0.1', 'intranet.local', 'example.com/path']) {
        const response = await app.inject(`/api/v1/bookmark-icon?host=${encodeURIComponent(host)}`)
        assert.equal(response.statusCode, 400)
    }
    await writeBookmarks([{ type: 'remove', id: firstBookmark.id }], token)
    assert.ok((await readBookmarks(session)).json().bookmarks.some(({ id }) => id === firstBookmark.id))
    assert.deepEqual((await writeBookmarks([{ type: 'remove', id: firstBookmark.id }])).json(), {
        bookmarks: [edited],
    })
    assert.deepEqual((await writeBookmarks([addBookmark(firstBookmark), addBookmark(secondBookmark)])).json(), {
        bookmarks: [edited],
    })
    const board = (token) => app.inject({ url: '/api/v1/project-todos', headers: { authorization: `Bearer ${token}` } })
    const createProject = (title) =>
        post('project-todos', { revision: 0, command: { type: 'project.create', id: randomUUID(), title } }, session)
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
    })
    await t.test('旧数据初始化、独立设备增量合并、幂等回执、恢复保护与账号隔离', async () => {
        const changes = async (body, auth = token) => {
            // Exercise the two devices from separate loopback addresses under normal rate limits.
            const response = await app.inject({
                method: 'POST',
                url: '/api/v1/project-todos/changes',
                payload: body,
                headers: { authorization: 'Bearer ' + auth },
                remoteAddress: '127.0.0.2',
            })
            assert.equal(response.statusCode, 200, response.body)
            return response.json()
        }
        const pull = (since = 0) => changes({ pull: { since } })
        const send = (command, base = null, operation = randomUUID()) =>
            changes({ send: { operation, revision: 1, body: { command, base } } })
        const pid = randomUUID(),
            id = randomUUID()
        const original = { type: 'project.create', id: pid, title: '新项目' }
        await post('project-todos', { revision: 0, command: original }, token)
        const { backfillTodoStreams } = await import('../dist/modules/project-todos/changes.js')
        assert.equal(await backfillTodoStreams(db), 2)
        const [[seed]] = await db.execute('SELECT COUNT(*) n FROM aye_todo_changes')
        assert.equal(await backfillTodoStreams(db), 2)
        const [[repeat]] = await db.execute('SELECT COUNT(*) n FROM aye_todo_changes')
        assert.equal(seed.n, repeat.n)
        // Simulate a write by the old API between the migration and the service restart.
        const oldId = randomUUID()
        const legacyProject = { id: oldId, title: '过渡项目', archived: false, tasks: [] }
        await db.execute(
            "UPDATE aye_project_todos SET revision=revision+1,projects=? WHERE owner_id=(SELECT id FROM aye_users WHERE username='operator')",
            [JSON.stringify([legacyProject])],
        )
        const duringUpgrade = await pull()
        assert.ok(duringUpgrade.entries.some((e) => e.id === pid && e.value === null))
        assert.ok(duringUpgrade.entries.some((e) => e.id === oldId && e.value?.title === legacyProject.title))
        await db.execute(
            "UPDATE aye_project_todos SET revision=revision+1,projects=? WHERE owner_id=(SELECT id FROM aye_users WHERE username='operator')",
            [JSON.stringify([{ ...legacyProject, id: pid, title: original.title }])],
        )
        const deviceA = await pull(duringUpgrade.through)
        assert.ok(deviceA.entries.some((e) => e.id === oldId && e.value === null))
        assert.equal(deviceA.entries.find((e) => e.kind === 'project').value.title, '新项目')
        const command = { type: 'task.create', projectId: pid, id, title: '初稿' }
        const op = randomUUID()
        const [receipt, simultaneous] = await Promise.all([send(command, null, op), send(command, null, op)])
        assert.deepEqual(receipt, simultaneous)
        assert.equal(receipt.status, 'saved')
        assert.deepEqual(await send(command, null, op), receipt)
        assert.equal(
            (
                await post(
                    'project-todos/changes',
                    {
                        send: {
                            operation: op,
                            revision: 1,
                            body: { command: { ...command, title: '重写' }, base: null },
                        },
                    },
                    token,
                )
            ).statusCode,
            409,
        )
        const delta = await pull(deviceA.through)
        assert.equal(delta.entries.length, 1)
        const base = delta.entries[0].value
        const edit = { type: 'task.edit', projectId: pid, id, title: '已校对', description: '', dueDate: null }
        assert.equal((await send(edit, base)).status, 'saved')
        assert.equal((await send({ ...edit, title: base.title, description: '补充' }, base)).status, 'saved')
        const conflict = await send({ ...edit, title: '另一个标题' }, base)
        assert.equal(conflict.status, 'conflict')
        assert.equal(conflict.current.title, edit.title)
        assert.equal(conflict.current.description, '补充')
        const done = { type: 'task.complete', projectId: pid, id, completed: true, completedOn: '2024-01-01' }
        await send(done, conflict.current)
        const task = (await pull()).entries.find((e) => e.kind === 'task').value
        const archiveId = randomUUID(),
            requestId = randomUUID()
        const archive = { type: 'history.archive', projectId: pid, id, archiveId, automatic: false }
        await send(archive, task, requestId)
        assert.equal((await send({ ...archive, archiveId: randomUUID() }, task)).archiveId, archiveId)
        assert.equal((await pull()).entries.find((e) => e.kind === 'history').snapshot.title, edit.title)
        const initialActive = await changes({ pull: { since: 0, phase: 'active' } })
        assert.ok(initialActive.entries.every((e) => e.kind !== 'history'))
        await send({ type: 'history.restore', archiveId }, task)
        const initialHistory = await changes({
            pull: { since: 0, through: initialActive.through, phase: 'history' },
        })
        assert.deepEqual(
            initialHistory.entries.map((e) => e.id),
            [archiveId],
        )
        assert.equal(initialHistory.entries[0].restored, null)
        const afterRestore = await changes({ pull: { since: 0, phase: 'active' } })
        assert.ok(afterRestore.entries.some((e) => e.id === archiveId && e.restored))
        await send(archive, task, requestId)
        assert.equal((await send({ ...archive, automatic: true }, task)).status, 'conflict')
        const restored = await pull()
        assert.ok(restored.entries.find((e) => e.kind === 'history').restored)
        assert.equal(
            (await changes({ pull: { since: 0 } }, session)).entries.some((e) => e.id === id),
            false,
        )
        assert.equal((await board(token)).json().projects[0].tasks[0].title, edit.title)
        assert.equal(
            (await changes({ pull: { since: 0, through: deviceA.through } })).entries.some((e) => e.id === id),
            false,
        )
        assert.equal((await pull(restored.through)).entries.length, 0)
        const more = Array.from({ length: 110 }, (_, i) => ({
            id: randomUUID(),
            title: '批次' + i,
            description: '大'.repeat(675),
            completed: false,
            dueDate: null,
        }))
        const project = { id: pid, title: original.title, archived: false, tasks: [task, ...more] }
        const version = (await board(token)).json().revision
        const large = await post(
            'project-todos',
            { revision: version, command: { type: 'board.replace', projects: [project] } },
            token,
        )
        assert.equal(large.json().status, 'saved')
        const page = await pull(restored.through)
        assert.ok(page.next)
        assert.equal(page.entries.length, 100)
        assert.equal((await send({ ...command, id: randomUUID(), description: '很长'.repeat(750) })).status, 'saved')
        const page2 = await changes({
            pull: { since: restored.through, through: page.through, after: page.next },
        })
        assert.equal(page2.next, null)
        assert.equal(page2.entries.length, 10)
        assert.equal((await pull(page.through)).entries.length, 1)
        const { contentHash } = await import('../dist/modules/project-todos/changes.js')
        const edited = (await board(token)).json().projects[0]
        for (let i = 0; i < 5; i++) {
            const created = { ...command, id: randomUUID(), description: '很长'.repeat(750) }
            assert.equal((await send(created)).status, 'saved')
            edited.tasks.push({
                id: created.id,
                title: created.title,
                description: created.description,
                dueDate: null,
                completed: false,
            })
        }
        assert.equal((await board(token)).json().code, 'upgrade_required')
        assert.equal(
            (
                await post(
                    'project-todos',
                    { revision: version + 1, command: { type: 'board.replace', projects: [] } },
                    token,
                )
            ).json().code,
            'upgrade_required',
        )
        const baseProject = {
            id: pid,
            title: original.title,
            archived: false,
            taskDigest: contentHash(edited.tasks),
        }
        assert.equal((await send({ type: 'project.delete', id: pid }, baseProject)).status, 'saved')
        assert.deepEqual((await board(token)).json().projects, [])
    })
    await t.test('归档按日期和账号隔离，支持查询、恢复和修订冲突', async (t) => {
        const now = Date.UTC(2026, 3, 30, 12)
        // Freeze only the application clock. MySQL's session and restoration timestamps use its own clock.
        t.mock.timers.enable({ apis: ['Date'], now })
        const project = boards[0].board.projects[0]
        const completed = (title, completedOn) => ({
            id: randomUUID(),
            title,
            description: '归档说明',
            dueDate: '2026-05-01',
            completed: true,
            ...(completedOn && { completedOn }),
            plan: {
                checklist: [{ id: randomUUID(), title: '核对原件', completed: true }],
                link: null,
            },
        })
        const automatic = completed('完成满三个月 %', '2026-01-31')
        const later = completed('未满三个月', '2026-02-01')
        const month = completed('完成满一个月', '2026-03-31')
        const week = completed('完成满七天', '2026-04-23')
        const recent = completed('最近完成', '2026-04-24')
        const undated = completed('无完成日期')
        const pending = { id: randomUUID(), title: '尚未完成', description: '', completed: false, dueDate: null }
        const tasks = [automatic, later, month, week, recent, undated, pending]
        const replace = (revision, tasks, auth = session) =>
            post(
                'project-todos',
                { revision, command: { type: 'board.replace', projects: [{ ...project, tasks }] } },
                auth,
            )
        const readArchive = (suffix = '', auth = session) =>
            app.inject({
                url: `/api/v1/project-todos/archive${suffix}`,
                headers: auth ? { authorization: `Bearer ${auth}` } : {},
            })
        const archive = (revision, scope) => post('project-todos/archive', { revision, scope }, session)
        const restore = (revision, archiveId, auth = session) =>
            post('project-todos/archive/restore', { revision, archiveId }, auth)

        assert.equal((await replace(1, tasks)).json().status, 'saved')
        const current = (await board(session)).json()
        assert.equal(current.revision, 3)
        assert.deepEqual(
            current.projects[0].tasks.map((task) => task.id),
            tasks.slice(1).map((task) => task.id),
        )
        assert.equal((await board(session)).json().revision, 3, '重复读取不生成第二份历史')
        assert.equal((await readArchive('', null)).statusCode, 401)
        const first = (await readArchive('?search=%25')).json()
        assert.equal(first.total, 1)
        assert.equal(first.items[0].title, automatic.title)
        assert.match(first.items[0].archivedAt, /T.*Z$/)
        assert.equal(first.items[0].task, undefined)
        const archiveId = first.items[0].id
        assert.deepEqual((await readArchive(`/detail?archiveId=${archiveId}`)).json(), { task: automatic })
        assert.equal((await readArchive(`/detail?archiveId=${archiveId}`, token)).statusCode, 404)
        assert.equal((await readArchive('', token)).json().total, 0)
        assert.equal((await restore((await board(token)).json().revision, archiveId, token)).statusCode, 404)
        assert.equal((await archive(2, 'all')).json().status, 'conflict')
        const collided = await replace(3, tasks)
        assert.equal(collided.statusCode, 409)
        assert.equal(collided.json().code, 'archived_task_in_board')
        assert.equal((await board(session)).json().revision, 3)
        assert.equal((await archive(3, 'olderThanMonth')).json().archived, 2)
        const weekArchive = await archive(4, 'olderThanWeek')
        assert.equal(weekArchive.statusCode, 200, '完成满七天归档应能写入当前 MySQL 版本')
        assert.equal(weekArchive.json().archived, 1)
        assert.deepEqual(
            (await board(session)).json().projects[0].tasks.map((task) => task.id),
            [recent.id, undated.id, pending.id],
        )
        assert.equal((await archive(5, 'all')).json().archived, 2)
        assert.equal((await archive(6, 'all')).json().archived, 0)
        const page = (await readArchive('?limit=1&page=1')).json()
        assert.equal(page.page, 1)
        assert.equal(page.total, 6)
        assert.equal(page.items[0].title, week.title)
        const filtered = (await readArchive(`?month=2026-04&projectId=${project.id}`)).json()
        assert.equal(filtered.total, 2)
        assert.deepEqual((await readArchive('/stats')).json(), {
            total: 6,
            months: [
                { month: '2026-04', count: 2 },
                { month: '2026-03', count: 1 },
                { month: '2026-02', count: 1 },
                { month: '2026-01', count: 1 },
            ],
            projects: [{ id: project.id, title: project.title, count: 6 }],
        })
        assert.equal((await restore(5, archiveId)).json().status, 'conflict')
        const restored = (await restore(6, archiveId)).json()
        assert.deepEqual(
            restored.board.projects[0].tasks.find((task) => task.id === automatic.id),
            automatic,
        )
        // 用显式 UTC 时间验证月末边界，避免测试受数据库所在机器的当前日期影响。
        const setRestoredAt = (time) =>
            db.execute('UPDATE aye_project_todo_archive SET restored_at=? WHERE owner_id=? AND id=?', [
                time,
                user.id,
                archiveId,
            ])
        await setRestoredAt('2026-02-01 00:00:00')
        assert.equal((await board(session)).json().revision, 7, '恢复未满三个月时受保护')
        assert.equal((await readArchive('/stats')).json().total, 5)
        assert.equal((await readArchive(`/detail?archiveId=${archiveId}`)).statusCode, 404)
        await setRestoredAt('2026-01-31 23:59:59')
        assert.equal((await board(session)).json().revision, 8, '一月末恢复的任务在四月末重新自动归档')
        assert.equal((await restore(8, archiveId)).json().status, 'saved')
        assert.equal((await archive(9, 'all')).json().archived, 1, '恢复保护期内仍可手动归档')
        assert.equal(
            (await readArchive('?search=%25')).json().items[0].id,
            archiveId,
            '同一待办再次归档复用同一历史条目',
        )
    })
    const markdown = '# 独立测试\n\n正文'
    const hash = createHash('sha256').update(markdown).digest('hex')
    const habit = {
        id: randomUUID(),
        title: '晨练',
        plan: {
            start: '2026-01-01',
            weeks: 0,
            weekdays: [1, 2, 3, 4, 5, 6, 0],
            sections: ['', '', '', '', '', '', ''],
            noteId: '',
            activities: [],
            pinned: false,
            archived: false,
        },
        period: 'week',
        unit: 'times',
        target: 3,
        paused: false,
        records: [{ id: randomUUID(), date: '2026-12-07', amount: 1 }],
    }
    const readChanges = (query = '', auth = session) =>
        app.inject({
            url: `/api/v1/habits/changes${query}`,
            headers: auth ? { authorization: `Bearer ${auth}` } : {},
        })
    const writeChanges = (revision, changes, auth = session) => post('habits/changes', { revision, changes }, auth)
    const { id: habitId, records: oldRecords, ...goal } = habit
    const initial = [
        { type: 'goal', habitId, value: { ...goal, position: 0 } },
        { type: 'record', habitId, recordId: oldRecords[0].id, value: { date: oldRecords[0].date, amount: 1 } },
    ]
    const firstWrites = await Promise.all([writeChanges(0, initial), writeChanges(0, initial)])
    assert.deepEqual(firstWrites.map((response) => response.json().status).sort(), ['conflict', 'saved'])
    const makeRecord = () => ({
        type: 'record',
        habitId,
        recordId: randomUUID(),
        value: { date: '2026-12-08', amount: 1 },
    })
    const record = makeRecord()
    assert.equal((await readChanges('', null)).statusCode, 401)
    assert.equal((await writeChanges(0, [record], null)).statusCode, 401)
    assert.equal((await readChanges('?owner=member1')).statusCode, 400)
    assert.equal((await readChanges('?offset=200')).statusCode, 400)
    assert.equal((await writeChanges(0, [record], token)).statusCode, 400, 'admin cannot access member goal')
    assert.equal((await writeChanges(1, [record, record])).statusCode, 400)
    assert.equal((await writeChanges(1, [{ ...record, value: { ...record.value, amount: 2 } }])).statusCode, 400)
    assert.deepEqual((await readChanges('?since=0')).json(), {
        status: 'ready',
        revision: 1,
        reset: false,
        nextOffset: null,
        changes: initial,
    })
    assert.deepEqual((await writeChanges(1, [record])).json(), { status: 'saved', revision: 2 })
    assert.deepEqual((await readChanges('?since=1')).json(), {
        status: 'ready',
        revision: 2,
        reset: false,
        nextOffset: null,
        changes: [record],
    })
    assert.equal((await writeChanges(2, [{ ...initial[1], value: null }])).json().status, 'saved')
    assert.deepEqual((await readChanges('?since=2')).json().changes, [
        { type: 'record', habitId, recordId: oldRecords[0].id, value: null },
    ])
    assert.deepEqual((await readChanges('?since=0')).json().reset, false)
    assert.deepEqual((await readChanges('', token)).json(), {
        status: 'ready',
        revision: 0,
        reset: true,
        nextOffset: null,
        changes: [],
    })
    const batch = Array.from({ length: 256 }, makeRecord)
    assert.equal((await writeChanges(3, [...batch, makeRecord()])).statusCode, 400)
    const competing = (await Promise.all([writeChanges(3, batch), writeChanges(3, batch)])).map((response) =>
        response.json(),
    )
    assert.deepEqual(competing.map(({ status }) => status).sort(), ['conflict', 'saved'])
    const firstPage = (await readChanges('?since=3')).json()
    assert.equal(firstPage.changes.length, 200)
    assert.equal(firstPage.nextOffset, 200)
    const secondPage = (await readChanges('?since=3&through=4&offset=200')).json()
    assert.equal(secondPage.changes.length, 56)
    assert.equal(secondPage.nextOffset, null)
    assert.equal(new Set([...firstPage.changes, ...secondPage.changes].map(({ recordId }) => recordId)).size, 256)
    assert.equal((await writeChanges(4, [makeRecord()])).json().status, 'saved')
    assert.deepEqual((await readChanges('?since=3&through=4&offset=200')).json(), { status: 'conflict' })
    assert.equal((await writeChanges(5, [{ type: 'goal', habitId, value: null }])).json().status, 'saved')
    const deleted = (await readChanges('?since=5')).json()
    assert.equal(deleted.changes.length, 200)
    assert.ok(deleted.changes.every(({ value }) => value === null))
    assert.equal((await writeChanges(6, [initial[0]])).statusCode, 400)
    assert.deepEqual((await readChanges('?since=6')).json().changes, [])

    const note = {
        id: randomUUID(),
        kind: 'document',
        title: '笔记',
        parentId: null,
        hash,
        updatedAt: 1,
        deletedAt: null,
    }
    const readNote = (name, identity) =>
        app.inject({
            url: `/api/v1/notes/${name}`,
            headers: identity ? { authorization: `Bearer ${identity}` } : {},
        })
    const catalog = (revision, entries) => post('notes/catalog', { revision, entries }, session)
    assert.equal((await readNote('catalog')).statusCode, 401)
    assert.deepEqual((await readNote('catalog', session)).json(), {
        revision: 0,
        entries: [],
        directoryMetadata: true,
    })
    assert.equal((await catalog(0, [note])).statusCode, 409)
    assert.equal((await post('notes/body', { hash, markdown: 'wrong' }, session)).statusCode, 400)
    assert.equal((await post('notes/body', { hash, markdown }, session)).statusCode, 200)
    assert.equal((await post('notes/body', { hash, markdown }, session)).statusCode, 200)
    assert.deepEqual((await readNote(`body?hash=${hash}`, session)).json(), { markdown })
    assert.equal((await readNote(`body?hash=${hash}`, token)).statusCode, 404)
    assert.equal((await post('notes/catalog', { revision: 0, entries: [note] }, token)).statusCode, 409)
    assert.equal((await catalog(0, [{ ...note, id: '00000000-0000-0000-0000-000000000000' }])).statusCode, 400)
    assert.equal((await catalog(0, [{ ...note, parentId: note.id }])).statusCode, 400)
    assert.equal((await catalog(0, [{ ...note, rank: 240 }])).statusCode, 400)
    assert.equal((await catalog(0, [{ ...note, favorite: 'yes' }])).statusCode, 400)
    note.rank = 2
    note.favorite = true
    const noteWrites = await Promise.all([catalog(0, [note]), catalog(0, [{ ...note, title: '另一版本' }])])
    const noteResults = noteWrites.map((response) => response.json())
    assert.deepEqual(noteResults.map((result) => result.status).sort(), ['conflict', 'saved'])
    assert.deepEqual(noteResults[0].catalog, noteResults[1].catalog)
    const savedCatalog = noteResults[0].catalog
    assert.equal(savedCatalog.entries[0].rank, 2)
    assert.equal(savedCatalog.entries[0].favorite, true)
    assert.deepEqual((await catalog(0, savedCatalog.entries)).json(), {
        status: 'saved',
        catalog: savedCatalog,
    })
    assert.deepEqual((await readNote('catalog', token)).json(), {
        revision: 0,
        entries: [],
        directoryMetadata: true,
    })
    assert.deepEqual((await readNote('catalog', session)).json(), { ...savedCatalog, directoryMetadata: true })
    await db.execute('UPDATE aye_note_bodies SET retained_at=CURRENT_TIMESTAMP-INTERVAL 2 DAY WHERE owner_id=?', [
        user.id,
    ])
    await pruneNoteBodies(db)
    assert.deepEqual((await readNote(`body?hash=${hash}`, session)).json(), { markdown })
    const removedCatalog = (await catalog(savedCatalog.revision, [])).json()
    assert.equal(removedCatalog.status, 'saved')
    assert.deepEqual(removedCatalog.catalog.entries, [])
    assert.equal((await catalog(savedCatalog.revision, savedCatalog.entries)).json().status, 'conflict')
    await pruneNoteBodies(db)
    assert.equal((await readNote(`body?hash=${hash}`, session)).statusCode, 200)
    await db.execute('UPDATE aye_note_bodies SET retained_at=CURRENT_TIMESTAMP-INTERVAL 2 DAY WHERE owner_id=?', [
        user.id,
    ])
    await pruneNoteBodies(db)
    assert.equal((await readNote(`body?hash=${hash}`, session)).statusCode, 404)
    await db.execute('UPDATE aye_sessions SET created_at=UTC_TIMESTAMP()-INTERVAL 30 DAY WHERE digest=?', [sessionKey])
    assert.equal((await me()).statusCode, 401)
    assert.equal((await edit({ nickname: '过期' })).statusCode, 401)
    await db.execute(
        'UPDATE aye_sessions SET created_at=UTC_TIMESTAMP()-INTERVAL 7 DAY,expires_at=UTC_TIMESTAMP() WHERE digest=?',
        [sessionKey],
    )
    assert.equal((await me()).statusCode, 401)
    assert.equal((await edit({ nickname: '过期' })).statusCode, 401)
    assert.equal((await validity()).duration, 7 * 86400)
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
        ['auth.login', 'invite.create', 'invite.redeem', 'auth.login', 'auth.login', 'auth.login', 'user.disable'],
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

    await t.test('管理概览、筛选、单次会话撤销、公告与权限隔离', async () => {
        const get = (path) =>
            app.inject({ url: '/api/v1/admin/' + path, headers: { authorization: 'Bearer ' + token } })
        const overview = await get('overview')
        assert.equal(overview.statusCode, 200)
        const stats = overview.json()
        assert.equal(stats.users, 2)
        assert.equal((await get('users?page=2')).json().total, 2)
        assert.equal((await get('batches?page=2')).json().total, 1)
        assert.equal((await get('sessions?page=2')).json().total, 1)
        assert.equal((await get('workspaces?page=2')).json().total, 1)
        assert.equal((await get('invites?page=2')).json().total, 1)
        assert.ok((await get('audit?page=2')).json().total > 0)
        assert.equal(stats.trend.length, 30)
        assert.equal(stats.trend.at(-1).logins, 2)
        assert.equal(stats.invites.used, 1)
        assert.equal(stats.owners, 1)
        assert.equal(stats.activity.loginFailures, 1)
        assert.ok(stats.activity.sync.notes.requests > 0)
        assert.equal(stats.recent[0].target_name, username)
        assert.equal((await get('users?status=disabled&batch=ci')).json().total, 1)
        assert.equal((await get('users?status=today')).json().total, 2)
        assert.equal((await get('audit?from=' + stats.today + '&to=' + stats.today)).json().total, 7)
        assert.equal((await get('workspaces')).json().total, 1)
        const issued = (await post('admin/invites', { batch: 'next', count: 21, days: 1 }, token)).json().codes
        assert.equal(issued.length, 21)
        assert.equal((await get('batches?search=next')).json().items[0].available, 21)
        const query = 'invites?status=expiring&batch=next'
        const pageOne = (await get(query)).json()
        const pageTwo = (await get(query + '&page=2')).json()
        assert.equal(pageOne.total, 21)
        assert.equal(pageOne.items.length, 20)
        assert.equal(pageOne.more, true)
        assert.equal(pageTwo.items.length, 1)
        assert.equal(pageTwo.more, false)
        assert.equal(new Set([...pageOne.items, ...pageTwo.items].map((row) => row.id)).size, 21)
        assert.equal((await post('admin/update-user', { id: user.id, action: 'enable' }, token)).statusCode, 200)
        const first = (await login(username)).json().token
        const second = (await login(username)).json().token
        const list = await get('sessions?match=exact&search=' + username)
        assert.equal(list.json().total, 2)
        for (const value of [first, second, digest(first), digest(second)]) assert.ok(!list.body.includes(value))
        const { id, user_id: userId } = list.json().items[0]
        const admin = (await get('sessions?search=operator')).json().items[0]
        assert.equal(
            (await post('admin/revoke-session', { id: admin.id, userId: admin.user_id }, token)).statusCode,
            403,
        )
        const restricted = await buildApp(db, {
            config: readServerConfig({
                AYE_ADMIN_WRITES: JSON.stringify({ [admin.user_id]: [] }),
                AYE_ANNOUNCEMENT: 'Maintenance',
            }),
        })
        try {
            const headers = { authorization: 'Bearer ' + token }
            assert.equal((await restricted.inject({ url: '/api/v1/me', headers })).json().announcement, 'Maintenance')
            assert.deepEqual(
                (await restricted.inject({ url: '/api/v1/admin/batches', headers })).json().permissions,
                [],
            )
            for (const [path, payload] of [
                ['revoke-session', { id, userId }],
                ['update-user', { id: userId, action: 'disable' }],
                ['invites', { count: 1, days: 1, batch: 'deny' }],
            ]) {
                assert.equal(
                    (await restricted.inject({ method: 'POST', url: '/api/v1/admin/' + path, headers, payload }))
                        .statusCode,
                    403,
                )
            }
        } finally {
            await restricted.close()
        }
        assert.equal((await post('admin/revoke-session', { id, userId }, token)).statusCode, 200)
        assert.equal((await post('admin/revoke-session', { id, userId }, token)).statusCode, 409)
        assert.equal((await get('sessions?search=' + username)).json().total, 1)
        assert.equal((await get('audit?action=user.revokeSession')).json().total, 1)
    })

    await t.test('运维创建和重置管理员；重置撤销旧会话', async () => {
        const username = 'ops_fixture'
        await createAdmin(db, username, password)
        const signedIn = await login(username)
        assert.equal(signedIn.statusCode, 200)
        const original = signedIn.json()
        assert.equal(original.user.role, 'admin')
        await assert.rejects(createAdmin(db, username, secret()), { code: 'ER_DUP_ENTRY' })
        const replacement = secret()
        await resetAdminPassword(db, username, replacement)
        const revoked = await app.inject({
            url: '/api/v1/me',
            headers: { authorization: `Bearer ${original.token}` },
        })
        assert.equal(revoked.statusCode, 401)
        assert.equal((await login(username)).statusCode, 401)
        assert.equal(
            (await post('login', { username, password: replacement, device: 'ci', version: 'test' })).statusCode,
            200,
        )
    })

    if (process.env.AYE_TEST_FANTASY_DESKTOP === '1') {
        await t.test('两份 Windows 本机库经 HTTP 和 MySQL 双向同步梦幻助手', async (desktop) => {
            const { execFile } = await import('node:child_process')
            const { promisify } = await import('node:util')
            const { fileURLToPath } = await import('node:url')
            const { codes } = (await post('admin/invites', { batch: 'desktop', count: 1, days: 1 }, token)).json()
            const name = 'desktop_fixture'
            assert.equal((await post('register', { username: name, password, invite: codes[0] })).statusCode, 200)
            const api = await buildApp(db)
            desktop.after(() => api.close())
            const loginDevice = async (device) => {
                const result = await api.inject({
                    method: 'POST',
                    url: '/api/v1/login',
                    payload: { username: name, password, device, version: 'test' },
                })
                assert.equal(result.statusCode, 200)
                return result.json().token
            }
            const left = await loginDevice('left')
            const right = await loginDevice('right')
            assert.ok(left && right && left !== right)
            const url = await api.listen({ host: '127.0.0.1', port: 0 })
            const env = { ...process.env }
            for (const key of Object.keys(env)) if (key.startsWith('MYSQL_')) delete env[key]
            const { stdout } = await promisify(execFile)(
                'cargo',
                [
                    'test',
                    '--manifest-path',
                    'app/src-tauri/Cargo.toml',
                    '--release',
                    '--locked',
                    'fantasy_mysql_roundtrip',
                    '--',
                    '--ignored',
                    '--nocapture',
                ],
                {
                    cwd: fileURLToPath(new URL('../../', import.meta.url)),
                    windowsHide: true,
                    env: {
                        ...env,
                        AYE_LOCAL_DB_TEST_PORT: new URL(url).port,
                        AYE_LOCAL_LEFT: left,
                        AYE_LOCAL_RIGHT: right,
                    },
                },
            )
            assert.match(stdout, /1 passed; 0 failed/)
            const timing = stdout.match(/fantasy timing [\w =]+/)
            if (timing) desktop.diagnostic(timing[0])
        })
    }
})
