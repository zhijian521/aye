import { expect, test } from '@playwright/test'
import { weeklyTotals } from '../../app/src/features/project-todos/habits/habits'
import { readFileSync } from 'node:fs'

import type { Habit, HabitChangePage, HabitChangeQuery, HabitCloudChange } from '../../app/src/contracts/habits'
import {
    diffHabitDelta,
    habitBatches,
    loadHabitDelta,
    type HabitDeltaBoard,
} from '../../app/src/features/project-todos/habits/habit-delta'

const contract = JSON.parse(
    readFileSync(new URL('../../server/tests/fixtures/habit-delta.json', import.meta.url), 'utf8'),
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

test('planned check-ins merge independently and ignore rest days for reminders only', { tag: '@logic' }, async () => {
    const { mergeHabits } = await import('../../app/src/features/project-todos/habits/habit-merge')
    const { planned } = await import('../../app/src/features/project-todos/habits/habit-plan')
    const current = contract.desired[0]
    const plan = current.plan
    expect(planned(plan, '2026-12-01')).toBe(true)
    expect(planned(plan, '2026-12-02')).toBe(false)
    expect(planned(plan, '2026-11-28')).toBe(false)
    expect(planned(plan, '2027-01-26')).toBe(false)
    const remote = { ...current, plan: { ...plan, archived: true } }
    const local = { ...current, records: [...current.records, { id: 'extra', date: '2026-12-02', amount: 10 }] }
    const [merged] = mergeHabits([current], [structuredClone(local)], [remote])
    expect(merged.plan?.archived).toBe(true)
    expect(merged.records).toHaveLength(2)
    expect(diffHabitDelta({ ...contract.base, habits: [current] }, [structuredClone(current)])).toEqual([])
})

test('large habit plans stay within the write limit and preserve order', { tag: '@logic' }, () => {
    const changes = Array.from({ length: 500 }, (_, i) => ({
        type: 'goal' as const,
        habitId: String(i),
        value: {
            ...contract.desired[0],
            position: i,
            plan: {
                ...contract.desired[0].plan,
                activities: Array.from({ length: 12 }, (_, index) => '阅'.repeat(18) + index),
                sections: Array(7).fill('a'.repeat(64)),
            },
        },
    }))
    const batches = [...habitBatches(changes)]
    expect(batches.length).toBeGreaterThan(2)
    for (const batch of batches) {
        expect(batch.length).toBeLessThanOrEqual(256)
        expect(Buffer.byteLength(JSON.stringify({ revision: 0xffffffff, changes: batch }))).toBeLessThan(256 * 1024)
    }
    expect(batches.flat()).toEqual(changes)
})

test(
    'weekly totals start on Monday, span years and count only the last eight weeks through today',
    { tag: '@logic' },
    () => {
        const dates = [
            '2026-11-15',
            '2026-11-16',
            '2026-12-27',
            '2026-12-28',
            '2027-01-03',
            '2027-01-04',
            '2027-01-04',
            '2027-01-05',
        ]
        const weeks = weeklyTotals(
            dates.map((date, i) => ({ date, id: String(i), amount: i + 1 })),
            new Date(2027, 0, 4, 11),
        )
        expect(weeks.map((w) => w.amount)).toEqual([2, 0, 0, 0, 0, 3, 9, 13])
        expect(weeks.at(-1)).toMatchObject({ start: '2027-01-04', end: '2027-01-10' })
    },
)
