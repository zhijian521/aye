import assert from 'node:assert/strict'
import test from 'node:test'
import contract from './fixtures/fantasy-delta.json' with { type: 'json' }
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { digest } from '../dist/security.js'
import { buildApp } from '../dist/app.js'

// 用临时库验证路由、权限、事务和重试，真实 MySQL 的并发锁另由 accounts-mysql 覆盖。
async function service(t) {
    const tokens = ['x'.repeat(43), 'y'.repeat(43)]
    const users = new Map(tokens.map((token, i) => [digest(token), { id: 'member' + i, role: 'member' }]))
    const db = new DatabaseSync(':memory:')
    db.exec(
        'CREATE TABLE aye_fantasy_changes(owner_id,seq,operation,digest,payload,created_at DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(owner_id,seq), UNIQUE(owner_id,operation));CREATE TABLE aye_fantasy_records(owner_id,record_key,kind,seq,payload, PRIMARY KEY(owner_id,record_key))',
    )
    db.exec('CREATE TABLE aye_fantasy_devices(owner_id,device,seq, PRIMARY KEY(owner_id,device))')
    db.function('UNIX_TIMESTAMP', (value) => Date.parse(value + 'Z') / 1000)
    db.function('DATE_FORMAT', (value, format) => value.slice(0, format === '%Y-%m' ? 7 : 10))
    const conn = {
        query: () => {},
        beginTransaction: () => db.exec('BEGIN'),
        rollback: () => db.exec('ROLLBACK'),
        commit: () => db.exec('COMMIT'),
        release: () => {},
        execute: async (sql, params) => {
            const key = params[0]
            if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [users.has(key) ? [users.get(key)] : []]
            if (sql.startsWith('SELECT user_id FROM aye_sessions'))
                return [users.has(key) ? [{ user_id: users.get(key).id }] : []]
            if (sql.includes('FROM aye_users WHERE id=')) return [[...users.values()].filter((user) => user.id === key)]
            if (sql.startsWith('SELECT digest FROM aye_sessions')) return [users.has(key) ? [{ digest: key }] : []]
            assert.ok(['member0', 'member1'].includes(key))
            const stmt = db.prepare(
                sql
                    .replace(
                        'ON DUPLICATE KEY UPDATE seq=VALUES(seq), payload=VALUES(payload)',
                        'ON CONFLICT(owner_id,record_key) DO UPDATE SET seq=excluded.seq,payload=excluded.payload',
                    )
                    .replace(
                        'ON DUPLICATE KEY UPDATE seq=VALUES(seq)',
                        'ON CONFLICT(owner_id,device) DO UPDATE SET seq=excluded.seq',
                    )
                    .replace('OCTET_LENGTH(payload)', 'length(CAST(payload AS BLOB))'),
            )
            return [sql.startsWith('SELECT') ? stmt.all(...params) : stmt.run(...params)]
        },
    }
    const app = await buildApp({ ...conn, getConnection: async () => conn })
    t.after(async () => {
        await app.close()
        db.close()
    })
    return async (payload, who = 0, path = 'changes') =>
        typeof payload === 'number'
            ? app.inject({
                  url: '/api/v1/fantasy/events?since=' + payload,
                  headers: who === -1 ? {} : { authorization: 'Bearer ' + tokens[who] },
              })
            : app.inject({
                  method: 'POST',
                  url: '/api/v1/fantasy/' + path,
                  payload,
                  headers: who === -1 ? {} : { authorization: 'Bearer ' + tokens[who] },
              })
}
const send = (since, changes) => ({ send: { since, operation: randomUUID(), changes } })
const role = (name = '测试', base = 0) => ({ kind: 'role', id: 'r', base, value: { id: 'r', name } })
test('梦幻助手按会话分区，操作回执稳定，删除不允许旧设备复活，分页上界固定', async (t) => {
    const call = await service(t)
    const read = { pull: { since: 0 } }
    const first = send(0, [role()])
    for (const payload of [read, first]) {
        assert.equal((await call(payload, -1)).statusCode, 401)
        assert.equal((await call({ ...payload, owner: 'member1' })).statusCode, 400)
    }
    assert.equal((await call(send(0, [role(), role()]))).statusCode, 400)
    assert.equal((await call(send(0, [{ ...role(), id: 'x' }]))).statusCode, 400)
    const saved = { status: 'saved', seq: 1, operation: first.send.operation }
    assert.equal((await call(0, -1)).statusCode, 401)
    const waiting = call(0)
    assert.deepEqual((await call(first)).json(), saved)
    const event = await waiting
    assert.match(event.headers['content-type'], /^text\/event-stream/)
    assert.equal(event.body, 'data: 1\n\n')
    assert.equal((await call(0)).body, 'data: 1\n\n')
    assert.deepEqual((await call(read, 1)).json(), { status: 'ready', through: 0, groups: [] })
    assert.equal((await call(send(0, [role('另一个')]))).json().status, 'conflict')
    assert.equal((await call(send(1, [role('另一个')]))).json().status, 'conflict')
    assert.equal((await call(send(1, [{ ...role('测试', 1), value: null }]))).json().seq, 2)
    assert.deepEqual((await call(first)).json(), saved)
    assert.equal(
        (await call({ ...first, send: { ...first.send, changes: [role('变更')] } })).json().code,
        'fantasy_operation_reused',
    )
    assert.equal((await call(send(2, [role('迟到', 1)]))).json().status, 'conflict')
    assert.deepEqual((await call({ pull: { since: 0, through: 1 } })).json().groups, [
        { seq: 1, operation: first.send.operation, changes: first.send.changes },
    ])
    assert.equal((await call({ pull: { since: 1 } })).json().groups[0].changes[0].value, null)
    assert.equal((await call({ pull: { since: 3 } })).json().status, 'reset')
    assert.deepEqual((await call(first, 1)).json(), saved)
})
test('点卡结算统一按整秒核算，编号、补记、自动计时都不能改变费用规则', async (t) => {
    const call = await service(t)
    const member = role()
    member.id = member.value.id = 'legacy-role-' + 'b'.repeat(32)
    const value = {
        id: 'legacy-session-' + 'a'.repeat(32),
        roleId: member.id,
        occurredOn: '2026-12-01',
        startedAt: 1000,
        seconds: 60,
        unitCoins: 15000,
        costCoins: 1500,
    }
    const request = (v) => call(send(0, [member, { kind: 'session', base: 0, id: v.id, value: v }]))
    for (const patch of [
        { costCoins: 1525 },
        { id: 'regular', costCoins: 1501 },
        { startedAt: null, costCoins: 1501 },
        { automatic: true, lastSeen: 61000, costCoins: 1501 },
        { unbilled: true },
        { costCoins: 1499 },
        { costCoins: 1526 },
        { unitCoins: 1200000, costCoins: 120001 },
    ])
        assert.equal((await request({ ...value, ...patch })).statusCode, 400)
    assert.equal((await request(value)).json().status, 'saved')
    const stored = (await call({ pull: { since: 0 } })).json().groups[0].changes
    assert.deepEqual(stored.find((record) => record.kind === 'session').value, value)
})
test('角色资产必须有唯一标识，同版成长记录与档案相符，历史不占用实物', async (t) => {
    const call = await service(t)
    const ring = { name: '戒指', slot: 'ring', details: '' }
    const draft = {
        id: 'p',
        name: '测试',
        server: '',
        school: '',
        metrics: [],
        equipment: [{ ...ring, assetId: 'a' }],
        pets: [],
    }
    const profile = { kind: 'profile', id: 'p', base: 0, value: { draft, revision: 1, savedAt: '2026-12-01' } }
    const history = { ...profile, kind: 'history', id: 'p:1' }
    for (const patch of [
        { archived: false },
        { equipment: [ring] },
        { pets: [{ assetId: 'a', name: '召唤兽', details: '' }] },
    ]) {
        const value = { ...profile.value, draft: { ...draft, ...patch } }
        assert.equal((await call(send(0, [{ ...profile, value }]))).statusCode, 400)
        assert.equal((await call(send(0, [{ ...history, value }]))).statusCode, 400)
    }
    const changed = { ...profile.value, draft: { ...draft, level: 120 } }
    assert.equal((await call(send(0, [profile, { ...history, value: changed }]))).statusCode, 409)
    assert.equal((await call(send(0, [profile, history]))).json().seq, 1)
    for (const row of [profile, history]) {
        assert.equal((await call(send(1, [{ ...row, base: 1, value: changed }]))).statusCode, 409)
    }
    const second = { ...profile, base: 1, value: { ...changed, revision: 2 } }
    assert.equal((await call(send(1, [second]))).json().seq, 2)
    const later = { ...history, id: 'p:2', value: second.value }
    assert.equal((await call(send(2, [later]))).json().seq, 3)
    const rollback = { ...profile, base: 2 }
    assert.equal((await call(send(3, [rollback]))).json().code, 'fantasy_inconsistent')
    assert.equal((await call(send(3, [rollback, { ...later, base: 3, value: null }]))).json().seq, 4)
})
test('梦幻助手库存、首笔报价与结算一并校验，拒绝重叠扣点', async (t) => {
    const call = await service(t)
    const item = { name: '珍珠', server: '大雁塔', category: '宝石', currency: 'coin' }
    const price = {
        kind: 'price',
        id: 'p',
        base: 0,
        value: { ...item, id: 'p', day: '2026-01-01', amount: 10000, note: '' },
    }
    assert.equal((await call(send(0, [price]))).json().code, 'fantasy_inconsistent')
    const stock = {
        kind: 'stock',
        id: 's',
        base: 0,
        value: { id: 's', name: '珍珠', category: '宝石', owner: '', quantity: 2 },
    }
    assert.equal((await call(send(0, [stock]))).statusCode, 409)
    const session = {
        kind: 'session',
        id: 'a',
        base: 0,
        value: {
            id: 'a',
            roleId: 'r',
            occurredOn: '2026-01-01',
            startedAt: 1000,
            seconds: 600,
            unitCoins: 10000,
            costCoins: 10000,
        },
    }
    const records = [
        role(),
        session,
        price,
        {
            kind: 'item',
            id: JSON.stringify([item.name, item.category, item.server, item.currency]),
            base: 0,
            value: { ...item, iconId: '' },
        },
        stock,
        {
            kind: 'movement',
            id: 'm',
            base: 0,
            value: { id: 'm', itemId: 's', name: '珍珠', category: '宝石', delta: 2 },
        },
    ]
    assert.equal((await call(send(0, records))).json().seq, 1)
    assert.equal(
        (await call(send(1, [{ ...session, id: 'b', value: { ...session.value, id: 'b' } }]))).json().code,
        'fantasy_inconsistent',
    )
    assert.equal((await call({ pull: { since: 0 } })).json().groups.length, 1)
})
test('共享样例核对购入、卖出、撤销及重复出售', async (t) => {
    const call = await service(t)
    for (const batch of contract) {
        const result = await call({ send: batch })
        assert.deepEqual(result.json(), { status: 'saved', seq: batch.since + 1, operation: batch.operation })
        if (batch.since === 1) {
            const second = structuredClone(batch.changes[1])
            second.id = second.value.id = 'another'
            assert.equal((await call(send(2, [second]))).json().code, 'fantasy_inconsistent')
        }
    }
    const history = (await call({ pull: { since: 0 } })).json()
    assert.deepEqual(
        history.groups.map((g) => g.changes),
        contract.map((b) => b.changes),
    )
})
test('角色与目标、点卡关联按整批核对，离线设备不能重新引用已删除的角色', async (t) => {
    const call = await service(t)
    const profile = {
        kind: 'profile',
        id: 'p',
        base: 0,
        value: {
            draft: { id: 'p', name: '小雨', server: '一服', school: '龙宫', metrics: [], equipment: [], pets: [] },
            revision: 1,
            savedAt: '2026-12-01',
        },
    }
    const link = { kind: 'link', id: 'r', base: 0, value: { roleId: 'r', characterId: 'p' } }
    const goal = {
        kind: 'goal',
        id: 'g',
        base: 0,
        value: { kind: 'character', id: 'g', name: '升级', memberIds: ['p'], target: 109, metric: null },
    }
    const remove = (entry) => ({ ...entry, base: 1, value: null })
    assert.equal((await call(send(0, [goal, link, profile, role()]))).json().seq, 1)
    assert.equal((await call(send(1, [remove(profile)]))).json().code, 'fantasy_inconsistent')
    assert.equal((await call(send(1, [remove(profile), remove(goal), remove(link)]))).json().seq, 2)
    for (const record of [link, goal]) {
        assert.equal((await call(send(2, [{ ...record, base: 2 }]))).json().code, 'fantasy_inconsistent')
    }
    assert.equal((await call(send(2, [{ ...profile, base: 2 }]))).json().seq, 3)
    assert.equal(
        (await call(send(3, [{ ...goal, base: 2, value: { ...goal.value, memberIds: ['p', 'p'] } }]))).statusCode,
        400,
    )
    assert.equal(
        (
            await call(
                send(3, [
                    { ...goal, base: 2 },
                    { ...link, base: 2 },
                ]),
            )
        ).json().seq,
        4,
    )
})
test('设备与恢复点按账号隔离，交接不能跳过结算、重叠或重复扣点', async (t) => {
    const call = await service(t)
    const timeline = (user = 0, body = {}) => call(body, user, 'timeline')
    assert.equal((await timeline(-1)).statusCode, 401)
    assert.equal((await timeline(0, { owner: 'b' })).statusCode, 400)
    const first = 'a'.repeat(32),
        second = 'b'.repeat(32)
    const timer = (device, base = 0) => ({
        kind: 'timer',
        id: 'r',
        base,
        value: {
            device,
            id: base ? 'second' : 'first',
            roleId: 'r',
            startedAt: base ? 601000 : 1000,
            unitCoins: 15000,
            occurredOn: '2026-01-01',
            unbilled: false,
        },
    })
    const write = (since, device, changes) => ({ send: { ...send(since, changes).send, device } })
    const open = write(0, first, [role(), timer(first)])
    assert.equal((await call(open)).json().seq, 1)
    const active = timer(second, 1)
    assert.equal((await call(write(1, second, [active]))).statusCode, 409)
    const session = {
        kind: 'session',
        id: 'first',
        base: 0,
        value: {
            id: 'first',
            roleId: 'r',
            occurredOn: '2026-01-01',
            startedAt: 1000,
            seconds: 600,
            unitCoins: 15000,
            costCoins: 15000,
        },
    }
    assert.equal((await call(write(1, second, [session]))).statusCode, 409)
    assert.equal((await call(write(1, first, [active, session]))).statusCode, 409)
    const move = write(1, second, [active, session])
    assert.equal((await call(move)).json().seq, 2)
    assert.equal((await call(move)).json().seq, 2)
    assert.equal((await call(write(1, first, [{ ...active, value: null }, session]))).json().status, 'conflict')
    const view = (await timeline()).json()
    assert.equal(view.latest, 2)
    assert.deepEqual(
        view.points.map((p) => p.seq),
        [1],
    )
    assert.deepEqual(
        view.devices.map((d) => d.device),
        [second, first],
    )
    assert.deepEqual((await timeline(1)).json(), { latest: 0, points: [], devices: [] })
})
