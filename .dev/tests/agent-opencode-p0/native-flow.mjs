import assert from 'node:assert/strict'
import { api, cleanup, launch, project } from './probe.mjs'
import { mockModel, config } from './model.mjs'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'

const command = (args) => ({ tool: 'shell', args })
const delegate = (agent, prompt) => ({ tool: 'subagent', args: { agent, description: 'P0 ' + agent, prompt } })
const file = join(project, 'remaining.cjs')
const testFile = join(project, 'remaining.test.cjs')
const broken = 'module.exports = (total, done) => total - done;\n'
const fixed = 'module.exports = (total, done) => Math.max(0, total - done);\n'
const tests =
    "const {test}=require('node:test'); const assert=require('node:assert/strict'); const remaining=require('./remaining.cjs');\ntest('normal',()=>assert.equal(remaining(3,2),1));\ntest('overflow',()=>assert.equal(remaining(3,5),0));\n"
writeFileSync(file, 'module.exports = () => 0;\n')
writeFileSync(testFile, tests, { mode: 0o444 })
execFileSync('git.exe', ['init', '--quiet', project], { windowsHide: true, stdio: 'ignore' })

const mode = process.argv[2] ?? 'run'
let stage = 0,
    endedEarly = false,
    finished = false,
    lastEdit = 0
