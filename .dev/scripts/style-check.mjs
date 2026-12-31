// 按 .editorconfig 检查文本文件：LF 换行、末尾换行、无行尾空白、空格缩进。
// 用法：node .dev/scripts/style-check.mjs           检查全部受版本管理的文本文件
//       node .dev/scripts/style-check.mjs --staged  只检查已暂存的文件（提交钩子使用）
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const textFiles = /\.(?:ts|vue|css|mjs|js|json|md|yml|yaml|toml|rs|html|svg|ps1|sh)$/i
// 生成物、依赖和构建产物不参与检查。
const skipped =
    /^(?:node_modules\/|app\/(?:dist(?:-lib)?|public|src-tauri\/(?:gen|target))\/|\.dev\/output\/|server\/node_modules\/|\.workbuddy\/)/

export function styleProblems(text, file) {
    const problems = []
    const body = file.endsWith('.md') ? text.replaceAll(/[ ]{2,}\n/g, '\n') : text
    if (text.includes('\r')) problems.push('应使用 LF 换行')
    if (/[ \t]+\n/.test(body)) problems.push('行尾有多余空白')
    if (text && !text.endsWith('\n')) problems.push('文件末尾应有换行')
    if (/^[ \t]*\t/m.test(text)) problems.push('应使用空格缩进')
    return problems
}

export function checkFiles(files, base = root) {
    const failures = []
    for (const file of files) {
        if (!textFiles.test(file) || skipped.test(file)) continue
        const path = join(base, file)
        if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue
        const problems = styleProblems(readFileSync(path, 'utf8'), file)
        if (problems.length) failures.push(file + '：' + problems.join('、'))
    }
    return failures
}

export async function withFormatFiles(staged, check, { cwd = root, env = process.env } = {}) {
    const git = (args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).split('\0').filter(Boolean)
    if (!staged)
        return check(
            [...git(['ls-files', '--cached', '-z']), ...git(['ls-files', '--others', '--exclude-standard', '-z'])],
            cwd,
        )

    // 同一文件可能只暂存了部分改动。一次性取出索引中的文本及规则，不读写工作区。
    const files = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).filter(
        (file) => textFiles.test(file) && !skipped.test(file),
    )
    if (!files.length) return check([], cwd)
    const snapshot = mkdtempSync(join(tmpdir(), 'aye-staged-'))
    try {
        const rules = git(['ls-files', '-z', '--', '.prettierrc.json', '.prettierignore'])
        const entries = [...new Set([...files, ...rules])]
        const prefix = '--prefix=' + snapshot.replaceAll('\\', '/') + '/'
        execFileSync('git', ['-c', 'core.autocrlf=false', 'checkout-index', prefix, '-z', '--stdin'], {
            cwd,
            env,
            input: entries.join('\0') + '\0',
        })
        return await check(files, snapshot)
    } finally {
        rmSync(snapshot, { recursive: true, force: true })
    }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href) {
    const failures = await withFormatFiles(process.argv.includes('--staged'), checkFiles)
    if (failures.length) {
        console.error('文件格式不符合 .editorconfig：\n' + failures.join('\n'))
        process.exitCode = 1
    } else console.log('文件格式符合 .editorconfig')
}
