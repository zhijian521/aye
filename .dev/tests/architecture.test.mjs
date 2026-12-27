import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { parse } from 'vue/compiler-sfc'

const root = fileURLToPath(new URL('../../app/', import.meta.url))
const src = join(root, 'src')
const configPath = join(root, 'tsconfig.json')
const config = ts.readConfigFile(configPath, ts.sys.readFile)
const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
const layers = {
    app: ['app', 'desktop', 'features', 'localization', 'shared', 'ui'],
    desktop: ['desktop', 'contracts', 'localization', 'ui'],
    features: ['features', 'contracts', 'localization', 'shared', 'ui'],
    shared: ['shared', 'localization', 'ui'],
    contracts: ['contracts'],
    localization: ['localization'],
    ui: ['ui'],
}

const externalIconLibrary = /^(?:@lucide\/|lucide(?:-|\/|$)|@heroicons\/|@phosphor-icons\/|@iconify\/)/

function boundaryError(source, target, specifier) {
    if (externalIconLibrary.test(specifier)) return 'use the shared ZhijianIcons collection'
    const [layer, feature] = relative(src, source).split(sep)
    if (layer !== 'localization' && /^(?:vue-i18n|@intlify\/)/.test(specifier))
        return 'Vue I18n belongs in src/localization'
    if (layer !== 'desktop' && /^@tauri-apps\//.test(specifier)) return 'Tauri API belongs in src/desktop'
    if (!target || !Object.hasOwn(layers, layer)) return

    const path = relative(src, target)
    if (path.startsWith(`..${sep}`) || isAbsolute(path)) return 'import outside src'
    const [targetLayer, targetFeature] = path.split(sep)
    if (!layers[layer].includes(targetLayer)) return `src/${layer} cannot depend on src/${targetLayer}`
    if (layer === 'features' && targetLayer === 'features' && feature !== targetFeature) {
        return 'feature internals must not cross feature boundaries; compose in src/app'
    }
}

function importsOf(source, contents) {
    const imports = []
    if (source.endsWith('.vue')) {
        const { descriptor, errors } = parse(contents, { filename: source })
        assert.deepEqual(
            errors.map((error) => `${relative(root, source)}:${error.loc?.start?.line} ${error.message}`),
            [],
        )
        for (const block of [descriptor.script, descriptor.scriptSetup]) {
            if (block?.src) imports.push(block.src)
            if (block?.content) imports.push(...importsOf(`${source}.${block.lang ?? 'js'}`, block.content))
        }
        return imports
    }
    const tree = ts.createSourceFile(source, contents, ts.ScriptTarget.Latest, true)
    function visit(node) {
        let specifier
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier
        if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) specifier = node.argument.literal
        if (ts.isExternalModuleReference(node)) specifier = node.expression
        if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
        )
            specifier = node.arguments[0]
        if (specifier && ts.isStringLiteralLike(specifier)) imports.push(specifier.text)
        ts.forEachChild(node, visit)
    }
    visit(tree)
    return imports
}

function targetOf(source, specifier) {
    if (specifier.startsWith('.')) return resolve(dirname(source), specifier)
    if (specifier.startsWith('/src/')) return join(root, specifier.slice(1))
    const result = ts.resolveModuleName(specifier, source, options, ts.sys).resolvedModule
    if (result && !result.isExternalLibraryImport) return result.resolvedFileName
}

test('the application, feature, UI and desktop layers respect their import boundaries', async () => {
    const entries = await readdir(src, { recursive: true, withFileTypes: true })
    const violations = []
    for (const entry of entries) {
        if (
            !entry.isFile() ||
            !['.vue', '.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'].includes(extname(entry.name))
        )
            continue
        const source = join(entry.parentPath, entry.name)
        for (const specifier of importsOf(source, await readFile(source, 'utf8'))) {
            const problem = boundaryError(source, targetOf(source, specifier), specifier)
            if (problem) violations.push(`${relative(root, source)} → ${specifier}: ${problem}`)
        }
    }
    assert.deepEqual(violations, [])
})

