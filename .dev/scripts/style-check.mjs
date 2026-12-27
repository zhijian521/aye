// 按 .editorconfig 检查文本文件：LF 换行、末尾换行、无行尾空白、空格缩进。
// 用法：node .dev/scripts/style-check.mjs           检查全部受版本管理的文本文件
//       node .dev/scripts/style-check.mjs --staged  只检查已暂存的文件（提交钩子使用）
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'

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

export function checkFiles(files, read = (file) => readFileSync(file, 'utf8')) {
    const failures = []
    for (const file of files) {
        if (!textFiles.test(file) || skipped.test(file)) continue
        if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue
        const problems = styleProblems(read(file), file)
        if (problems.length) failures.push(file + '：' + problems.join('、'))
    }
    return failures
}

function git(args) {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split('\0')
        .filter(Boolean)
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href) {
    const staged = process.argv.includes('--staged')
    const files = staged
        ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])
        : [...git(['ls-files', '--cached', '-z']), ...git(['ls-files', '--others', '--exclude-standard', '-z'])]
    const failures = checkFiles(files)
    if (failures.length) {
        console.error('文件格式不符合 .editorconfig：\n' + failures.join('\n'))
        process.exitCode = 1
    } else console.log('文件格式符合 .editorconfig')
}
