import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { materialize } from '../dist/modules/habits/changes.js'
import { changeBatch, changeQuery, mutation } from '../dist/modules/habits/schema.js'

const { base, desired, query, batch } = JSON.parse(
  readFileSync(new URL('./fixtures/habit-delta.json', import.meta.url), 'utf8'),
)

test('habit validation accepts the shared delta and legacy board requests', () => {
  assert.deepEqual(changeQuery.parse({ since: String(query.since) }), query)
  assert.deepEqual(changeBatch.parse(batch), batch)
  const legacy = { revision: base.revision, habits: desired }
  assert.deepEqual(mutation.parse(legacy), legacy)
})

test('habit changes retain active goals and exclude deleted goals and records', () => {
  assert.deepEqual(materialize(changeBatch.parse(batch).changes), desired)
})
