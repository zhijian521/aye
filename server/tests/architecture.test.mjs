import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const source = fileURLToPath(new URL('../src/', import.meta.url))
const moduleOf = (relative) => (relative.split(path.sep)[0] === 'modules' ? relative.split(path.sep)[1] : undefined)

test('business modules depend on their own files, shared infrastructure and the public session contract', async () => {
    const files = await readdir(source, { recursive: true })
    for (const file of files.filter((file) => file.endsWith('.ts'))) {
        const contents = await readFile(path.resolve(source, file), 'utf8')
        for (const { fileName } of ts.preProcessFile(contents, true, true).importedFiles) {
            if (!fileName.startsWith('.')) continue
            const target = path.relative(source, path.resolve(source, path.dirname(file), fileName))
            assert.ok(!target.startsWith('..'), `${file} imports outside server/src: ${fileName}`)
            const from = moduleOf(file)
            if (!from) continue
            const to = moduleOf(target)
            assert.ok(
                from === to ||
                    target === path.join('modules', 'account', 'access.js') ||
                    ['db.js', 'security.js'].includes(target),
                `${file} imports outside its module boundary: ${fileName}`,
            )
        }
    }
})
