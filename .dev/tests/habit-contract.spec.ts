import { expect, test } from '@playwright/test'
import { computed, effectScope, ref } from 'vue'
import { createWorkspace, moduleSession } from '../../app/src/shared/workspace'
import { createHabitSync } from '../../app/src/features/project-todos/habits/habit-sync'
import { weeklyTotals } from '../../app/src/features/project-todos/habits/habits'
import { readFileSync } from 'node:fs'
import { installHabitEdits } from './fixtures/desktop-habits'

import type {
    Habit,
    HabitChangePage,
    HabitChangeQuery,
    HabitCloudChange,
    HabitDeltaApi,
} from '../../app/src/contracts/habits'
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
    recordDates: { valid: string[]; invalid: string[] }
    desired: Habit[]
    query: HabitChangeQuery
    batch: { revision: number; changes: HabitCloudChange[] }
    page: Omit<Extract<HabitChangePage, { status: 'ready' }>, 'changes'>
}

test('habit sync writes the shared delta request', { tag: '@logic' }, () => {
    const { base, desired, batch } = contract
    expect({ revision: base.revision, changes: diffHabitDelta(base, desired) }).toEqual(batch)
})

async function habitClient(read?: HabitDeltaApi['read'], receipt?: Promise<void>) {
    const scope = effectScope()
    const { habits, positions, revision } = contract.base
    let stored = { habits, baseline: habits, cloudPositions: positions, cloudRevision: revision, version: 1 }
    const uploads: HabitCloudChange[][] = []
    const apply = installHabitEdits()
    const requests: Record<string, unknown>[] = []
    let beforeWrite: (() => void) | undefined
    let writes = 0
    const workspace = createWorkspace(async <T>(request: Record<string, unknown>) => {
        if (request.op === 'select') return { id: 'reader', owner: 'reader', lease: '1', settings: {} } as T
        requests.push(request)
        if (request.op === 'readObject') {
            const { version, habits } = stored
            const view = request.knownVersion === version ? { version } : { version, habits }
            const data = request.part === 'checkIn' ? view : stored
            return { data: structuredClone(data), version: writes + 1 } as T
        }
        if (request.op !== 'writeObject' || request.version !== writes + 1) throw new Error('unexpected write')
        const hook = beforeWrite
        beforeWrite = undefined
        hook?.()
        stored = (request.edit ? apply(stored, request.edit) : structuredClone(request.data)) as typeof stored
        writes++
        return (writes + 1) as T
    })
    const { settings } = await workspace.select('resume')
    const auth = read && { owner: 'reader', session: 1 }
    const sync = scope.run(() =>
        createHabitSync(
            computed(() => moduleSession(workspace, auth, 'habits')),
            ref('reader'),
            () => ({
                read: read!,
                async write(revision, changes) {
                    uploads.push(changes)
                    await receipt
                    return { status: 'saved', revision: revision + 1 }
                },
            }),
            workspace,
        ),
    )!
    return {
        sync,
        settings,
        uploads,
        requests,
        stop: () => scope.stop(),
        stored: () => stored,
        writes: () => writes,
        failNext(hook: () => void) {
            beforeWrite = hook
        },
    }
}

function holdReply() {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
        release = resolve
    })
    return { pending, release }
}

const habitLogic = { tag: ['@logic', '@habits.sync'] }

test('habit sync rejects a whole page on an impossible record date', habitLogic, async () => {
    const { recordDates, batch, page, base } = contract
    const load = (date: string) =>
        loadHabitDelta(
            {
                read: async () => ({
                    ...page,
                    changes: batch.changes.map((change) =>
                        change.type === 'record' && change.value
                            ? { ...change, value: { ...change.value, date } }
                            : change,
                    ),
                }),
                write: async () => {
                    throw new Error('unexpected write')
                },
            },
            base,
            () => true,
        )
    for (const date of recordDates.valid) await expect(load(date), date).resolves.toBeDefined()
    for (const date of recordDates.invalid) await expect(load(date), date).rejects.toThrow()
})

const record = { type: 'record' as const, id: contract.base.habits[0].id, amount: 5, date: '2026-12-03' }
const unchanged = {
    status: 'ready' as const,
    revision: contract.base.revision,
    reset: false,
    changes: [],
    nextOffset: null,
}

test(
    'desktop check-ins submit one record and retry against the latest plan without mutating the baseline',
    habitLogic,
    async () => {
        const client = await habitClient()
        const command = { ...record, recordId: crypto.randomUUID(), reflection: '第一章' }
        try {
            const before = await client.sync.snapshot()
            client.requests.length = 0
            client.failNext(() => {
                throw new Error('full')
            })
            await expect(client.sync.change(command)).rejects.toThrow('full')
            expect(client.sync.habits.value).toEqual(before)
            expect(client.sync.recorded.value).toBeUndefined()
            expect(client.writes()).toBe(0)
            client.failNext(() => {
                const latest = client.stored()
                latest.version++
                latest.habits = latest.habits.map((item, index) => (index ? item : { ...item, title: '并发改名' }))
                throw { code: 'conflict' }
            })
            await client.sync.change(command)
            const { id, recordId, date, amount, reflection } = command
            const edit = { type: 'record', id, record: { id: recordId, date, amount, reflection } }
            expect(client.requests).toHaveLength(6)
            for (const [index, request] of client.requests.entries()) {
                if (index % 2 === 0)
                    expect(request).toMatchObject({ op: 'readObject', part: 'checkIn', knownVersion: 1 })
                else {
                    expect(request.edit).toEqual(edit)
                    expect(request).not.toHaveProperty('data')
                }
            }
            expect(client.sync.habits.value[0]).toMatchObject({
                title: '并发改名',
                records: [edit.record, ...before[0].records],
            })
            expect(client.stored().baseline).toEqual(contract.base.habits)
            expect(client.writes()).toBe(1)
            expect(client.sync.recorded.value).toEqual({ id })
        } finally {
            client.stop()
        }
    },
)

