import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync } from 'node:fs'
import { constants } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { browserGrep, jobOutputs, logicGrep, moduleTests, selectChecks, taskTypes } from './test-scopes.mjs'
import { typeChecks } from './typecheck.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))

async function stage(label, action) {
    const started = performance.now()
    console.log(`[开始] ${new Date().toISOString()} ${label}`)
    let code = 0
    try {
        return await action()
    } catch (error) {
        code = error.status ?? error.signal ?? 1
        throw error
    } finally {
        const seconds = ((performance.now() - started) / 1000).toFixed(2)
        console.log(`[结束] ${new Date().toISOString()} ${label} · 退出码 ${code} · ${seconds} 秒`)
    }
}

function checkExit({ status, signal, error }) {
    if (error) throw error
    if (status !== 0) throw Object.assign(new Error(`子进程失败（${status ?? signal}）`), { status, signal })
}

function run(command, args, overrides) {
    checkExit(spawnSync(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...overrides } }))
}

function npmArgs(args) {
    const cli = process.env.npm_execpath
    if (!cli) throw new Error('请从 npm run 启动测试命令')
    return [cli, ...args]
}

function npm(args, overrides) {
    run(process.execPath, npmArgs(args), overrides)
}

const sourceCheck = { label: '源码', args: ['run', 'check:source'] }
const serverCheck = { label: '服务端', args: ['--prefix', 'server', 'run', 'check'], env: { AYE_TEST_MYSQL: '0' } }

