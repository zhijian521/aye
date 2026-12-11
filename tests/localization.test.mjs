import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const load = async locale => JSON.parse(await readFile(new URL(`../src/localization/messages/${locale}.json`, import.meta.url), 'utf8'))
const placeholders = message => [...new Set([...message.matchAll(/\{([\w-]+)\}/g)].map(([, name]) => name))].sort()

test('locales have the same message keys and placeholders, including each plural form', async () => {
  const [source, english] = await Promise.all(['zh-CN', 'en-US'].map(load))
  assert.deepEqual(Object.keys(english).sort(), Object.keys(source).sort())
  for (const [key, message] of Object.entries(source)) {
    assert.equal(typeof message, 'string', key)
    assert.equal(typeof english[key], 'string', key)
    for (const variant of english[key].split('|')) {
      assert.ok(variant.trim() || !message.trim(), key)
      assert.deepEqual(placeholders(variant), placeholders(message), key)
    }
  }
})