test('the boundary check detects type, lazy and re-export dependencies', () => {
    const source = join(src, 'features', 'sample', 'Page.vue')
    const contents = `<script setup lang="ts">
    type App = import('../../app/pages').App
    const runtime = () => import('@tauri-apps/api/core')
    export { unsafe } from '../other/state'
    import { Button } from '../../ui'
  </script>`
    assert.deepEqual(
        importsOf(source, contents).filter((specifier) =>
            boundaryError(source, targetOf(source, specifier), specifier),
        ),
        ['../../app/pages', '@tauri-apps/api/core', '../other/state'],
    )
})

test('shared Markdown is available to features and cannot import them or enter the UI package', () => {
    const markdown = join(src, 'shared', 'markdown', 'render.ts')
    assert.equal(
        boundaryError(join(src, 'features', 'notes', 'NotesPage.vue'), markdown, '../../shared/markdown/render'),
        undefined,
    )
    assert.match(
        boundaryError(markdown, join(src, 'features', 'notes', 'notes-data.ts'), '../../features/notes/notes-data'),
        /cannot depend/,
    )
    assert.match(boundaryError(join(src, 'ui', 'index.ts'), markdown, '../shared/markdown/render'), /cannot depend/)
})

test('the app and component package do not depend on a separate icon library', async () => {
    const lock = JSON.parse(await readFile(new URL('../../package-lock.json', import.meta.url), 'utf8'))
    const packages = Object.keys(lock.packages).map((path) => path.split('node_modules/').at(-1))
    assert.deepEqual(
        packages.filter((name) => externalIconLibrary.test(name)),
        [],
    )
})

// 项目不加分号。事件里写多条语句时，格式化工具会去掉分号，Vue 就无法再把它当作语句执行。
test('template event handlers are single expressions or function calls', async () => {
    const problems = []
    for (const path of (await readdir(src, { recursive: true })).filter((path) => path.endsWith('.vue'))) {
        const { descriptor } = parse(await readFile(join(src, path), 'utf8'), { filename: path })
        const visit = (node) => {
            for (const prop of node.props ?? []) {
                // 7 为指令节点；字符串里的分号（如 data 地址）不算语句分隔。
                const expression = (prop.exp?.content ?? '').replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '')
                if (prop.type === 7 && prop.name === 'on' && expression.includes(';')) {
                    problems.push(`${path.split(sep).join('/')}:${prop.loc.start.line} ${expression}`)
                }
            }
            for (const child of node.children ?? []) visit(child)
        }
        if (descriptor.template?.ast) visit(descriptor.template.ast)
    }
    assert.deepEqual(problems, [], '模板事件只写一个表达式，多条语句写成 script 中的函数')
})

// 与 docs/standards/architecture.md 的体量上限保持一致。
test('features and source files stay within the size budgets in the architecture guide', async () => {
    const count = async (path) => (await readFile(path, 'utf8')).split('\n').length
    const within = async (dir, pattern) =>
        (await readdir(dir, { recursive: true }))
            .map((path) => join(dir, path))
            .filter((path) => pattern.test(path.split(sep).join('/')))
    const sizes = []
    for (const entry of await readdir(join(src, 'features'), { withFileTypes: true })) {
        if (entry.isDirectory()) {
            const files = await within(join(src, 'features', entry.name), /\.(vue|ts)$/)
            sizes.push([
                `src/features/${entry.name}`,
                33000,
                (await Promise.all(files.map(count))).reduce((sum, size) => sum + size, 0),
            ])
        }
    }
    for (const [dir, pattern, limit] of [
        [src, /\.(vue|ts|css)$/, 2000],
        [join(root, 'src-tauri', 'src'), /\.rs$/, 1500],
    ]) {
        for (const path of await within(dir, pattern)) {
            if (/\/tests\.rs$|\/tests\//.test(path.split(sep).join('/'))) continue
            sizes.push([relative(root, path).split(sep).join('/'), limit, await count(path)])
        }
    }
    assert.deepEqual(
        sizes
            .filter(([, limit, size]) => size > limit)
            .map(([path, limit, size]) => `${path}: ${size} 行，上限 ${limit}`),
        [],
    )
})
