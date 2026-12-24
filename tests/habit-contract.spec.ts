import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

import type { Habit, HabitChangePage, HabitChangeQuery, HabitCloudChange } from '../src/contracts/habits'
import { diffHabitDelta, loadHabitDelta, type HabitDeltaBoard } from '../src/features/project-todos/habits/habit-delta'

const contract = JSON.parse(
    readFileSync(new URL('../server/tests/fixtures/habit-delta.json', import.meta.url), 'utf8'),
) as {
    base: HabitDeltaBoard
    desired: Habit[]
    query: HabitChangeQuery
    batch: { revision: number; changes: HabitCloudChange[] }
    page: Omit<Extract<HabitChangePage, { status: 'ready' }>, 'changes'>
}

test('habit sync writes the shared delta request', { tag: '@logic' }, () => {
    const { base, desired, batch } = contract
    expect({ revision: base.revision, changes: diffHabitDelta(base, desired) }).toEqual(batch)
})

test('habit sync loads the shared delta and tracks deletions', async () => {
    const { base, desired, batch, page } = contract
    const removed = base.habits[1]
    const removedRecord = base.habits[0].records[0]
    const result = await loadHabitDelta(
        {
            read: async ({ since, through, offset = 0 }) => {
                expect({ since, through, offset }).toEqual(contract.query)
                return { ...page, changes: batch.changes }
            },
            write: async () => {
                throw new Error('Loading a delta must never write to the service')
            },
        },
        base,
        () => true,
    )

    expect(result).toEqual({
        board: { revision: page.revision, habits: desired, positions: { [desired[0].id]: 0, [desired[1].id]: 2 } },
        removedGoals: [removed.id],
        removedCheckIns: [`${base.habits[0].id}/${removedRecord.id}`],
    })
})
