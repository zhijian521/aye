import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const inputs = [
    'app/index.html',
    'app/pet.html',
    'app/src',
    'app/public',
    'app/vite.config.ts',
    'app/tsconfig.json',
    'package.json',
    'package-lock.json',
]
const tools = ['vite', '@vitejs/plugin-vue', 'vue', 'typescript', 'vue-tsc']
// The record stays outside app/dist/ so that installers never contain it.
const marker = 'node_modules/.cache/aye/frontend-build.json'
const output = 'app/dist/index.html'

const disk = {
    exists: (path) => existsSync(resolve(root, path)),
    isDirectory: (path) => statSync(resolve(root, path)).isDirectory(),
    list: (path) => readdirSync(resolve(root, path)),
    read: (path) => readFileSync(resolve(root, path)),
    stat: (path) => statSync(resolve(root, path)),
    write: (path, value) => {
        mkdirSync(resolve(root, path, '..'), { recursive: true })
        writeFileSync(resolve(root, path), value)
    },
}

function walk(path, io, out = []) {
    if (io.isDirectory(path)) for (const name of io.list(path).sort()) walk(path + '/' + name, io, out)
    else out.push(path)
    return out
}

// Sources, assets, configuration, environment, lock file and toolchain all take part.
export function fingerprint(io = disk, env = process.env, node = process.version) {
    const hash = createHash('sha256').update(node)
    const entries = [
        ...inputs,
        ...io
            .list('app')
            .filter((name) => name.startsWith('.env'))
            .map((name) => 'app/' + name),
    ]
    for (const path of entries.flatMap((path) => walk(path, io)).sort()) hash.update(path).update(io.read(path))
    for (const name of tools) hash.update(name).update(io.read('node_modules/' + name + '/package.json'))
    for (const [name, value] of Object.entries(env)
        .filter(([name]) => name.startsWith('VITE_'))
        .sort())
        hash.update(name + '=' + value)
    return hash.digest('hex')
}

function outputFingerprint(io) {
    const { size, mtimeMs } = io.stat(output)
    const hash = createHash('sha256').update(JSON.stringify([size, mtimeMs]))
    for (const path of walk('app/dist', io)) {
        hash.update(JSON.stringify(path))
        hash.update(createHash('sha256').update(io.read(path)).digest())
    }
    return hash.digest('hex')
}

// Reuse is opt-in per task and still requires identical inputs and an untouched app/dist/.
export function reusable(io = disk, env = process.env, node = process.version) {
    if (env.AYE_REUSE_FRONTEND !== '1') return ''
    try {
        if (!io.exists(marker) || !io.exists(output)) return ''
        const saved = JSON.parse(io.read(marker))
        if (saved.fingerprint !== fingerprint(io, env, node) || saved.output !== outputFingerprint(io)) return ''
        return saved.fingerprint
    } catch {
        return ''
    }
}

export function record(io = disk, env = process.env, node = process.version) {
    io.write(marker, JSON.stringify({ fingerprint: fingerprint(io, env, node), output: outputFingerprint(io) }))
}

function run(args) {
    const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error('前端构建子进程失败（' + (result.status ?? result.signal) + '）')
}

function main() {
    const [flag] = process.argv.slice(2)
    if (flag && flag !== '--typechecked') throw new Error('用法：node .dev/scripts/frontend-build.mjs [--typechecked]')
    if (reusable()) return console.log('正式前端构建与当前输入一致，复用已通过检查的 app/dist/')
    // A standalone build always checks application types. The verifier passes --typechecked after its own run.
    if (flag !== '--typechecked') run(['node_modules/vue-tsc/bin/vue-tsc.js', '--noEmit', '-p', 'app/tsconfig.json'])
    run(['node_modules/vite/bin/vite.js', 'build', 'app'])
    record()
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}