async function parallelChecks() {
    const active = new Set()
    let interrupted
    function stop(signal) {
        if (interrupted) return
        interrupted = signal
        for (const child of active) {
            if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue
            // npm 下面还有 shell、编译器和用例进程。只终止本轮创建的独立进程树。
            try {
                if (process.platform === 'win32') {
                    const taskkill = join(process.env.SystemRoot, 'System32', 'taskkill.exe')
                    execFileSync(taskkill, ['/pid', String(child.pid), '/t', '/f'], {
                        windowsHide: true,
                        stdio: 'ignore',
                    })
                } else {
                    process.kill(-child.pid, 'SIGKILL')
                }
            } catch (error) {
                if (error.code !== 'ESRCH' && child.kill()) console.warn(`未能确认子进程树已全部停止（${child.pid}）`)
            }
        }
    }

    async function start({ label, args, env }) {
        const child = spawn(process.execPath, npmArgs(args), {
            cwd: root,
            env: { ...process.env, ...env },
            detached: true,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        active.add(child)
        for (const [input, write] of [
            [child.stdout, console.log],
            [child.stderr, console.error],
        ]) {
            createInterface({ input, crlfDelay: Infinity }).on('line', (line) => write(`[${label}] ${line}`))
        }
        try {
            const [status, signal] = await once(child, 'close')
            checkExit({ status, signal })
        } finally {
            active.delete(child)
        }
    }

    const checks = [sourceCheck, serverCheck]
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
    if (process.platform === 'win32') signals.push('SIGBREAK')
    for (const signal of signals) process.on(signal, stop)
    try {
        const outcomes = await Promise.allSettled(checks.map((check) => stage(check.label, () => start(check))))
        if (interrupted) {
            const status = 128 + constants.signals[interrupted]
            throw Object.assign(new Error(`并行检查已中断（${interrupted}）`), { status, interrupted })
        }
        const failures = outcomes.flatMap((outcome, i) =>
            outcome.status === 'rejected' ? [`${checks[i].label} · ${outcome.reason.message}`] : [],
        )
        if (failures.length) throw new Error(failures.join('\n'))
    } finally {
        for (const signal of signals) process.off(signal, stop)
    }
}

function playwright(modules, { list, production, count, logic, completedLogic, 'last-failed': lastFailed } = {}) {
    const args = ['node_modules/@playwright/test/cli.js', 'test']
    if (logic) {
        // 逻辑用例不启动开发服务，只保留模块内带 @logic 标签的条目。
        args.push('--config', '.dev/playwright/playwright.logic.config.ts', '--grep', logicGrep(modules))
    } else {
        args.push('--config', '.dev/playwright/playwright.config.ts')
        const grep = browserGrep(modules, completedLogic)
        if (grep) args.push('--grep', grep)
    }
    if (lastFailed) args.push('--last-failed')
    const env = { AYE_E2E_DEV: production ? '0' : '1' }
    if (count) {
        const json = execFileSync(process.execPath, [...args, '--list', '--reporter=json'], {
            cwd: root,
            encoding: 'utf8',
            env: { ...process.env, ...env },
            maxBuffer: 16 * 1024 * 1024,
        })
        const total = ({ suites = [], specs = [] }) =>
            suites.reduce((n, suite) => n + total(suite), 0) + specs.reduce((n, spec) => n + spec.tests.length, 0)
        const label = logic ? '逻辑用例' : `浏览器用例（${production ? '生产' : '开发'}模式）`
        console.log(`${label}去重后共 ${total(JSON.parse(json))} 项`)
        return
    }
    if (list) args.push('--list')
    run(process.execPath, args, env)
}

async function baseline({ list, timings }) {
    const tests = (
        timings
            ? ['benchmark_task_completion', 'benchmark_task_edit', 'archive_load_profile']
            : ['writes::single_task_changes', 'writes::note_autosave']
    ).map((name) => 'workspace::tests::' + name)
    if (!timings) await stage('工作区请求', () => playwright(['core.storage'], { logic: true, list }))
    const label = timings ? '串行计时' : 'SQLite 写入'
    console.log(label + ' · ' + tests.join('、'))
    if (list) return
    await stage(label, () => {
        const args = [
            'test',
            '--manifest-path',
            'app/src-tauri/Cargo.toml',
            '--release',
            '--locked',
            '--bin',
            'aye',
            '--',
            '--exact',
            ...tests,
            '--test-threads=1',
        ]
        if (timings) args.push('--ignored', '--nocapture')
        const result = spawnSync('cargo', args, {
            cwd: root,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'inherit'],
        })
        if (result.stdout) process.stdout.write(result.stdout)
        checkExit(result)
        // Cargo 的筛选结果为空时仍返回成功。只接受本组全部运行且通过。
        const passed = result.stdout.match(/^test result: ok\. (\d+) passed;/m)?.[1]
        if (Number(passed) !== tests.length) throw new Error(label + '用例不完整，应通过 ' + tests.length + ' 项')
    })
}

function git(args) {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function scopedPaths(base) {
    const revision =
        base === undefined ? 'HEAD' : git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]).trim()
    const comparison = base === undefined ? revision : git(['merge-base', 'HEAD', revision]).trim()
    const tracked = git(['diff', '--name-only', '--no-renames', '-z', comparison, '--'])
    const staged = git(['diff', '--cached', '--name-only', '--no-renames', '-z', comparison, '--'])
    const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'])
    return { comparison, paths: (tracked + staged + untracked).split('\0').filter(Boolean) }
}

function showPlan(plan, production) {
    const { web, source, package: componentPackage, server, windows, logic, level, tasks } = plan
    console.log('验证等级 ' + level + ' · ' + (tasks.map((task) => taskTypes[task]).join('、') || '按改动自动选择'))
    for (const { path, checks, modules, rule, unknown } of plan.reasons) {
        const owner = modules?.length ? ' [' + modules.join(', ') + ']' : ''
        const reason = unknown
            ? '（路径未登记，使用全量检查）'
            : checks.includes('web:full')
              ? '（命中全量 Web 检查）'
              : ''
        console.log(
            '  ' + JSON.stringify(path) + owner + ' · ' + rule + ' → ' + (checks.join(', ') || '仅文档') + reason,
        )
    }
    const checks = [
        logic.length && `逻辑用例 ${logic.join(', ')}（不启动浏览器）`,
        web === 'full'
            ? '源码、组件包与完整生产 Web 回归'
            : web.length && `浏览器模块 ${web.join(', ')}（${production ? '生产构建' : '开发模式'}）`,
        source && '前端源码与测试类型检查',
        componentPackage && web !== 'full' && '组件包',
        server && '服务端',
        windows && 'Windows 原生',
    ].filter(Boolean)
    console.log(checks.length ? `将执行 ${checks.join('、')}` : '没有需要运行的自动化测试')
}

