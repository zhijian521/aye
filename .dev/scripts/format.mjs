// 用 Prettier 重排或检查受版本管理的源码。范围与例外见 .prettierignore。
// 用法：node .dev/scripts/format.mjs            重排全部受管理的文件
//       node .dev/scripts/format.mjs --check    只检查，不改源码。加 --no-cache 可禁用缓存
//       node .dev/scripts/format.mjs --staged   只检查已暂存的文件（提交钩子使用）
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'
import { withFormatFiles } from './style-check.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sourceFiles = /\.(?:ts|vue|css|mjs|js|json|yml|yaml|html)$/i

// 只保存本轮通过的摘要。路径会影响解析器和 overrides，不能只比较内容或修改时间。
export function formatCache(path, read = (file) => readFileSync(join(root, file))) {
    const inputs = createHash('sha256').update(JSON.stringify([process.version, prettier.version]))
    try {
        for (const file of [
            '.dev/scripts/format.mjs',
            '.dev/scripts/style-check.mjs',
            '.prettierrc.json',
            '.prettierignore',
            'package-lock.json',
        ]) {
            inputs.update(read(file)).update('\0')
        }
    } catch {
        // 版本信息不全时，照常交给 Prettier 逐项检查。
        return undefined
    }
    let previous = new Set()
    try {
        const records = JSON.parse(readFileSync(path, 'utf8'))
        if (Array.isArray(records)) previous = new Set(records)
    } catch {
        // 缓存不存在或损坏时重新检查。
    }
    const verified = new Set()
    return {
        digest: (file, source) => inputs.copy().update(file).update('\0').update(source).digest('hex'),
        previous,
        verified,
        hits: 0,
        save() {
            try {
                mkdirSync(dirname(path), { recursive: true })
                writeFileSync(path, JSON.stringify([...verified]))
            } catch {
                console.warn('格式检查缓存写入失败，下次将重新核对文件')
            }
        },
    }
}

// 返回格式与 Prettier 输出不一致的文件。write 为真时直接写入。
export async function unformatted(files, { write = false, cache, base = root } = {}) {
    const problems = []
    const config = join(base, '.prettierrc.json')
    for (const file of files) {
        if (!sourceFiles.test(file)) continue
        const path = join(base, file)
        if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue
        const { ignored } = await prettier.getFileInfo(path, {
            ignorePath: join(base, '.prettierignore'),
            resolveGlobalConfig: false,
        })
        if (ignored) continue
        const source = readFileSync(path, 'utf8')
        const digest = cache?.digest(file, source)
        if (cache?.previous.has(digest)) {
            cache.hits++
            cache.verified.add(digest)
            continue
        }
        const options = await prettier.resolveConfig(path, { config, editorconfig: false, useCache: false })
        const output = await prettier.format(source, { ...options, filepath: path })
        if (output === source) {
            cache?.verified.add(digest)
            continue
        }
        if (write) writeFileSync(path, output)
        problems.push(file)
    }
    return problems
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replaceAll('\\', '/')}`).href) {
    const staged = process.argv.includes('--staged')
    const write = !process.argv.includes('--check') && !staged
    const cache =
        staged || process.env.CI || process.argv.includes('--no-cache')
            ? undefined
            : formatCache(join(root, 'node_modules/.cache/aye/format.json'))
    let problems = await withFormatFiles(staged, (files, base) => unformatted(files, { write, cache, base }))
    // 少数 Vue 模板首次重排后输出还会变化，写入时重复到结果稳定，保证检查与重排一致。
    for (let pass = 0; problems.length && write && pass < 2; pass++) {
        problems = await unformatted(problems, { write, cache })
    }
    if (problems.length) {
        console.error(
            `以下 ${problems.length} 个文件的格式与 Prettier 不一致，运行 npm run format 后重新暂存：\n` +
                problems.join('\n'),
        )
        process.exitCode = 1
    } else {
        cache?.save()
        const reuse = cache ? `（复用 ${cache.hits}/${cache.verified.size}）` : ''
        console.log(staged ? '已暂存文件的格式符合规范' : '源码格式符合规范' + reuse)
    }
}
