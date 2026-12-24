import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { getModule, moduleCatalog, selectors } from './module-catalog.mjs'

const root = new URL('../', import.meta.url)
const catalog = new URL('docs/modules/catalog.md', root)

const headingCache = new Map()

// 章节可写标题原文或文档内的短链接形式，例如「Windows 构建与冒烟」或「windows-构建与冒烟」。
function headings(file) {
    if (!headingCache.has(file)) {
        const names = new Set()
        for (const [, title] of readFileSync(new URL(file, root), 'utf8').matchAll(/^#{1,6} +(.+?)\s*#*\s*$/gm)) {
            names.add(title)
            names.add(
                title
                    .toLowerCase()
                    .replace(/[^\p{L}\p{N}\s-]/gu, '')
                    .trim()
                    .replace(/\s+/g, '-'),
            )
        }
        headingCache.set(file, names)
    }
    return headingCache.get(file)
}

function link(path) {
    const [file, anchor] = path.split('#')
    if (!existsSync(new URL(file, root))) throw new Error('模块目录引用的路径不存在 · ' + path)
    if (anchor && !headings(file).has(anchor)) throw new Error('模块目录引用的章节不存在 · ' + path)
    const target = relative(fileURLToPath(new URL('.', catalog)), fileURLToPath(new URL(file, root)))
    return (
        '[' +
        path +
        '](' +
        target.split(sep).join('/') +
        (anchor ? '#' + anchor.replace(/\s+/g, '-').toLowerCase() : '') +
        ')'
    )
}

function quick(id) {
    const { files, tags } = selectors(id)
    return [...files.map((file) => 'tests/' + file + '.spec.ts'), ...tags.map((tag) => '@' + tag)].join(' ')
}

function catalogMarkdown() {
    const lines = [
        '# 模块与验证目录',
        '',
        '由[注册表](../../scripts/module-catalog.mjs)生成。更新后运行 `npm run module:catalog:write`。返回[模块索引](README.md)。',
        '',
        '快测按整份文件或完整标签匹配。下列条目列出可用选择器，父模块也包含点号子项。系统模块使用 `verify`。实际文件还会应用[跨模块规则](../../scripts/test-scopes.mjs)。',
    ]
    for (const entry of moduleCatalog) {
        const { id, name, docs, paths, testFiles, tags, checks, consumers, expand } = entry
        const tests = [
            ...testFiles.map((file) => link('tests/' + file + '.spec.ts')),
            ...[id, ...tags].map((tag) => '`@' + tag + '`'),
        ]
        lines.push(
            '',
            '## ' + id + ' · ' + name,
            '',
            '- ' + docs.map(link).join(' · '),
            '- 入口 · ' + paths.map(link).join(' · '),
            ...(entry.browser ? ['- 快测 · ' + tests.join(' · ')] : []),
            ...(checks.includes('logic:' + id)
                ? ['- 逻辑快测 · `npm run test:logic -- ' + id + '`（只运行 `@logic` 用例，不启动浏览器）']
                : []),
            '- 指定模块验证 · `' + checks.join('`、`') + '`',
            ...(consumers.length ? ['- 关联模块 · ' + consumers.join('、')] : []),
            '- ' + expand,
        )
    }
    return lines.join('\n') + '\n'
}

function printModule(entry) {
    const { id, name, parent, consumers, paths, docs, expand, checks } = entry
    console.log(id + ' · ' + name + (parent ? '（' + getModule(parent).name + '）' : ''))
    const children = moduleCatalog.filter((item) => item.parent === id)
    if (children.length) console.log('子功能 · ' + children.map((item) => item.id).join('、'))
    console.log('代码 · ' + paths.join('、'))
    console.log('规范 · ' + docs.join('、'))
    if (consumers.length) console.log('关联模块 · ' + consumers.join('、'))
    console.log('复核 · ' + expand)
    if (entry.browser) {
        console.log('选择器 · ' + quick(id))
        console.log('开发快测 · npm run test:module -- ' + id + '  （加 --list 预览）')
    }
    if (checks.some((name) => name === 'logic:' + id)) {
        console.log('逻辑快测 · npm run test:logic -- ' + id + '  （不启动浏览器）')
    }
    console.log('指定范围 · ' + checks.join(', '))
    console.log('合并当前改动 · npm run verify -- --module ' + id + ' --dry-run')
}

try {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: { list: { type: 'boolean' }, 'check-docs': { type: 'boolean' }, 'write-docs': { type: 'boolean' } },
    })
    if (values['write-docs']) {
        writeFileSync(catalog, catalogMarkdown())
        console.log('已更新 docs/modules/catalog.md')
    } else if (values['check-docs']) {
        if (readFileSync(catalog, 'utf8').replaceAll('\r\n', '\n') !== catalogMarkdown()) {
            throw new Error('模块目录与注册表不一致，请运行 npm run module:catalog:write')
        }
        console.log('模块目录与注册表一致')
    } else if (values.list || !positionals.length) {
        for (const entry of moduleCatalog) console.log(entry.id.padEnd(24) + entry.name)
    } else {
        for (const id of positionals) printModule(getModule(id))
    }
} catch (error) {
    console.error(error.message)
    process.exitCode = 1
}
