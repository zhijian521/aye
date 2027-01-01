import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 隔离 Git 范围并替换 npm 入口。执行真实选测命令，不递归触发源码检查或连接数据库。
const cwd = mkdtempSync(join(tmpdir(), 'aye verify-'))
const dir = join(cwd, '.git')
const cli = join(dir, 'npm.mjs')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
const runner = fileURLToPath(new URL('../scripts/test.mjs', import.meta.url))

after(() => rmSync(cwd, { recursive: true, force: true }))
before(() => {
    const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' })
    git('init', '-q')
    git(
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'core.hooksPath=none',
        'commit',
        '--no-gpg-sign',
        '--allow-empty',
        '-m',
        'empty',
    )
    writeFileSync(
        cli,
        `
        import { spawn } from 'node:child_process'
        import { writeFileSync } from 'node:fs'
        const cmd = process.argv.slice(2).join(' ')
        const side = { 'run check:source': 'src', '--prefix server run check': 'api', 'run test:package': 'pkg' }[cmd]
        if (!side) throw new Error(cmd)
        console.log('run', side, process.env.AYE_TEST_MYSQL)
        console.error('err', side)
        if (process.env.AYE_MOCK_INTERRUPT) {
            const child = spawn(process.execPath, ['-e', 'setTimeout(() => console.log("survived"), 10000)'], { stdio: 'inherit' })
            writeFileSync(new URL(side, import.meta.url), [process.pid, child.pid].join(','))
        } else {
            process.stdout.write('尾行' + side)
            process.exitCode = Number(process.env['AYE_MOCK_' + side] || 0)
        }
    `,
    )
})

function run(args, overrides = {}, imports = []) {
    const result = spawnSync(process.execPath, [...imports, runner, ...args], {
        cwd,
        encoding: 'utf8',
        timeout: 20000,
        env: { ...env, CI: '', GIT_DIR: dir, GIT_WORK_TREE: cwd, npm_execpath: cli, AYE_TEST_MYSQL: '1', ...overrides },
    })
    assert.ifError(result.error)
    assert.doesNotMatch(result.stderr, /无法可靠取得改动范围/)
    return result
}

const both = ['verify', '--task', 'data,api']
test('baseline isolates manual timings and rejects missing tests or failed commands', () => {
    const mock = join(dir, 'baseline.mjs')
    writeFileSync(
        mock,
        `
        import child from 'node:child_process'
        import { syncBuiltinESMExports } from 'node:module'
        child.spawnSync = (cmd, args) => {
            console.log('launch', cmd === 'cargo' ? 'cargo' : 'node', ...args)
            return { status: Number(process.env[cmd === 'cargo' ? 'FAIL_CARGO' : 'FAIL_LOGIC'] || 0),
                stdout: 'test result: ok. ' + process.env.PASSED + ' passed; 0 failed;\\n' }
        }
        syncBuiltinESMExports()
    `,
    )
    const invoke = (args, options = {}) => run(['baseline', ...args], options, ['--import', pathToFileURL(mock).href])
    const preview = invoke(['--list'])
    assert.equal(preview.status, 0, preview.stderr)
    assert.match(preview.stdout, /playwright\.logic\.config\.ts.*--list/)
    assert.doesNotMatch(preview.stdout, /launch cargo/)
    const timed = invoke(['--timings'], { PASSED: '3' })
    assert.equal(timed.status, 0, timed.stderr)
    assert.doesNotMatch(timed.stdout, /launch node/)
    assert.match(
        timed.stdout,
        /--exact workspace::tests::benchmark_task_completion workspace::tests::benchmark_task_edit workspace::tests::archive_load_profile --test-threads=1 --ignored --nocapture/,
    )
    const normal = invoke([], { PASSED: '2' })
    assert.equal(normal.status, 0, normal.stderr)
    assert.match(normal.stdout, /launch node.*workspace-writes/)
    assert.match(
        normal.stdout,
        /--exact workspace::tests::writes::single_task_changes workspace::tests::writes::note_autosave/,
    )
    assert.doesNotMatch(normal.stdout, /--ignored/)
    const failed = invoke([], { FAIL_LOGIC: '1' })
    assert.equal(failed.status, 1)
    assert.doesNotMatch(failed.stdout, /launch cargo/)
    for (const options of [{ PASSED: '0' }, { PASSED: '1' }, { PASSED: '2', FAIL_CARGO: '1' }])
        assert.equal(invoke([], options).status, 1)
    assert.equal(invoke(['--ignored']).status, 1)
})

