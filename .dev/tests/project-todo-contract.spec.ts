import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

import type { ProjectBoard, ProjectTodoCommand } from '../../app/src/contracts/project-todos'
import { saveLocalProjectBoard, validateWebBoard } from '../../app/src/features/project-todos/local-project-todos'
import { createTodoQueries } from '../../app/src/features/project-todos/todo-queries'
import { localDate, localDateAfter } from '../../app/src/features/project-todos/task-planning'
import { createWorkspace, type Space } from '../../app/src/shared/workspace'

const contract = JSON.parse(
    readFileSync(new URL('../../server/tests/fixtures/project-todo-commands.json', import.meta.url), 'utf8'),
) as {
    initial: ProjectBoard
    steps: {
        name: string
        revision: number
        command: ProjectTodoCommand
        nextRevision: number
        status?: 'conflict'
        error?: { message: string }
    }[]
    finalProjects: ProjectBoard['projects']
}

test('local todo writes follow the shared command contract', { tag: '@logic' }, () => {
    const board = structuredClone(contract.initial)
    for (const step of contract.steps) {
        const before = structuredClone(board)
        if (step.error)
            expect(() => saveLocalProjectBoard(board, step.revision, step.command), step.name).toThrow(
                step.error.message,
            )
        else {
            const result = saveLocalProjectBoard(board, step.revision, step.command)
            expect(result.status, step.name).toBe(step.status ?? 'saved')
            expect(result.board.revision, step.name).toBe(step.nextRevision)
        }
        if (step.nextRevision === before.revision) expect(board, step.name).toEqual(before)
    }
    expect(board.projects).toEqual(contract.finalProjects)
})

test('web export rejects duplicate projects or tasks and leaves the source unchanged', { tag: '@logic' }, () => {
    const original = structuredClone(contract.initial)
    const project = original.projects[0]
    expect(() => validateWebBoard(original)).not.toThrow()
    expect(() => validateWebBoard({ ...original, projects: [project, project] })).toThrow('invalid_project')
    expect(() =>
        validateWebBoard({ ...original, projects: [{ ...project, tasks: [...project.tasks, ...project.tasks] }] }),
    ).toThrow('invalid_task')
    expect(original).toEqual(contract.initial)
})

test(
    'outgoing queue preserves later operations during a slow write and invalidates old receipts',
    { tag: '@logic' },
    async () => {
        const { createWorkspace } = await import('../../app/src/shared/workspace')
        const { createTransfer } = await import('../../app/src/features/project-todos/transfer')
        const first = { operation: 'a', revision: 1, body: { command: {}, base: null } }
        const entries = [first]
        const request = async (req: Record<string, unknown>) => {
            if (req.op === 'select') return { lease: req.mode, settings: { todos: true } }
            if (req.op === 'queue') return entries[0] ?? null
            if (req.op === 'ack') {
                expect(req.operation).toBe(entries[0]?.operation)
                entries.shift()
            }
            if (req.op === 'cursor') return { since: 0 }
            if (req.op === 'receive') return { changed: false }
        }
        const storage = createWorkspace(request as Parameters<typeof createWorkspace>[0])
        await storage.select('resume')
        let release!: () => void
        const gate = () =>
            new Promise<void>((resolve) => {
                release = resolve
            })
        let pending = gate()
        let started = 0
        const sync = createTransfer(storage, storage.ready, () => ({
            async send(item) {
                started++
                await pending
                return { status: 'saved', operation: item.operation }
            },
            async pull() {
                return { status: 'ready', through: 0, next: null, entries: [] }
            },
        }))
        const receipts: string[] = []
        sync.receipts.add((id, status) => receipts.push(id + '-' + status))
        const work = sync.run()
        await expect.poll(() => started).toBe(1)
        entries.push({ ...first, operation: 'b', revision: 2 })
        release()
        await work
        expect(entries).toEqual([])
        entries.push(first)
        pending = gate()
        const late = sync.run()
        await expect.poll(() => started).toBe(3)
        sync.reset()
        await storage.select('local')
        release()
        await late
        expect(entries).toEqual([first])
        expect(sync.lastSuccess.value).toBe(0)
        expect(receipts).toEqual(['a-synced', 'b-synced'])
    },
)

