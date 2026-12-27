// 用 Prettier 重排或检查受版本管理的源码。范围与例外见 .prettierignore。
// 用法：node .dev/scripts/format.mjs            重排全部受管理的文件
//       node .dev/scripts/format.mjs --check    只检查，不写入
//       node .dev/scripts/format.mjs --staged   只检查已暂存的文件（提交钩子使用）
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sourceFiles = /\.(?:ts|vue|css|mjs|js|json|yml|yaml|html)$/i
const config = join(root, '.prettierrc.json')

// 返回格式与 Prettier 输出不一致的文件。write 为真时直接写入。
export async function unformatted(files, { write = false } = {}) {
    const problems = []
    for (const file of files) {
        if (!sourceFiles.test(file)) continue
        const path = join(root, file)
        if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue
        const { ignored } = await prettier.getFileInfo(path, {
            ignorePath: join(root, '.prettierignore'),
            resolveGlobalConfig: false,
        })
        if (ignored) continue
        const source = readFileSync(path, 'utf8')
        const options = await prettier.resolveConfig(path, { config, editorconfig: false, useCache: false })
        const output = await prettier.format(source, { ...options, filepath: path })
        if (output === source) continue
        if (write) writeFileSync(path, output)
        problems.push(file)
    }
    return problems
}

function git(args) {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split('\0')
        .filter(Boolean)
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href) {
    const staged = process.argv.includes('--staged')
    const files = staged
        ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])
        : [...git(['ls-files', '--cached', '-z']), ...git(['ls-files', '--others', '--exclude-standard', '-z'])]
    let problems = await unformatted(files, { write: !process.argv.includes('--check') && !staged })
    // 少数 Vue 模板首次重排后输出还会变化，写入时重复到结果稳定，保证检查与重排一致。
    for (let pass = 0; problems.length && !process.argv.includes('--check') && !staged && pass < 2; pass++) {
        problems = await unformatted(problems, { write: true })
    }
    if (problems.length) {
        console.error(
            `以下 ${problems.length} 个文件的格式与 Prettier 不一致，运行 npm run format 后重新暂存：\n` +
                problems.join('\n'),
        )
        process.exitCode = 1
    } else console.log(staged ? '已暂存文件的格式符合规范' : '源码格式符合规范')
}