test('verification leaves previews, single checks, CI and serial runs independent', () => {
    for (const [args, expected, overrides] of [
        [[...both, '--dry-run'], []],
        [[...both, '--list'], []],
        [['verify', '--task', 'data'], ['src']],
        [['verify', '--task', 'api'], ['api']],
        [['changed', '--task', 'data,api', '--frontend-only'], ['src']],
        [
            [...both, '--serial'],
            ['src', 'api'],
        ],
        [both, ['src', 'api'], { CI: 'true' }],
    ]) {
        const { status, stdout, stderr } = run(args, overrides)
        assert.equal(status, 0, stderr)
        assert.deepEqual(
            Array.from(stdout.matchAll(/run (src|api|pkg)/g), (m) => m[1]),
            expected,
        )
        assert.doesNotMatch(stdout, /\[(源码|服务端)\] |run api 1/)
    }
})

test('verification stops both process trees on interrupt and reports the exit code', () => {
    // Windows 的 process.kill(pid, 'SIGINT') 会强制退出。等两棵树均已启动再触发执行器的信号处理。
    const signal = join(dir, 'interrupt.mjs')
    writeFileSync(
        signal,
        `
        import { existsSync } from 'node:fs'
        const timer = setInterval(() => {
            if (['src', 'api'].every(side => existsSync(new URL(side, import.meta.url)))) {
                clearInterval(timer)
                process.emit('SIGINT', 'SIGINT')
            }
        }, 10).unref()
    `,
    )
    const { status, stdout, stderr } = run(both, { AYE_MOCK_INTERRUPT: '1' }, ['--import', pathToFileURL(signal).href])
    assert.equal(status, 130, stderr)
    assert.match(stdout, /验证总计 · 退出码 130/)
    assert.match(stderr, /SIGINT/)
    // 孙进程继承输出管道，存活到超时会在 close 前输出标记。Unix 上已停止的孤儿可能仍等待 init 回收。
    assert.doesNotMatch(stdout, /survived/)
    for (const side of ['src', 'api']) {
        const [parent, child] = readFileSync(join(dir, side), 'utf8').split(',').map(Number)
        assert.throws(() => process.kill(parent, 0), { code: 'ESRCH' })
        if (process.platform === 'win32') assert.throws(() => process.kill(child, 0), { code: 'ESRCH' })
    }
})

test('verification waits for both reports and runs later checks only on success', () => {
    mkdirSync(join(cwd, '.dev/tests'), { recursive: true })
    writeFileSync(join(cwd, '.dev/tests/package.test.mjs'), '')
    for (const [src, api] of [
        [0, 0],
        [3, 0],
        [0, 4],
        [3, 4],
    ]) {
        const { status, stdout, stderr } = run(both, { AYE_MOCK_src: src, AYE_MOCK_api: api })
        assert.equal(status, src || api ? 1 : 0, stdout + stderr)
        assert.match(stdout, /\[源码\] run src 1/)
        assert.match(stdout, /\[服务端\] run api 0/)
        assert.match(stderr, /\[源码\] err src/)
        assert.match(stderr, /\[服务端\] err api/)
        assert.equal(stdout.match(/run (src|api)/g)?.length, 2)
        assert.match(stdout, /\[开始\] \S+ 源码\r?\n\[开始\] \S+ 服务端/)
        for (const [name, code, side] of [
            ['源码', src, 'src'],
            ['服务端', api, 'api'],
        ]) {
            const end = stdout.indexOf(name + ' · 退出码 ' + code)
            assert.ok(stdout.includes('[' + name + '] 尾行' + side))
            assert.ok(end > stdout.indexOf('尾行' + side) && end < stdout.indexOf('验证总计 · 退出码'))
            if (!status) assert.ok(stdout.indexOf('run pkg') > end)
        }
        if (status) assert.doesNotMatch(stdout, /run pkg/)
    }
})