function manualChecks({ web, tasks, reasons, windows, server }) {
    const notes = []
    if (reasons.some((reason) => !reason.checks.length) || tasks.includes('doc'))
        notes.push('检查文档链接、锚点、命令和模块 ID')
    if (tasks.some((task) => ['ui', 'ux'].includes(task)) || reasons.some((r) => /\.(css|vue)$/.test(r.path))) {
        notes.push('留存宽窗与 1000 × 640 最小窗截图，核对深浅主题、键盘、焦点和减少动态效果')
    }
    if (web.length || tasks.some((task) => ['feature', 'fix', 'refactor'].includes(task)))
        notes.push('核对受影响的调用方、失败与恢复场景')
    if (tasks.includes('data') || reasons.some((r) => r.level === 4))
        notes.push('核对离线读写、账号隔离、迁移与冲突恢复')
    if (server) notes.push('核对服务端权限，数据库集成仅用隔离空库')
    if (windows) notes.push('在 Windows 复核真实 WebView 与原生能力')
    if (tasks.includes('release')) notes.push('按发布约定检查版本、安装、升级与卸载')
    if (notes.length) console.log('人工复核 · ' + notes.join('。') + '。')
}

function writeGitHubOutputs(plan) {
    const path = process.env.GITHUB_OUTPUT
    if (!path) throw new Error('缺少 GITHUB_OUTPUT')
    const outputs = jobOutputs(plan)
    appendFileSync(
        path,
        Object.entries(outputs)
            .map(([name, value]) => `${name}=${value}`)
            .join('\n') + '\n',
    )
}

async function checkChanged({
    base,
    list,
    'dry-run': dryRun,
    'github-output': githubOutput,
    'frontend-only': frontendOnly,
    serial,
    production,
    task,
    module,
}) {
    const split = (values = []) => [
        ...new Set(values.flatMap((value) => value.split(',')).map((value) => value.trim())),
    ]
    const tasks = split(task).map((value) => value.toLowerCase())
    let paths
    try {
        const scope = scopedPaths(base)
        console.log(`与 ${scope.comparison} 比较，包含暂存、未暂存及未跟踪文件`)
        paths = scope.paths
    } catch (error) {
        console.warn(`无法可靠取得改动范围，将执行全量检查。${error.stderr?.toString().trim() ?? error.message}`)
        paths = ['无法确定的 Git 改动范围']
    }
    const plan = selectChecks(paths, split(module), tasks)
    showPlan(plan, production)
    manualChecks(plan)
    if (githubOutput) writeGitHubOutputs(plan)
    const { web, source, package: componentPackage, server, windows, logic } = plan
    const runSource = web === 'full' || source
    const parallel = runSource && server && !frontendOnly && !serial && !process.env.CI
    if (parallel && !list && !githubOutput) console.log('本机并行计划 · 源码与服务端')
    const productionBrowser = production || web === 'full'
    const runLogic = () => playwright(logic, { logic: true, list, count: dryRun && !list })
    const runBrowser = () =>
        playwright(web, { production: productionBrowser, completedLogic: logic, list, count: dryRun && !list })
    if (dryRun || list) {
        if (!web.length && !logic.length) return
        // CI computes the scope before npm ci. Never load the test suite in that job.
        if (
            githubOutput ||
            (!list && !existsSync(new URL('../../node_modules/@playwright/test/cli.js', import.meta.url)))
        ) {
            console.log('范围预览未加载 Playwright，安装依赖后可用 --list 查看用例')
        } else {
            if (logic.length) await stage('逻辑用例清单', runLogic)
            if (web.length) await stage('浏览器用例清单', runBrowser)
        }
        return
    }

    if (parallel) await parallelChecks()
    else if (runSource) npm(sourceCheck.args)
    if (logic.length) await stage('逻辑用例', runLogic)
    if (web === 'full' || componentPackage) await stage('组件包', () => npm(['run', 'test:package']))
    if (web.length) {
        if (productionBrowser)
            await stage('隔离测试构建', () =>
                run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', 'app', '--mode', 'e2e']),
            )
        await stage('浏览器回归', runBrowser)
    }
    if (frontendOnly) return
    if (server && !parallel) await stage(serverCheck.label, () => npm(serverCheck.args, serverCheck.env))
    if (windows) {
        const manifest = ['--manifest-path', 'app/src-tauri/Cargo.toml']
        await stage('Rust 格式', () => run('cargo', ['fmt', ...manifest, '--', '--check']))
        if (process.platform !== 'win32') throw new Error('请在 Windows 或 CI 补跑原生回归')
        // Source checks ran earlier in this run only when the plan asked for them.
        await stage('正式前端构建', () =>
            run(process.execPath, ['.dev/scripts/frontend-build.mjs', ...(runSource ? ['--typechecked'] : [])]),
        )
        await stage('Windows 原生测试', () => run('cargo', ['test', ...manifest, '--release', '--locked']))
    }
}

