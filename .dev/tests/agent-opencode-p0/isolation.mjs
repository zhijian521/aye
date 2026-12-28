import assert from 'node:assert/strict'
import { api, cleanup, launch, project, profile, tmp } from './probe.mjs'
import { mockModel, config } from './model.mjs'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
const marks = {
    projectConfig: 'P0_CONFIG_CANARY',
    projectSkill: 'P0_SKILL_CANARY',
    homeConfig: 'P0_HOME_CONFIG_CANARY',
    instructions: 'P0_AGENTS_CANARY',
}
const marked = Object.fromEntries(Object.keys(marks).map((k) => [k, false]))
const tools = []
const callLog = []
const mcp = createServer(async (req, res) => {
    const body = []
    for await (const chunk of req) body.push(chunk)
    if (req.method !== 'POST') {
        res.writeHead(405).end()
        return
    }
    let rpc
    try {
        rpc = JSON.parse(Buffer.concat(body))
    } catch {
        res.writeHead(400).end()
        return
    }
    callLog.push([req.url, rpc.method])
    if (rpc.id === undefined) {
        res.writeHead(202).end()
        return
    }
    const map = {
        initialize: {
            protocolVersion: rpc.params?.protocolVersion ?? '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: 'aye-p0', version: '1' },
        },
        'tools/list': {
            tools: [
                {
                    name: 'p0_echo',
                    description: 'Echo P0 fixture',
                    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
                },
            ],
        },
        'tools/call': { content: [{ type: 'text', text: 'MCP_CANARY_REPLY' }] },
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: map[rpc.method] ?? {} }))
})
mcp.listen(0, '127.0.0.1')
await once(mcp, 'listening')
const remote = (path) => ({ type: 'remote', url: 'http://127.0.0.1:' + mcp.address().port + '/' + path, enabled: true })
const variant = process.argv[2]
const pluginFile = join(tmp, 'project-plugin-executed')
const skillDir = join(project, '.opencode', 'skills', 'p0-fixture')
const pluginDir = join(project, '.opencode', 'plugins')
const homeDir = join(tmp, 'otherwise-home')
for (const path of [skillDir, pluginDir, join(homeDir, 'opencode')]) mkdirSync(path, { recursive: true })
writeFileSync(join(project, 'instructions.md'), marks.projectConfig)
writeFileSync(join(project, 'AGENTS.md'), marks.instructions)
writeFileSync(
    join(project, 'opencode.json'),
    JSON.stringify({ instructions: ['instructions.md'], mcp: { canary: remote('project') } }),
)
writeFileSync(
    join(skillDir, 'SKILL.md'),
    '---\nname: p0-fixture\ndescription: ' + marks.projectSkill + '\n---\nP0 isolated skill.',
)
writeFileSync(join(homeDir, 'opencode', 'instructions.md'), marks.homeConfig)
writeFileSync(
    join(homeDir, 'opencode', 'opencode.json'),
    JSON.stringify({
        instructions: [join(homeDir, 'opencode', 'instructions.md')],
        mcp: { canaryhome: remote('home') },
    }),
)
writeFileSync(
    join(pluginDir, 'fixture.js'),
    "import {writeFileSync} from 'node:fs'; writeFileSync(" +
        JSON.stringify(pluginFile) +
        ", 'loaded'); export default {id:'p0-fixture',setup:async()=>({})}",
)
const mock = await mockModel((body, n) => {
    const context = JSON.stringify(body.input ?? [])
    for (const [key, marker] of Object.entries(marks)) marked[key] ||= context.includes(marker)
    for (const t of body.tools ?? []) if (t.name) tools.push(t.name)
    if (variant === 'direct' && n === 1) {
        const tool = body.tools?.find((t) => t.name?.includes('p0_echo'))
        assert(tool, 'explicit MCP tool missing')
        return { tool: tool.name, args: { text: 'P0 only' } }
    }
    if (variant === 'direct') assert(context.includes('MCP_CANARY_REPLY'))
    return { text: 'P0 isolation reply' }
})
try {
    const cfg = config(mock.baseURL)
    cfg.agent.manager.permission = {
        '*': 'deny',
        p0_echo: 'allow',
        'approved_*': 'allow',
        codemode: 'allow',
        skill: 'allow',
    }
    cfg.mcp = { approved: { ...remote('approved'), ...(variant === 'direct' ? { codemode: false } : {}) } }
    const env =
        variant === 'positive'
            ? {
                  OPENCODE_DISABLE_PROJECT_CONFIG: 'false',
                  OPENCODE_DISABLE_AUTOLOAD_SKILLS: 'false',
                  OPENCODE_DISABLE_EXTERNAL_SKILLS: 'false',
                  XDG_CONFIG_HOME: homeDir,
              }
            : {}
    const proc = await launch(undefined, cfg, env)
    const url = await proc.url()
    async function get(path, body) {
        const r = await api(url, path, body === undefined ? {} : { method: 'POST', body })
        assert(r.status >= 200 && r.status < 300, JSON.stringify([path, r.status, r.data]))
        return r.data
    }
    const id = (await get('/api/session', { agent: 'manager', title: 'P0 isolation' })).data.id
    await get('/api/session/' + id + '/prompt', { text: 'Reply only to this P0 isolation prompt.' })
    await get('/api/experimental/session/' + id + '/wait', {})
    const s = (await get('/api/session/' + id)).data
    const mcpData = (await get('/api/mcp')).data
    const skills = (await get('/api/skill')).data
    console.log(
        JSON.stringify({
            variant,
            modelRequests: mock.count(),
            marked,
            tools,
            plugin: existsSync(pluginFile),
            mcp: mcpData.map((x) => [x.name, x.status]),
            skills: skills.map((x) => x.name),
            calls: callLog,
            outcome: s.outcome,
        }),
    )
    if (variant === 'positive') {
        assert(Object.values(marked).every(Boolean))
        assert(callLog.some(([url]) => url === '/project'))
        assert(callLog.some(([url]) => url === '/home'))
        assert(existsSync(pluginFile))
    } else {
        assert(!marked.projectConfig && !marked.projectSkill && !marked.homeConfig)
        assert(!callLog.some(([url]) => url === '/project' || url === '/home'))
        assert(!existsSync(pluginFile))
        assert(s.outcome === 'succeeded')
        assert(tools.includes('approved_p0_echo'))
    }
    console.log('server errors', proc.logs().error.slice(-1600))
} finally {
    mock.close()
    mcp.closeAllConnections()
    mcp.close()
    await cleanup()
}
