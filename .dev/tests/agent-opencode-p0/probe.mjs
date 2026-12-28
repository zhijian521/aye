import { execFileSync, spawn } from 'node:child_process'
import { createReadStream, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'

const exe = process.env.AYE_P0_EXE
if (process.platform !== 'win32' || !exe)
    throw new Error('Set AYE_P0_EXE to the Windows x64 OpenCode 2.6.7 executable.')
const digest = createHash('sha256')
for await (const chunk of createReadStream(exe)) digest.update(chunk)
if (digest.digest('hex') !== '0cdf1fac4df2697fee155a193063796b4c5fa95ab52afa68599c948c88f3482e') {
    throw new Error('The candidate executable does not match the OpenCode 2.6.7 Windows x64 test fixture.')
}

export const tmp = mkdtempSync(join(tmpdir(), 'aye-p0-run-'))
export const project = join(tmp, 'project 中文')
export const profile = join(tmp, 'profile')
for (const p of [project, profile]) mkdirSync(p)
const env = Object.fromEntries(
    ['SystemRoot', 'SystemDrive', 'WINDIR', 'COMSPEC', 'PATH', 'PATHEXT']
        .map((k) => [k, process.env[k]])
        .filter(([, v]) => v),
)
for (const key of [
    'HOME',
    'USERPROFILE',
    'TEMP',
    'TMP',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_STATE_HOME',
    'XDG_CACHE_HOME',
    'APPDATA',
    'LOCALAPPDATA',
])
    env[key] = profile
for (const key of [
    'MODELS_FETCH',
    'AUTOUPDATE',
    'PROJECT_CONFIG',
    'DEFAULT_PLUGINS',
    'EXTERNAL_SKILLS',
    'AUTOLOAD_SKILLS',
    'CLAUDE_CODE_SKILLS',
    'CLAUDE_CODE_PROMPT',
    'CLAUDE_CODE',
    'LSP_DOWNLOAD',
    'AUTOCOMPACT',
])
    env['OPENCODE_DISABLE_' + key] = 'true'
const pw = randomBytes(24).toString('hex')
const auth = 'Basic ' + Buffer.from('opencode:' + pw).toString('base64')
env.OPENCODE_SERVER_PASSWORD = pw
const children = []
export async function launch(args = ['serve', '--hostname', '127.0.0.1', '--port', '0'], cfg = {}, extra = {}) {
    const child = spawn(exe, args, {
        cwd: project,
        env: { ...env, OPENCODE_CONFIG_CONTENT: JSON.stringify(cfg), ...extra },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
    })
    children.push(child)
    let output = '',
        error = ''
    child.stderr.on('data', (d) => {
        error += d.toString()
    })
    const lines = createInterface({ input: child.stdout })
    let resolve, reject
    const urlPromise = new Promise((a, b) => {
        resolve = a
        reject = b
    })
    urlPromise.catch(() => {})
    lines.on('line', (line) => {
        output += line + '\n'
        const match = line.match(/http:\/\/127\.0\.0\.1:\d+/)
        if (match) resolve(match[0])
    })
    child.once('exit', (code) => reject(new Error('exit ' + code + ' ' + error.slice(-600))))
    child.once('error', reject)
    return {
        child,
        lines,
        url: async () =>
            Promise.race([
                urlPromise,
                new Promise((_, r) =>
                    setTimeout(
                        () => r(new Error('startup timeout ' + output.slice(-500) + ' ' + error.slice(-500))),
                        10000,
                    ).unref(),
                ),
            ]),
        logs: () => ({ output, error }),
    }
}
export async function api(url, path, { method = 'GET', body, username = '', password, raw = false, signal } = {}) {
    const res = await fetch(url + path, {
        method,
        headers: {
            ...(password === undefined
                ? { authorization: auth }
                : password
                  ? {
                        authorization:
                            'Basic ' + Buffer.from((username || 'opencode') + ':' + password).toString('base64'),
                    }
                  : {}),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ?? AbortSignal.timeout(10000),
    })
    if (raw) return res
    const text = await res.text()
    let data
    try {
        data = JSON.parse(text)
    } catch {
        data = text.slice(0, 200)
    }
    return { status: res.status, data, type: res.headers.get('content-type') }
}
export async function stop(child) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    const closed = once(child, 'exit')
    child.kill()
    await closed
}
export async function cleanup() {
    for (const child of children.reverse()) await stop(child)
    try {
        rmSync(tmp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
    } catch (e) {
        console.log('temporary cleanup', e.code)
    }
}
if (process.argv[2] === 'api') {
    try {
        const proc = await launch()
        const url = await proc.url()
        const port = new URL(url).port
        const listener = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true })
            .split(/\r?\n/)
            .map((line) => line.trim().split(/\s+/))
            .filter(
                ([protocol, address, remote]) =>
                    protocol === 'TCP' && address.endsWith(':' + port) && remote.endsWith(':0'),
            )
        if (listener.length !== 1 || listener[0][1] !== '127.0.0.1:' + port)
            throw new Error('Unexpected listener address')
        console.log('port', port, 'pid', proc.child.pid, 'loopback only')
        for (const path of ['/api/info', '/api/session', '/openapi.json', '/api/agent', '/api/skill', '/api/mcp']) {
            const reply = await api(url, path)
            if (reply.status !== 200) throw new Error(`${path} returned ${reply.status}`)
            console.log(
                path,
                reply.status,
                typeof reply.data === 'object' ? Object.keys(reply.data ?? {}).slice(0, 10) : reply.data,
            )
            if (path === '/openapi.json') console.log('API schema', reply.data?.openapi, reply.data?.info?.version)
            if (path === '/api/info' && reply.data?.version !== '2.6.7') throw new Error('Unexpected candidate version')
        }
        for (const password of ['', 'wrong']) {
            const replies = await Promise.all(['/api/info', '/api/session'].map((path) => api(url, path, { password })))
            if (replies.some((reply) => reply.status !== 401))
                throw new Error('Candidate allowed an unauthenticated request')
            console.log('auth', password ? 'wrong' : 'absent', 401)
        }
    } finally {
        await cleanup()
    }
}
