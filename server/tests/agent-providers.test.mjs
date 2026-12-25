import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from '../dist/app.js'
import { digest } from '../dist/security.js'

test('provider snapshots require a current session and reject credentials and history', async (t) => {
    const firstToken = 'm'.repeat(43)
    const secondToken = 'a'.repeat(43)
    const users = new Map([
        [digest(firstToken), { id: 'one', role: 'member' }],
        [digest(secondToken), { id: 'two', role: 'admin' }],
    ])
    const snapshots = new Map()
    let writes = 0
    const execute = async (sql, [id, revision, providers]) => {
        if (sql.includes('FROM aye_sessions s JOIN aye_users')) return [users.has(id) ? [users.get(id)] : []]
        if (sql.startsWith('SELECT user_id FROM aye_sessions'))
            return [users.has(id) ? [{ user_id: users.get(id).id }] : []]
        if (sql.includes('FROM aye_users WHERE id=')) return [[...users.values()].filter((user) => user.id === id)]
        if (sql.startsWith('SELECT digest FROM aye_sessions')) return [users.has(id) ? [{ digest: id }] : []]
        assert.ok(['one', 'two'].includes(id))
        if (sql.startsWith('SELECT revision,providers FROM aye_agent_providers WHERE owner_id='))
            return [snapshots.has(id) ? [snapshots.get(id)] : []]
        assert.match(sql, /^INSERT INTO aye_agent_providers/)
        snapshots.set(id, { revision, providers })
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
    const url = '/api/v1/agent/providers'
    const headers = (token) => (token ? { authorization: 'Bearer ' + token } : {})
    const read = (token) => app.inject({ url, headers: headers(token) })
    const save = (token, payload) => app.inject({ url, method: 'POST', headers: headers(token), payload })
    const provider = {
        name: 'Model service',
        keyBundle: 'v2.' + 'a'.repeat(80),
        baseUrl: 'https://models.example/v1',
        model: 'main',
        models: ['another'],
        contextWindow: 32768,
        effort: 'high',
        modelSettings: { another: { effort: 'low', contextWindow: 8192 } },
    }
    const payload = { revision: 0, providers: [provider] }
    assert.equal((await read()).statusCode, 401)
    assert.equal((await save('x'.repeat(43), payload)).statusCode, 401)
    for (const extra of [
        { apiKey: 'secret' },
        { credentialId: 'opaque' },
        { keyBundle: undefined },
        { keyBundle: 'plain' },
        { keyBundle: 'v1.' + 'a'.repeat(80) },
        { keyBundle: 'v2.' + 'a'.repeat(81) },
        { keyBundle: 'v3.' + 'a'.repeat(80) },
        { keyBundle: 'v2.' + 'a'.repeat(262144) },
        { keyBundle: { secret: 'plain' } },
        { baseUrl: 'https://models.example/v1?key=secret' },
    ]) {
        assert.equal((await save(firstToken, { ...payload, providers: [{ ...provider, ...extra }] })).statusCode, 400)
    }
    for (const extra of [{ ownerId: 'two' }, { messages: ['private'] }, { projects: [] }, { assistant: {} }]) {
        assert.equal((await save(firstToken, { ...payload, ...extra })).statusCode, 400)
    }
    for (const modelSettings of [{ missing: {} }, { main: {} }, { another: { apiKey: 'secret' } }]) {
        assert.equal(
            (await save(firstToken, { ...payload, providers: [{ ...provider, modelSettings }] })).statusCode,
            400,
        )
    }
    assert.equal(
        (await save(firstToken, { ...payload, providers: [provider, { ...provider, keyBundle: undefined }] }))
            .statusCode,
        400,
    )
    assert.equal(writes, 0)
    const snapshot = { ...payload, revision: 1 }
    assert.deepEqual((await save(firstToken, payload)).json(), { status: 'saved', snapshot })
    assert.deepEqual((await save(firstToken, payload)).json(), { status: 'saved', snapshot })
    assert.deepEqual((await save(firstToken, { ...payload, providers: [] })).json(), {
        status: 'conflict',
        snapshot,
    })
    assert.deepEqual((await read(firstToken)).json(), snapshot)
    assert.deepEqual((await read(secondToken)).json(), { revision: 0, providers: [] })
    assert.equal(writes, 1)
    assert.deepEqual((await save(firstToken, { revision: 1, providers: [] })).json(), {
        status: 'saved',
        snapshot: { revision: 2, providers: [] },
    })
    users.delete(digest(firstToken))
    assert.equal((await save(firstToken, { revision: 2, providers: [] })).statusCode, 401)
})