async function checkSource() {
    for (const { name, args, cache } of typeChecks(!process.env.CI)) {
        const mode = !cache ? '完整' : existsSync(new URL('../../' + cache, import.meta.url)) ? '增量' : '首次'
        await stage(name + '类型检查（' + mode + '）', () => run(process.execPath, args))
    }
    for (const task of ['test:architecture', 'test:localization', 'test:scopes']) {
        await stage(task, () => npm(['run', task]))
    }
    await stage('文件格式', () => run(process.execPath, ['.dev/scripts/style-check.mjs']))
    await stage('源码格式', () => run(process.execPath, ['.dev/scripts/format.mjs', '--check']))
}

function main() {
    const [mode, ...args] = process.argv.slice(2)
    if (mode === 'source') {
        return checkSource()
    } else if (mode === 'baseline') {
        const { values } = parseArgs({
            args,
            options: { list: { type: 'boolean' }, timings: { type: 'boolean' } },
        })
        return baseline(values)
    } else if (mode === 'module') {
        const { values, positionals } = parseArgs({
            args,
            allowPositionals: true,
            options: { list: { type: 'boolean' }, 'last-failed': { type: 'boolean' } },
        })
        if (!positionals.length)
            throw new Error(
                `用法：npm run test:module -- <模块> [--list] [--last-failed]\n模块：${Object.keys(moduleTests).join(', ')}`,
            )
        console.log(`浏览器模块 ${positionals.join(', ')}`)
        playwright(positionals, values)
    } else if (mode === 'logic') {
        const { values, positionals } = parseArgs({
            args,
            allowPositionals: true,
            options: { list: { type: 'boolean' } },
        })
        if (!positionals.length)
            throw new Error(`用法：npm run test:logic -- <模块> [--list]\n模块：${Object.keys(moduleTests).join(', ')}`)
        console.log(`逻辑用例 ${positionals.join(', ')}`)
        playwright(positionals, { logic: true, list: values.list })
    } else if (mode === 'changed' || mode === 'verify') {
        const { values } = parseArgs({
            args,
            options: {
                list: { type: 'boolean' },
                base: { type: 'string' },
                'dry-run': { type: 'boolean' },
                serial: { type: 'boolean' },
                ...(mode === 'changed' ? { 'frontend-only': { type: 'boolean' } } : {}),
                'github-output': { type: 'boolean' },
                production: { type: 'boolean' },
                task: { type: 'string', multiple: true },
                module: { type: 'string', multiple: true },
            },
        })
        return checkChanged(values)
    } else {
        throw new Error('请运行 npm run test:module、npm run test:changed 或 npm run verify')
    }
}

try {
    await stage(process.argv[2] === 'source' ? '源码检查合计' : '验证总计', main)
} catch (error) {
    console.error(error.message)
    process.exitCode = error.interrupted ? error.status : 1
}
