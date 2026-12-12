import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { moduleTests, playwrightGrep, selectChecks } from './test-scopes.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

function run(command, args, overrides) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...overrides } })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${[command, ...args].join(' ')} 失败（${result.status ?? result.signal}）`)
}

function npm(args, overrides) {
  const cli = process.env.npm_execpath
  if (!cli) throw new Error('请从 npm run 启动测试命令')
  run(process.execPath, [cli, ...args], overrides)
}

function playwright(modules, { list = false, production = false } = {}) {
  const args = ['node_modules/@playwright/test/cli.js', 'test']
  if (modules !== 'full') args.push('--grep', playwrightGrep(modules))
  if (list) args.push('--list')
  run(process.execPath, args, { AYE_E2E_DEV: production ? '0' : '1' })
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function scopedPaths(base) {
  const revision = base === undefined ? 'HEAD' : git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]).trim()
  const comparison = base === undefined ? revision : git(['merge-base', 'HEAD', revision]).trim()
  const tracked = git(['diff', '--name-only', '--no-renames', '-z', comparison, '--'])
  const staged = git(['diff', '--cached', '--name-only', '--no-renames', '-z', comparison, '--'])
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'])
  return { comparison, paths: (tracked + staged + untracked).split('\0').filter(Boolean) }
}

function showPlan(plan, production) {
  for (const { path, checks, unknown } of plan.reasons) {
    console.log(`  ${path} → ${checks.join(', ') || '仅文档'}${unknown ? '（路径未登记，使用全量检查）' : ''}`)
  }
  const { web, source, package: componentPackage, server, windows } = plan
  const checks = [
    web === 'full' ? '完整前端与生产回归' : web.length && `浏览器模块 ${web.join(', ')}（${production ? '生产构建' : '开发模式'}）`,
    source && '前端源码与测试类型检查', componentPackage && web !== 'full' && '组件包', server && '服务端', windows && 'Windows 原生',
  ].filter(Boolean)
  console.log(checks.length ? `将执行 ${checks.join('、')}` : '没有需要运行的自动化测试')
}

function writeGitHubOutputs({ web, source, package: componentPackage, server, windows }) {
  const path = process.env.GITHUB_OUTPUT
  if (!path) throw new Error('缺少 GITHUB_OUTPUT')
  const browser = web.length > 0
  const frontend = browser || source || componentPackage
  appendFileSync(path, `frontend=${frontend}\nbrowser=${browser}\nserver=${server}\nwindows=${windows}\n`)
}

function checkChanged({ base, 'dry-run': dryRun, 'github-output': githubOutput, 'frontend-only': frontendOnly, production }) {
  let plan
  try {
    const { comparison, paths } = scopedPaths(base)
    console.log(`与 ${comparison} 比较，包含暂存、未暂存及未跟踪文件`)
    plan = selectChecks(paths)
  } catch (error) {
    console.warn(`无法可靠取得改动范围，将执行全量检查。${error.stderr?.toString().trim() ?? error.message}`)
    plan = selectChecks(['无法确定的 Git 改动范围'])
  }
  showPlan(plan, production)
  if (githubOutput) writeGitHubOutputs(plan)
  if (dryRun) return

  const { web, source, package: componentPackage, server, windows } = plan
  if (web === 'full') {
    npm(['run', 'check'])
  } else {
    if (source) npm(['run', 'check:source'])
    if (componentPackage) npm(['run', 'test:package'])
  }
  if (web.length) {
    const productionBrowser = production || web === 'full'
    if (productionBrowser) run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--mode', 'e2e'])
    playwright(web, { production: productionBrowser })
  }
  if (frontendOnly) return
  if (server) npm(['--prefix', 'server', 'run', 'check'], { AYE_TEST_MYSQL: '0' })
  if (windows) {
    const manifest = ['--manifest-path', 'src-tauri/Cargo.toml']
    run('cargo', ['fmt', ...manifest, '--', '--check'])
    if (process.platform !== 'win32') throw new Error('请在 Windows 或 CI 补跑原生回归')
    run(process.execPath, ['node_modules/vite/bin/vite.js', 'build'])
    run('cargo', ['test', ...manifest, '--release', '--locked'])
  }
}

try {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === 'module') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { list: { type: 'boolean' } } })
    if (!positionals.length) throw new Error(`用法：npm run test:module -- <模块> [--list]\n模块：${Object.keys(moduleTests).join(', ')}`)
    for (const name of positionals) if (!Object.hasOwn(moduleTests, name)) throw new Error(`未知模块 ${name}，可选 ${Object.keys(moduleTests).join(', ')}`)
    console.log(`浏览器模块 ${positionals.join(', ')}`)
    playwright(positionals, values)
  } else if (mode === 'changed') {
    const { values } = parseArgs({
      args,
      options: {
        base: { type: 'string' },
        'dry-run': { type: 'boolean' },
        'frontend-only': { type: 'boolean' },
        'github-output': { type: 'boolean' },
        production: { type: 'boolean' },
      },
    })
    checkChanged(values)
  } else {
    throw new Error('请运行 npm run test:module 或 npm run test:changed')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
