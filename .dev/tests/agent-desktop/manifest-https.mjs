import { spawn, spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = new URL('../../../', import.meta.url)
const directory = mkdtempSync(join(tmpdir(), 'aye-manifest-https-'))
const certificate = join(directory, 'localhost.pem')
const tlsKey = join(directory, 'localhost-key.pem')
const signingKey = join(directory, 'signing-key.pem')
const manifest = join(directory, 'downloads.json')
const tool = '.dev/scripts/opencode-manifest.mjs'

function execute(program, args) {
    const result = spawnSync(program, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`${program} exited with ${result.status}`)
    return result.stdout.trim()
}

function runRust(url, key) {
    const child = spawn(
        'cargo',
        [
            'test',
            '--manifest-path',
            'app/src-tauri/Cargo.toml',
            '--release',
            '--locked',
            'opencode_manifest_https_transport',
            '--',
            '--ignored',
            '--test-threads=1',
        ],
        {
            cwd: root,
            stdio: 'inherit',
            env: {
                ...process.env,
                AYE_PREFLIGHT_MANIFEST_FILE: manifest,
                AYE_PREFLIGHT_MANIFEST_KEY: key,
                AYE_PREFLIGHT_MANIFEST_URL: url,
                AYE_PREFLIGHT_TEST_CA: certificate,
            },
        },
    )
    return new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Cargo exited with ${code}`))))
    })
}

try {
    execute(process.argv[2] || 'openssl', [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost',
        '-keyout',
        tlsKey,
        '-out',
        certificate,
    ])
    const { privateKey } = generateKeyPairSync('ed25519')
    writeFileSync(signingKey, privateKey.export({ type: 'pkcs8', format: 'pem' }))
    const release = JSON.parse(readFileSync(new URL('app/src-tauri/src/agent/opencode/releases.json', root), 'utf8'))[0]
    const key = execute(process.execPath, [
        tool,
        'sign',
        '--key',
        signingKey,
        '--output',
        manifest,
        '--valid-hours',
        '1',
        '--version',
        release.version,
    ])
    const artifact = readFileSync(manifest)
    const full = Buffer.alloc(32 * 1024, 32)
    const server = createServer({ cert: readFileSync(certificate), key: readFileSync(tlsKey) }, (request, response) => {
        switch (request.url) {
            case '/current':
                response.end(artifact)
                break
            case '/redirect':
                response.writeHead(302, { location: '/current' }).end()
                break
            case '/large':
                response.writeHead(200, { 'content-length': full.length + 1 }).end(Buffer.concat([full, Buffer.of(32)]))
                break
            case '/stream':
                response.write(full)
                response.end(' ')
                break
            case '/interrupted':
                response.writeHead(200, { 'content-length': artifact.length + 1, connection: 'close' }).end(artifact)
                break
            default:
                response.writeHead(404).end(artifact)
        }
    })
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject)
            server.listen(0, '127.0.0.1', resolve)
        })
        await runRust(`https://localhost:${server.address().port}/current`, key)
    } finally {
        server.close()
        server.closeAllConnections()
    }
} finally {
    for (const file of [certificate, tlsKey, signingKey, manifest]) rmSync(file, { force: true })
    rmdirSync(directory)
}