test(
    'duplicate check-ins and unchanged edits do not signal a new record, write or start a sync',
    habitLogic,
    async () => {
        let downloads = 0
        const client = await habitClient(async () => {
            downloads++
            return unchanged
        })
        try {
            await client.sync.refresh()
            const goal = contract.base.habits[0]
            const previous = goal.records[0]
            const command = { ...record, recordId: previous.id, date: previous.date, amount: previous.amount }
            client.stored().version++
            await client.sync.change(command)
            expect(client.sync.recorded.value).toBeUndefined()
            expect((await client.sync.change({ ...command, amount: 1 })).conflict).toBeTruthy()
            await client.sync.change({ type: 'edit', id: goal.id, goal, baseline: goal })
            await client.sync.change({ type: 'remove-record', id: goal.id, recordId: crypto.randomUUID() })
            await new Promise<void>((done) => setImmediate(done))
            expect([downloads, client.writes(), client.uploads.length]).toEqual([1, 0, 0])
            expect(client.sync.dirty.value).toBe(false)
        } finally {
            client.stop()
        }
    },
)

test('habit sync resumes with a fresh download even when the login object is unchanged', habitLogic, async () => {
    const gate = holdReply()
    let reads = 0
    const client = await habitClient(async () => {
        if (++reads === 1) {
            await gate.pending
            return unchanged
        }
        return { ...contract.page, changes: contract.batch.changes }
    })
    try {
        await expect.poll(() => reads).toBe(1)
        const first = client.sync.refresh()
        client.settings.paused = true
        await client.sync.change(record)
        expect(client.uploads).toHaveLength(0)
        client.settings.paused = false
        const resumed = client.sync.refresh()
        gate.release()
        await Promise.all([first, resumed])
        expect(reads).toBe(2)
        expect(client.sync.habits.value[0].target).toBe(contract.desired[0].target)
        expect(client.uploads).toEqual([
            [expect.objectContaining({ type: 'record', value: { amount: 5, date: record.date } })],
        ])
        expect(client.stored().cloudRevision).toBe(contract.page.revision + 1)
    } finally {
        gate.release()
        client.stop()
    }
})

test('re-enabling habit sync reconciles a saved upload before its original receipt returns', habitLogic, async () => {
    const gate = holdReply()
    const client = await habitClient(async (): Promise<HabitChangePage> => {
        const changes = client.uploads[0]
        return changes ? { ...contract.page, changes } : unchanged
    }, gate.pending)
    try {
        await client.sync.refresh()
        await client.sync.change(record)
        await expect.poll(() => client.uploads.length).toBe(1)
        const original = client.sync.refresh()
        await Promise.resolve()
        client.settings.habits = false
        client.settings.habits = true
        await expect.poll(() => client.stored().cloudRevision).toBe(contract.page.revision)
        const version = client.writes()
        gate.release()
        await original
        expect(client.writes()).toBe(version)
        expect(client.uploads).toHaveLength(1)
        expect(client.sync.habits.value[0].records.filter((entry) => entry.date === record.date)).toHaveLength(1)
    } finally {
        gate.release()
        client.stop()
    }
})

test('habit disposal drops late cloud changes and queued retries', habitLogic, async () => {
    const gate = holdReply()
    let reads = 0
    const client = await habitClient(async () => {
        reads++
        await gate.pending
        return { ...contract.page, changes: contract.batch.changes }
    })
    try {
        await expect.poll(() => reads).toBe(1)
        await client.sync.change(record)
        const pending = client.sync.refresh()
        await Promise.resolve()
        client.stop()
        gate.release()
        await pending
        expect([reads, client.writes(), client.uploads.length]).toEqual([1, 1, 0])
        expect(client.stored().cloudRevision).toBe(contract.base.revision)
        expect(client.sync.lastSynced.value).toBe(0)
    } finally {
        gate.release()
        client.stop()
    }
})

test('habit clients keep their own local queues for the same owner', habitLogic, async () => {
    const first = await habitClient()
    const second = await habitClient()
    try {
        await first.sync.change(record)
        expect([first.writes(), second.writes()]).toEqual([1, 0])
        expect(await second.sync.snapshot()).toEqual(contract.base.habits)
    } finally {
        first.stop()
        second.stop()
    }
})

test('habit reconciliation consumes a queued edit once when a cloud change arrives', habitLogic, async () => {
    const gate = holdReply()
    const reads: (number | undefined)[] = []
    const client = await habitClient(async ({ since }) => {
        reads.push(since)
        await gate.pending
        if (since === contract.base.revision) return { ...contract.page, changes: contract.batch.changes }
        return { ...unchanged, revision: since! }
    })
    try {
        await expect.poll(() => reads.length).toBe(1)
        await client.sync.change(record)
        const pending = client.sync.refresh()
        gate.release()
        await pending
        await new Promise<void>((done) => setImmediate(done))
        expect(reads).toEqual([contract.base.revision, contract.page.revision])
        expect(client.uploads).toHaveLength(1)
        expect(client.stored().habits[0].records[0].amount).toBe(record.amount)
        expect(client.sync.dirty.value).toBe(false)
    } finally {
        gate.release()
        client.stop()
    }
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