const counted = []
const mock = await mockModel(async (body, n) => {
    const input = body.input ?? []
    const all = JSON.stringify(input)
    const system = input.filter((i) => ['system', 'developer'].includes(i.role)).at(0)?.content ?? ''
    const role = String(system).match(/P0_(MANAGER|DEVELOPER|REVIEW|TESTER)/)?.[1]
    const tools = body.tools ?? []
    const user = input.findLast((i) => i.role === 'user')?.content
    console.log('request', n, role, tools.map((x) => x.name).join(','))
    if (mode === 'schemas') {
        for (const t of tools) console.log('tool-schema', t.name, JSON.stringify(t.parameters))
        return { text: 'DISCO ' + role }
    }
    assert(role)
    assert(!all.includes('P0_CONFIG_CANARY') && !all.includes('P0_SKILL_CANARY'))
    if (role === 'MANAGER') {
        if (!endedEarly && stage === 0) {
            stage++
            return delegate('developer', 'P0_FIRST implement remaining as simple subtraction')
        }
        if (!endedEarly && stage === 1 && !all.includes('P0_DEV_FIRST_DONE')) {
            endedEarly = true
            return { text: 'P0_WAITING_ON_DEVELOPER' }
        }
        if (stage === 1 && all.includes('P0_DEV_FIRST_DONE')) {
            stage++
            return delegate('review', 'P0_FIRST independent review of remaining.cjs')
        }
        if (stage === 2 && all.includes('P0_REVIEW_FAIL')) {
            stage++
            return delegate('tester', 'P0_FIRST run node --test remaining.test.cjs')
        }
        if (stage === 3 && all.includes('P0_TEST_FAIL')) {
            stage++
            return delegate('developer', 'P0_REPAIR clamp remaining to zero')
        }
        if (stage === 4 && all.includes('P0_DEV_FIXED')) {
            stage++
            return delegate('review', 'P0_REPAIR independent review of remaining.cjs')
        }
        if (stage === 5 && all.includes('P0_REVIEW_PASS')) {
            stage++
            return delegate('tester', 'P0_REPAIR run node --test remaining.test.cjs')
        }
        if (stage === 6 && all.includes('P0_TEST_PASS')) {
            stage++
            finished = true
            return {
                text: 'P0_FINAL remaining.cjs axed negatives; 1 repair; review passed; 2 fixture tests passed; no other tests run.',
            }
        }
        return { text: 'P0_PENDING' }
    }
    const repair = JSON.stringify(user).includes('P0_REPAIR') || all.includes('P0_REPAIR')
    if (role === 'DEVELOPER') {
        const text = repair ? fixed : broken
        if (lastEdit < (repair ? 2 : 1)) {
            lastEdit++
            if (!repair) await delay(1700)
            return {
                tool: 'edit',
                args: { path: file, oldString: readFileSync(file, 'utf8').trimEnd(), newString: text.trimEnd() },
            }
        }
        assert.equal(readFileSync(file, 'utf8'), text)
        return { text: repair ? 'P0_DEV_FIXED' : 'P0_DEV_FIRST_DONE' }
    }
    if (role === 'REVIEW') {
        const output = input.findLast((i) => i.type === 'function_call_output')
        if (!output) return { tool: 'read', args: { path: file } }
        const clamped = JSON.stringify(output).includes('Math.max(0, total - done)')
        assert.equal(clamped, readFileSync(file, 'utf8') === fixed)
        counted.push(clamped)
        return { text: clamped ? 'P0_REVIEW_PASS' : 'P0_REVIEW_FAIL negative value' }
    }
    if (role === 'TESTER') {
        if (!input.some((i) => i.type === 'function_call_output')) {
            return command({ command: 'node --test remaining.test.cjs', workdir: project, timeout: 6000 })
        }
        const evidence = JSON.stringify(input.filter((i) => i.type === 'function_call_output'))
        assert(evidence.includes('overflow'))
        return { text: readFileSync(file, 'utf8') === fixed ? 'P0_TEST_PASS' : 'P0_TEST_FAIL' }
    }
    throw Error('unexpected branch')
})
const events = []
let sse
async function stream(url) {
    const ac = new AbortController()
    const r = await api(url, '/api/event', { raw: true, signal: ac.signal })
    assert.equal(r.status, 200)
    const task = (async () => {
        try {
            let pending = ''
            for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
                pending += chunk
                const lines = pending.split('\n')
                pending = lines.pop()
                for (const line of lines) {
                    if (!line.startsWith('data: ')) continue
                    const e = JSON.parse(line.slice(6))
                    events.push(e)
                    if (e.type === 'permission.asked')
                        console.log('approval event', JSON.stringify(e.data).slice(0, 550))
                }
            }
        } catch (e) {
            if (!ac.signal.aborted) throw e
        }
    })()
    task.catch(() => {})
    return async () => {
        ac.abort()
        await task
    }
}
try {
    const cfg = config(mock.baseURL)
    if (mode === 'schemas') cfg.agent.developer.permission.shell = 'allow'
    const proc = await launch(undefined, cfg)
    const url = await proc.url()
    const endpoint = async (path, body) => {
        const r = await api(url, path, body === undefined ? {} : { method: 'POST', body })
        assert(r.status >= 200 && r.status < 300, JSON.stringify([path, r.status, r.data]))
        return r.data
    }
    sse = await stream(url)
    async function session(agent, id = 'ses_p0_' + agent, parentID) {
        const s = (await endpoint('/api/session', { id, agent, parentID, title: agent })).data
        assert.equal(s.id, id)
        return id
    }
    async function prompt(id, text) {
        await endpoint('/api/session/' + id + '/prompt', { id: 'msg_p0_' + id, text })
    }
    const wait = async (id) => endpoint('/api/experimental/session/' + id + '/wait', {})
    if (mode === 'schemas') {
        for (const role of ['manager', 'developer', 'review', 'tester']) {
            const id = await session(role)
            await prompt(id, 'Discover the fixture tool schema')
            await wait(id)
        }
    } else {
        const root = await session('manager')
        const resumeMessage = {
            id: 'msg_p0_' + root,
            text: 'Fix the arithmetic, review and test, repair any issue then report.',
        }
        await endpoint('/api/session/' + root + '/prompt', resumeMessage)
        let disconnected = false,
            early = false
        const replies = new Set()
        for (let i = 0; i < 350 && !finished; i++) {
            for (const e of events.filter((e) => e.type === 'permission.asked')) {
                if (replies.has(e.id)) continue
                replies.add(e.id)
                const sid = e.data.sessionID
                const list = (await endpoint('/api/session/' + sid + '/permission')).data
                const id = e.data.id
                assert.equal((await endpoint('/api/session/' + sid)).data.agent, 'tester')
                const request = list.find((pending) => pending.id === id)
                assert.equal(request?.action, 'shell')
                assert.deepEqual(request.resources, ['node --test remaining.test.cjs'])
                await endpoint('/api/session/' + sid + '/permission/' + id + '/reply', { decision: 'once' })
            }
            const parentIdle = events.some(
                (e) => e.type === 'session.execution.succeeded' && e.data?.sessionID === root,
            )
            if (endedEarly && !disconnected && parentIdle) {
                disconnected = true
                const children = (await endpoint('/api/session?parentID=' + root)).data
                console.log(
                    'early parent idle; children',
                    children.map((c) => [c.agent, c.outcome]),
                )
                early = children.some((c) => !c.outcome)
                await sse()
                await delay(2000)
                sse = await stream(url)
                const snapshot = (await endpoint('/api/session?parentID=' + root)).data
                console.log(
                    'reconnect children',
                    snapshot.map((c) => [c.agent, c.outcome]),
                )
            }
            await delay(120)
        }
        assert(finished, 'manager did not finish; stage ' + stage)
        assert(early, 'parent did not finish before child')
        await wait(root)
        const before = mock.count()
        await endpoint('/api/session/' + root + '/prompt', resumeMessage)
        await delay(300)
        assert.equal(mock.count(), before, 'message ID replay made a second model request')
        const messages = (await endpoint('/api/session/' + root + '/message')).data
        const reports = messages.filter((m) => JSON.stringify(m.content ?? []).includes('P0_FINAL'))
        assert.equal(reports.length, 1)
        const children = (await endpoint('/api/session?parentID=' + root)).data
        console.log(
            'child outcomes',
            children.map((x) => [x.agent, x.outcome, x.parentID]),
        )
        assert.equal(children.length, 6)
        assert.deepEqual(counted, [false, true])
        assert.equal(readFileSync(file, 'utf8'), fixed)
        assert.equal(readFileSync(testFile, 'utf8'), tests)
        const terminal = [
            ...events
                .filter((e) => e.type === 'session.tool.success' && e.data?.metadata?.exit !== undefined)
                .map((e) => e.data.metadata.exit),
        ]
        console.log('terminal event exits', terminal, 'manager reports', reports.length, 'review', counted)
        assert.deepEqual(terminal, [1, 0])
        console.log('full mock done, requests', mock.count())
    }
    const seen = new Set()
    for (const e of events) {
        if (!seen.has(e.type)) {
            console.log('event shape', e.type, Object.keys(e.data ?? {}).join(','))
            seen.add(e.type)
        }
    }
    console.log('stderr', proc.logs().error.slice(-800))
} finally {
    await sse?.()
    mock.close()
    await cleanup()
}
