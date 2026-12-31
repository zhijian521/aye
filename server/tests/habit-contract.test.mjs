import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { changeBatch, changeQuery } from '../dist/modules/habits/schema.js'

const { base, desired, query, batch, recordDates } = JSON.parse(
    readFileSync(new URL('./fixtures/habit-delta.json', import.meta.url), 'utf8'),
)

test('habit record dates agree with the client on leap days and month boundaries', () => {
    const entry = batch.changes.find((change) => change.type === 'record' && change.value)
    const accepts = (date) =>
        changeBatch.safeParse({
            revision: batch.revision,
            changes: [{ ...entry, value: { ...entry.value, date } }],
        }).success
    for (const date of recordDates.valid) assert.equal(accepts(date), true, date)
    for (const date of recordDates.invalid) assert.equal(accepts(date), false, date)
})

test('habit validation accepts the shared delta and rejects snapshot writes', () => {
    assert.deepEqual(changeQuery.parse({ since: String(query.since) }), query)
    assert.deepEqual(changeBatch.parse(batch), batch)
    assert.equal(changeBatch.safeParse({ revision: base.revision, habits: desired }).success, false)
    assert.equal(changeBatch.safeParse({ revision: 0, changes: [] }).success, false)
    assert.equal(changeBatch.safeParse({ ...batch, owner: 'other' }).success, false)
})

test('plan references are bounded and cannot include note text or invalid weekdays', () => {
    const goal = batch.changes[0]
    for (const patch of [
        { body: 'private' },
        { title: 'duplicate' },
        { weekdays: [0, 0] },
        { weekdays: [7] },
        { weekdays: [] },
        { sections: ['chapter'] },
        { taskIds: [] },
        { activities: ['a', 'a'] },
        { activities: [' a'] },
        { activities: ['a'.repeat(21)] },
        { activities: Array.from({ length: 13 }, (_, i) => String(i)) },
        { weeks: 521 },
        { start: '2026-02-29' },
    ]) {
        const value = { ...goal.value, plan: { ...goal.value.plan, ...patch } }
        assert.equal(changeBatch.safeParse({ revision: 0, changes: [{ ...goal, value }] }).success, false)
    }
})

test('reflections can be logged alone and reject blank, non-text and oversized values', () => {
    const entry = batch.changes.find((change) => change.type === 'record' && change.value)
    const accepts = (reflection) =>
        changeBatch.safeParse({
            revision: 1,
            changes: [{ ...entry, value: { date: entry.value.date, amount: 1, reflection } }],
        }).success
    assert.equal(accepts('感想'.repeat(500)), true)
    for (const invalid of [' ', '\n', 8, null, '文'.repeat(1001)]) assert.equal(accepts(invalid), false)
})