test('workbench reports offline, rejected and conflicting operations independently', { tag: '@logic' }, async () => {
    const { createTransfer } = await import('../../app/src/features/project-todos/transfer')
    const { AccountHttpError } = await import('../../app/src/contracts/account-service')
    const entry = { operation: 'first', revision: 1, body: { command: {}, base: null } }
    let blocked = false
    const storage = createWorkspace(async <T>(req: Record<string, unknown>) => {
        if (req.op === 'block') blocked = true
        if (req.op === 'queue') return (blocked ? { ...entry, conflict: null } : entry) as T
        return { lease: 'local', owner: 'owner', settings: { todos: true, paused: true } } as T
    })
    const space = await storage.select('resume')
    let status = 503
    const sync = createTransfer(storage, storage.ready, () => ({
        async send(item) {
            if (status === 409) return { status: 'conflict', operation: item.operation, current: null }
            throw new AccountHttpError(status, 'failure')
        },
        async pull() {
            throw new Error()
        },
    }))
    const seen: string[] = []
    sync.receipts.add((op, state) => seen.push(op + '-' + state))
    await sync.run()
    expect(seen).toEqual([])
    space.settings.paused = false
    for (status of [503, 403, 409]) {
        sync.reset()
        await sync.run()
    }
    sync.reset()
    expect([...new Set(seen)]).toEqual(['first-syncFailed', 'first-rejected', 'first-syncConflict'])
})

function queryFixture(load: () => Promise<ProjectBoard>) {
    const calls: Record<string, unknown>[] = []
    const workspace = createWorkspace(async <T>(request: Record<string, unknown>) => {
        calls.push(request)
        return (await load()) as T
    })
    const space: Space = { id: 'local', lease: 'first', owner: null, settings: {} }
    workspace.current.value = space
    const grant = { active: true }
    const queries = createTodoQueries(workspace, () => grant.active)
    return { calls, workspace, space, grant, queries }
}

test('workbench queries share today rules and return only active project summaries', { tag: '@logic' }, async () => {
    const today = localDate()
    const yesterday = localDateAfter(-1)
    const tomorrow = localDateAfter(1)
    const task = (id: string, dueDate: string | null, completedOn?: string) => ({
        id,
        title: id,
        dueDate,
        completedOn,
        completed: !!completedOn,
        description: 'private',
        plan: { checklist: [], link: 'https://private.example' },
    })
    const project = {
        id: 'one',
        title: 'One',
        description: 'private',
        archived: false,
        tasks: [
            task('next', tomorrow),
            task('now', today),
            task('late', yesterday),
            task('done', null, today),
            task('old', today, yesterday),
            task('none', null),
        ],
    }
    const board = { revision: 1, projects: [project, { ...project, id: 'hidden', archived: true }] }
    const { queries, calls } = queryFixture(async () => board)
    await expect(queries.projects()).resolves.toEqual({
        data: { items: [{ id: 'one', title: 'One' }], truncated: false },
    })
    const agenda = await queries.today()
    expect(agenda.data?.date).toBe(today)
    expect(agenda.data?.items.map(({ id, section }) => [id, section])).toEqual([
        ['late', 'overdue'],
        ['now', 'scheduled'],
        ['done', 'completed'],
    ])
    const range = await queries.range(today, tomorrow)
    if ('error' in range) throw new Error(range.error)
    expect(range.data.items.map(({ id }) => id)).toEqual(['now', 'old', 'next'])
    expect(range.data.items[0]).toEqual({
        id: 'now',
        title: 'now',
        projectId: 'one',
        projectTitle: 'One',
        dueDate: today,
        completed: false,
    })
    expect(JSON.stringify(agenda)).not.toContain('private')
    expect(calls).toEqual(Array(3).fill({ op: 'board', lease: 'first' }))
})

test('workbench queries reject bad dates before reading and flag truncated results', { tag: '@logic' }, async () => {
    const projects = Array.from({ length: 51 }, (_, i) => ({
        id: String(i),
        title: 'Project',
        archived: false,
        tasks: [{ id: 'task-' + i, title: 'Task', dueDate: '2028-02-29', completed: false, description: '' }],
    }))
    const { queries, calls } = queryFixture(async () => ({ revision: 1, projects }))
    for (const [from, to] of [
        ['2026-02-29', '2026-03-01'],
        ['2026-01-02', '2026-01-01'],
        ['2026-01-01', '2026-1-1'],
    ])
        await expect(queries.range(from, to)).resolves.toEqual({ error: 'invalidRange' })
    expect(calls).toHaveLength(0)
    const result = await queries.range('2028-02-29', '2028-02-29')
    if ('error' in result) throw new Error(result.error)
    expect(result.data.truncated).toBe(true)
    expect(result.data.items).toHaveLength(50)
    expect((await queries.projects()).data?.items).toHaveLength(50)
})

test(
    'workbench reads discard late results after cancellation or space changes and hide raw errors',
    { tag: '@logic' },
    async () => {
        for (const change of ['revoke', 'switch']) {
            const { workspace, space, grant, queries, calls } = queryFixture(async () => contract.initial)
            const pending = queries.projects()
            if (change === 'switch') workspace.current.value = { ...space, lease: 'second' }
            else grant.active = false
            await expect(pending).resolves.toEqual({ error: 'revoked' })
            await expect(queries.today()).resolves.toEqual({ error: 'revoked' })
            expect(calls).toHaveLength(1)
        }
        const { queries } = queryFixture(async () => {
            throw new Error('private path')
        })
        await expect(queries.projects()).resolves.toEqual({ error: 'unavailable' })
    },
)
