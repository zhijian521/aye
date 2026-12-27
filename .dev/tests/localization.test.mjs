import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const messages = new URL('../../app/src/localization/messages/', import.meta.url)
const locales = ['zh-CN', 'en-US']
const read = (path) => readFile(new URL(path, messages), 'utf8')
const load = async (module, locale) => JSON.parse(await read(`${module}/${locale}.json`))
const placeholders = (message) => [...new Set([...message.matchAll(/\{([\w-]+)\}/g)].map(([, name]) => name))].sort()
const modules = (await readdir(messages, { withFileTypes: true }))
    .filter((file) => file.isDirectory())
    .map((file) => file.name)
    .sort()

test('each language entry includes each feature dictionary exactly once', async () => {
    assert.ok(modules.length > 1, 'keep dictionaries split by feature')
    for (const locale of locales) {
        const name = `${locale}.ts`
        const entry = ts.createSourceFile(name, await read(name), ts.ScriptTarget.Latest, true)
        const imports = new Map()
        let included
        for (const statement of entry.statements) {
            if (ts.isImportDeclaration(statement)) {
                assert.ok(ts.isStringLiteral(statement.moduleSpecifier) && statement.importClause?.name, name)
                imports.set(statement.importClause.name.text, statement.moduleSpecifier.text)
            } else if (ts.isExportAssignment(statement)) {
                assert.ok(ts.isObjectLiteralExpression(statement.expression), name)
                included = statement.expression.properties.map((property) => {
                    assert.ok(ts.isSpreadAssignment(property) && ts.isIdentifier(property.expression), name)
                    return imports.get(property.expression.text)
                })
            }
        }
        const files = modules.map((module) => `./${module}/${locale}.json`)
        assert.deepEqual([...imports.values()].sort(), files, name)
        assert.deepEqual(included?.sort(), files, name)
    }
})

test('feature dictionaries have matching keys and placeholders with no cross-module collisions', async () => {
    const seen = new Map()
    for (const module of modules) {
        const [source, english] = await Promise.all(locales.map((locale) => load(module, locale)))
        assert.ok(Object.keys(source).length, module)
        assert.deepEqual(Object.keys(english).sort(), Object.keys(source).sort(), module)
        for (const [key, message] of Object.entries(source)) {
            const context = `${module}: ${key}`
            assert.ok(!seen.has(key), `${context} also appears in ${seen.get(key)}`)
            seen.set(key, module)
            assert.equal(typeof message, 'string', context)
            assert.equal(typeof english[key], 'string', context)
            const expected = placeholders(message.split('|')[0])
            for (const variant of [...message.split('|'), ...english[key].split('|')]) {
                assert.ok(variant.trim() || !message.trim(), context)
                assert.deepEqual(placeholders(variant), expected, context)
            }
        }
    }
})
