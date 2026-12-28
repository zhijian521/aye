import assert from 'node:assert/strict'
import { api, cleanup, launch, project, stop } from './probe.mjs'
import { mockModel, config } from './model.mjs'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
const absent = join(project, 'should-not-exist')
const stream = new AbortController()
let allowSite = true,
    latencyStarted = false,
    releaseLate
const late = new Promise((resolve) => {
    releaseLate = resolve
})
let fixtureRequests = 0
const events = []
const mock = await mockModel(async (body) => {
    const inputs = body.input ?? []
    const text = JSON.stringify(inputs)
    if (!allowSite) throw Error('site authorization revoked')
    fixtureRequests++
    if (
        String(inputs[0]?.content).includes('P0_TESTER') &&
        text.includes('REJECT_FIXTURE') &&
        !inputs.some((i) => i.type === 'function_call_output')
    ) {
        return {
            tool: 'shell',
            args: { command: "node -e \"require('node:fs').writeFileSync('should-not-exist','test')\"" },
        }
    }
    if (String(inputs[0]?.content).includes('P0_DEVELOPER') && text.includes('LATE_FIXTURE')) {
        latencyStarted = true
        await late
        return { tool: 'write', args: { path: absent, content: 'late' } }
    }
    return { text: 'LIFECYCLE_FIXTURE_DONE' }
})
try {
    const cfg = config(mock.baseURL)
    const proc = await launch(undefined, cfg)
    const url = await proc.url()
    const res = await api(url, '/api/event', { raw: true, signal: stream.signal })
    assert.equal(res.status, 200)
    const task = (async () => {
        let buffer = ''
        for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
            buffer += chunk
            const lines = buffer.split('\n')
            buffer = lines.pop()
            for (const line of lines) if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)))
        }
    })()
    task.catch(() => {})
    const call = async (path, body) => {
        const reply = await api(url, path, body === undefined ? {} : { method: 'POST', body })
        assert(reply.status >= 200 && reply.status < 300, JSON.stringify([path, reply.status, reply.data]))
        return reply.data
    }
    const poll = async (fn) => {
        for (let i = 0; i < 120; i++) {
            const v = await fn()
            if (v) return v
            await delay(60)
        }
        throw Error('condition timed out')
    }
    const root = (await call('/api/session', { id: 'ses_p0_lifecycle', agent: 'manager' })).data.id
    const tester = (await call('/api/session', { parentID: root, agent: 'tester' })).data.id
    await call('/api/session/' + tester + '/prompt', { id: 'msg_p0_reject', text: 'REJECT_FIXTURE' })
    const ask = await poll(() => events.find((e) => e.type === 'permission.asked' && e.data.sessionID === tester))
    const pending = (await call('/api/permission/request')).data
    assert(pending.some((x) => x.id === ask.data.id))
    await call('/api/session/' + tester + '/permission/' + ask.data.id + '/reply', { decision: 'reject' })
    // After rejection, the assistant may receive the error and finish normally. Prove the command didn't run.
    await call('/api/experimental/session/' + tester + '/wait', {})
    assert(!existsSync(absent))
    assert(!events.some((e) => e.type === 'shell.created'))
    const denied = await poll(() => events.find((e) => e.type === 'permission.replied' && e.data.sessionID === tester))
    assert.equal(denied.data.reply, 'reject')
    await poll(() => events.find((e) => e.type === 'session.tool.failed' && e.data.sessionID === tester))
    assert.equal(
        (
            await api(url, '/api/session/' + tester + '/permission/' + ask.data.id + '/reply', {
                method: 'POST',
                body: { decision: 'once' },
            })
        ).status,
        404,
    )
    console.log('denial: permission.replied=reject; no shell; stale approval => 404')

    const developer = (await call('/api/session', { parentID: root, agent: 'developer' })).data.id
    await call('/api/session/' + developer + '/prompt', { id: 'msg_p0_late', text: 'LATE_FIXTURE' })
    await poll(() => latencyStarted)
    allowSite = false
    await call('/api/session/' + developer + '/interrupt', {})
    releaseLate()
    await poll(async () => (await call('/api/session/' + developer)).data.outcome === 'interrupted')
    await delay(400)
    assert(!existsSync(absent))
    assert(!events.some((e) => e.type === 'session.tool.success' && e.data.sessionID === developer))
    const incomingBefore = fixtureRequests
    const revoked = (await call('/api/session', { agent: 'manager' })).data.id
    await call('/api/session/' + revoked + '/prompt', { text: 'Send a request after simulated revocation' })
    await call('/api/experimental/session/' + revoked + '/wait', {})
    assert.equal(fixtureRequests, incomingBefore)
    assert.equal((await call('/api/session/' + revoked)).data.outcome, 'failed')
    console.log('cancellation: interrupted, no late write; simulated site revocation: blocked')
    const beforeCount = mock.count()
    const replay = (await call('/api/session', { id: root, agent: 'developer' })).data
    assert.equal(replay.agent, 'manager')
    assert.equal(mock.count(), beforeCount)
    const logResponse = await api(url, '/api/experimental/session/' + tester + '/log?after=0&follow=false', {
        raw: true,
    })
    const raw = await logResponse.text()
    const log = raw
        .split('\n')
        .filter((x) => x.startsWith('data: '))
        .map((s) => JSON.parse(s.slice(6)))
    console.log(
        'durable log',
        log.length,
        Object.keys(log[0] ?? {}).join(','),
        log.slice(-3).map((l) => [l.type, l.durable?.seq, l.seq]),
    )
    if (log.some((l) => l.durable)) {
        const newest = Math.max(...log.filter((l) => l.durable).map((l) => l.durable.seq))
        const prior = Math.max(0, newest - 3)
        const newer = await api(url, '/api/experimental/session/' + tester + '/log?after=' + prior + '&follow=false', {
            raw: true,
        })
        const subset = (await newer.text())
            .split('\n')
            .filter((x) => x.startsWith('data: '))
            .map((s) => JSON.parse(s.slice(6)))
        const durable = subset.filter((l) => l.durable)
        assert(durable.length > 0)
        assert(durable.every((l) => l.durable.seq > prior))
        const received = new Set(log.filter((l) => l.durable).map((l) => l.durable.aggregateID + ':' + l.durable.seq))
        assert(durable.every((l) => received.has(l.durable.aggregateID + ':' + l.durable.seq)))
        console.log('durable replay: overlapping events deduplicated by aggregate+sequence', durable.length)
    }
    stream.abort()
    await task.catch(() => {})
    const second = await launch(undefined, cfg, {
        XDG_DATA_HOME: join(project, 'separate-db'),
        OPENCODE_SERVER_PASSWORD: 'isolated-test-password',
    })
    const url2 = await second.url()
    const cross = await api(url2, '/api/session/' + root, { password: 'isolated-test-password' })
    const wrong = await api(url2, '/api/session/' + root)
    assert.equal(cross.status, 404)
    assert.equal(wrong.status, 401)
    console.log('scope isolation: 404 across data roots, 401 across server credentials')

    await stop(proc.child)
    const restarted = await launch(undefined, cfg)
    const restored = await restarted.url()
    assert.equal((await api(restored, '/api/session/' + developer)).data.data.outcome, 'interrupted')
    const history = await api(restored, '/api/session/' + tester + '/message')
    assert(history.data.data.some((message) => message.id === 'msg_p0_reject'))
    assert.equal(fixtureRequests, incomingBefore)
    console.log('restart: original history readable; no additional accepted requests')
} finally {
    releaseLate()
    stream.abort()
    mock.close()
    await cleanup()
}
