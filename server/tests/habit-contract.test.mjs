import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { changeBatch, changeQuery } from '../dist/modules/habits/schema.js'

const { base, desired, query, batch } = JSON.parse(
    readFileSync(new URL('./fixtures/habit-delta.json', import.meta.url), 'utf8'),
)

test('habit validation accepts the shared delta and rejects snapshot writes', () => {
    assert.deepEqual(changeQuery.parse({ since: String(query.since) }), query)
    assert.deepEqual(changeBatch.parse(batch), batch)
    assert.equal(changeBatch.safeParse({ revision: base.revision, habits: desired }).success, false)
    assert.equal(changeBatch.safeParse({ revision: 0, changes: [] }).success, false)
    assert.equal(changeBatch.safeParse({ ...batch, owner: 'other' }).success, false)
})
