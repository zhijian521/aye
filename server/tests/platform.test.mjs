import assert from 'node:assert/strict'
import test from 'node:test'
import { Writable } from 'node:stream'
import { buildApp } from '../dist/app.js'
import { readServerConfig } from '../dist/platform/config.js'
import { checkDeployment } from '../scripts/check-deployment.mjs'

test('structured request logs exclude query, body, headers, and database error details', async (t) => {
    const chunks = []
    const stream = new Writable({
        write(chunk, _encoding, done) {
            chunks.push(chunk.toString())
            done()
        },
    })
    const db = {
        query: () => {
            throw Object.assign(new Error('not-for-log-sql'), { code: 'ER_NO_SUCH_TABLE' })
        },
    }
    const app = await buildApp(db, { config: readServerConfig({}), logger: { level: 'info', stream } })
    t.after(() => app.close())
    const request = await app.inject({
        url: '/api/v1/health?value=not-for-log-query',
        headers: {
            authorization: 'Bearer not-for-log-auth',
            'x-request-id': 'not-for-log-id',
        },
    })
    assert.equal(request.statusCode, 503)
    assert.equal(request.json().code, 'service_unavailable')
    const id = request.headers['x-request-id']
    assert.match(id, /^[a-f0-9-]{36}$/)
    const unmatched = await app.inject({ url: '/not-for-log-path' })
    assert.equal(unmatched.statusCode, 404)
    const rejected = await app.inject({
        method: 'POST',
        url: '/api/v1/login',
        payload: { value: 'not-for-log-body' },
    })
    assert.equal(rejected.statusCode, 400)
    assert.equal(rejected.json().code, 'invalid_input')
    const protectedRequest = await app.inject({ url: '/api/v1/admin/users' })
    assert.equal(protectedRequest.statusCode, 401)
    assert.deepEqual(protectedRequest.json(), { error: '请重新登录', code: 'sign_in_required' })
    const output = chunks.join('')
    assert.doesNotMatch(output, /not-for-log/)
    const entries = output
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    assert.ok(
        entries.some(
            (entry) => entry.reqId === id && entry.route === '/api/v1/health' && entry.failure === 'ER_NO_SUCH_TABLE',
        ),
    )
    assert.ok(
        entries.some(
            (entry) =>
                entry.reqId === id &&
                entry.route === '/api/v1/health' &&
                entry.method === 'GET' &&
                entry.status === 503 &&
                Number.isInteger(entry.durationMs),
        ),
    )
    assert.ok(entries.some((entry) => entry.route === 'unmatched' && entry.status === 404))
})

test('release check distinguishes readiness, upstream failures and non-Aye responses', async () => {
    const ready = { service: 'aye', apiVersion: 1, status: 'ready' }
    const probes = []
    const results = await checkDeployment('4015', 'https://aye.example.org', async (url, options) => {
        assert.equal(options.redirect, 'error')
        assert.ok(options.signal instanceof AbortSignal)
        probes.push(url.href)
        return url.hostname === '127.0.0.1' ? Response.json(ready) : new Response('bad gateway', { status: 502 })
    })
    assert.deepEqual(probes.sort(), ['http://127.0.0.1:4015/api/v1/health', 'https://aye.example.org/api/v1/health'])
    assert.deepEqual(
        results.map(({ ok, detail }) => [ok, detail]),
        [
            [true, 'ready'],
            [false, 'HTTP 502'],
        ],
    )
    const [badJson] = await checkDeployment('4015', undefined, async () => new Response('<html>'))
    assert.equal(badJson.ok, false)
    const [other] = await checkDeployment('4015', undefined, async () => Response.json({ ...ready, apiVersion: 2 }))
    assert.equal(other.ok, false)
    await assert.rejects(checkDeployment('4015', 'https://user:pass@aye.example.org'))
    await assert.rejects(checkDeployment('70000'))
})
