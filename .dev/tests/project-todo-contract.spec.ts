import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

import type { ProjectBoard, ProjectTodoCommand } from '../../app/src/contracts/project-todos'
import { createDesktopBoard } from '../../app/src/features/project-todos/desktop-board'
import { saveLocalProjectBoard, validateWebBoard } from '../../app/src/features/project-todos/local-project-todos'
import { prepareTodoActions } from '../../app/src/features/project-todos/todo-actions'
import { createTodoQueries } from '../../app/src/features/project-todos/todo-queries'
import {
    editTaskCommand,
    inboxProjectId,
    localDate,
    localDateAfter,
} from '../../app/src/features/project-todos/task-planning'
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

test(
    'web board capacity rejects one extra byte without changing the revision and allows retry',
    { tag: ['@logic', '@todos.editor', '@todos.sync'] },
    () => {
        const tasks = Array.from({ length: 54 }, () => ({
            id: randomUUID(),
            title: '项目记录',
            description: '文'.repeat(1460),
            dueDate: null,
            completed: false,
        }))
        const project = { id: randomUUID(), title: '计划', archived: false, tasks }
        const board: ProjectBoard = { revision: 8, projects: [project] }
        const task = { projectId: inboxProjectId, id: randomUUID(), title: '保留原题' }
        saveLocalProjectBoard(board, 8, { ...task, type: 'task.create' })
        const before = structuredClone(board)
        const bytes = 240 * 1024 - Buffer.byteLength(JSON.stringify({ ...board, revision: 10 }))
        const description = '测'.repeat(Math.floor(bytes / 3)) + 'x'.repeat(bytes % 3)
        expect(description.length + 1).toBeLessThanOrEqual(1500)
        const command = { ...task, type: 'task.edit' as const, dueDate: null, description }
        expect(() => saveLocalProjectBoard(board, 9, { ...command, description: description + 'x' })).toThrow('240 KiB')
        expect(board).toEqual(before)
        expect(saveLocalProjectBoard(board, 9, command).status).toBe('saved')
        expect(Buffer.byteLength(JSON.stringify(board))).toBe(240 * 1024)
        saveLocalProjectBoard(board, 10, { ...command, description: '' })
        expect(board.projects).toEqual(before.projects)
        saveLocalProjectBoard(board, 11, { type: 'task.delete', projectId: task.projectId, id: task.id })
        expect(board.projects).toEqual([project])
        saveLocalProjectBoard(board, 12, { type: 'project.delete', id: project.id })
        expect(board).toEqual({ revision: 13, projects: [] })
    },
)

test(
    'desktop archive retries a lost reply once in the same space and never replays a conflict',
    { tag: ['@logic', '@todos.archive', '@todos.sync'] },
    async () => {
        const writes: Record<string, unknown>[] = []
        const request = async (req: Record<string, unknown>) => {
            if (req.op === 'select') return { lease: req.mode, settings: {} }
            writes.push(req)
            if (req.id === 'stale') throw { code: 'conflict' }
            if (req.id === 'switch') await workspace.select('account')
            if (writes.length % 2 || req.id === 'switch') throw new Error('lost reply')
            return req.op === 'archive' ? 1 : {}
        }
        const workspace = createWorkspace(request as Parameters<typeof createWorkspace>[0])
        await workspace.select('local')
        const desktop = createDesktopBoard(workspace)
        await expect(desktop.archive('all', 4)).resolves.toBe(1)
        await desktop.restore('item', 5)
        expect(writes[0]).toMatchObject({ op: 'archive', expected: 4, scope: 'all', operation: expect.any(String) })
        expect(writes[2]).toMatchObject({ op: 'restore', expected: 5, id: 'item', operation: expect.any(String) })
        expect(writes[0]).toEqual(writes[1])
        expect(writes[2]).toEqual(writes[3])
        expect(writes[0].operation).not.toEqual(writes[2].operation)
        const changed = workspace.changed.value
        await expect(desktop.restore('stale', 5)).rejects.toMatchObject({ code: 'conflict' })
        expect(workspace.changed.value).toBe(changed + 1)
        await expect(desktop.restore('switch', 6)).rejects.toThrow()
        expect(writes).toHaveLength(6)
        expect(workspace.edited.value).toBe(2)
    },
)

test(
    'desktop completion commits one command and keeps previews isolated',
    { tag: ['@logic', '@todos.sync'] },
    async () => {
        const requests: Record<string, unknown>[] = []
        const request = async (req: Record<string, unknown>) => {
            if (req.op === 'select') return { lease: req.mode, settings: {} }
            requests.push(req)
            if (req.op === 'board') return structuredClone(contract.initial)
            if (req.operation === 'conflict') throw { code: 'conflict' }
            if (req.operation === 'full') throw new Error('full')
            return true
        }
        const storage = createWorkspace(request as Parameters<typeof createWorkspace>[0])
        const space = await storage.select('local')
        const desktop = createDesktopBoard(storage)
        const base = structuredClone(contract.initial)
        const project = base.projects[0]
        const task = project.tasks[0]
        const command = { type: 'task.complete' as const, projectId: project.id, id: task.id, completed: true }
        const save = (operation: string, source = base, completed = true) =>
            desktop.saveInSpace(space, source.revision, { ...command, completed }, operation, () => true, {
                base: source,
            })
        const done = await save('first')
        const completedOn = done.board.projects[0].tasks[0].completedOn
        expect(completedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
        expect(requests).toEqual([
            {
                op: 'save',
                expected: base.revision,
                operation: 'first',
                lease: space.lease,
                command: { ...command, completedOn },
            },
        ])
        expect(done.board.projects[1]).toBe(base.projects[1])
        expect(done.board.projects[0].tasks[1]).toBe(project.tasks[1])
        expect(done.board.projects[0].tasks[0].plan).toBe(task.plan)
        expect(base).toEqual(contract.initial)
        expect(desktop.completed.value?.id).toBe(task.id)
        const undone = await save('undo', done.board, false)
        expect(undone.board.projects).toEqual(base.projects)
        expect(requests[1].command).toEqual({ ...command, completed: false })
        expect(undone.board.revision).toBe(base.revision + 2)
        expect(storage.edited.value).toBe(2)
        await save('noop', done.board)
        expect(requests).toHaveLength(2)
        await expect(save('full')).rejects.toThrow('full')
        await expect(save('conflict')).resolves.toEqual({ status: 'conflict', board: contract.initial })
        expect(requests.map((req) => req.op)).toEqual(['save', 'save', 'save', 'save', 'board'])
        await storage.select('resume')
        await expect(save('stale')).rejects.toThrow()
        expect(requests).toHaveLength(5)
        expect(storage.edited.value).toBe(2)
        expect(base).toEqual(contract.initial)
    },
)

test(
    'desktop edits preserve the preview snapshot and only send one task',
    { tag: ['@logic', '@todos.sync'] },
    async () => {
        const requests: Record<string, unknown>[] = []
        const storage = createWorkspace(async <T>(req: Record<string, unknown>) => {
            requests.push(req)
            if (req.op === 'board') return structuredClone(contract.initial) as T
            if (req.operation === 'conflict') throw { code: 'conflict' }
            if (req.operation === 'full') throw new Error('full')
            return true as T
        })
        const space: Space = { id: 'local', lease: 'first', owner: null, settings: {} }
        storage.current.value = space
        const desktop = createDesktopBoard(storage)
        const base = structuredClone(contract.initial)
        const project = base.projects[0]
        const task = project.tasks[0]
        const change = editTaskCommand(project.id, task, '2028-02-29')
        let preview: ProjectBoard['projects'] | undefined
        const save = (operation: string, command: ProjectTodoCommand = change) =>
            desktop.saveInSpace(space, base.revision, command, operation, () => true, {
                base,
                preview: (projects) => {
                    preview = projects
                },
            })
        const saving = save('move date')
        expect(preview?.[0].tasks[0]).toEqual({ ...task, dueDate: '2028-02-29' })
        const result = await saving
        expect(result.board.projects).toBe(preview)
        expect(result.board.projects[1]).toBe(base.projects[1])
        expect(result.board.projects[0].tasks[1]).toBe(project.tasks[1])
        expect(result.board.projects[0].tasks[0].plan).toBe(task.plan)
        expect(requests).toEqual([
            { op: 'save', expected: base.revision, operation: 'move date', command: change, lease: space.lease },
        ])
        const edited = await save('title', { ...change, title: '新标题', plan: null, destinationProjectId: project.id })
        expect(edited.board.projects[0].tasks[0]).not.toHaveProperty('plan')
        expect(requests[1]).not.toHaveProperty('board')
        await expect(save('full')).rejects.toThrow('full')
        await expect(save('conflict')).resolves.toEqual({ status: 'conflict', board: contract.initial })
        expect(requests.map((q) => q.op)).toEqual(['save', 'save', 'save', 'save', 'board'])
        expect(storage.edited.value).toBe(2)
        expect(desktop.completed.value).toBeUndefined()
        requests.length = 0
        await save('move project', { ...change, destinationProjectId: base.projects[1].id })
        expect(requests.map((q) => q.op)).toEqual(['board', 'save'])
        expect((requests[1].board as ProjectBoard).projects[1].tasks[0]).toEqual({ ...task, dueDate: change.dueDate })
        expect(base).toEqual(contract.initial)
    },
)

test(
    'assistant rescheduling checks the approved revision after a lost receipt',
    { tag: ['@logic', '@todos.sync'] },
    async () => {
        for (const outcome of [
            'saved',
            'lost',
            'later revision',
            'completed',
            'changed plan',
            'unreadable',
            'noop conflict',
        ]) {
            const board = structuredClone(contract.initial)
            const task = board.projects[0].tasks[0]
            const dueDate = outcome === 'noop conflict' ? task.dueDate : null
            const args = { projectId: board.projects[0].id, taskId: task.id, dueDate }
            const operations: unknown[] = []
            const workspace = createWorkspace(async <T>(req: Record<string, unknown>) => {
                operations.push(req.op)
                if (outcome === 'unreadable' && req.op === 'board' && operations.length > 1) throw new Error('busy')
                if (req.op === 'board') return structuredClone(board) as T
                expect(req.board).toBeUndefined()
                saveLocalProjectBoard(board, board.revision, req.command as ProjectTodoCommand)
                if (outcome === 'saved') return true as T
                if (outcome === 'later revision') board.revision++
                const saved = board.projects[0].tasks[0]
                if (outcome === 'completed') saved.completed = true
                if (outcome === 'changed plan') delete saved.plan
                throw new Error('lost')
            })
            const space: Space = { id: 'local', lease: 'first', owner: null, settings: {} }
            workspace.current.value = space
            const sync = { workspace, desktopBoard: createDesktopBoard(workspace) }
            const plan = await prepareTodoActions(
                sync,
                space,
                { id: 'date', name: 'reschedule_task', args, review: true },
                () => true,
            )
            if (outcome === 'noop conflict') board.revision++
            await plan.save(plan.items[0])
            const expected =
                outcome === 'noop conflict'
                    ? ['board', 'board']
                    : outcome === 'saved'
                      ? ['board', 'save']
                      : ['board', 'save', 'board']
            expect(operations, outcome).toEqual(expected)
            const status =
                outcome === 'unreadable' ? 'uncertain' : ['saved', 'lost'].includes(outcome) ? 'saved' : 'conflict'
            expect(plan.items[0].status, outcome).toBe(status)
        }
    },
)

test(
    'assistant completion uses the approved snapshot and checks lost receipts',
    { tag: ['@logic', '@todos.sync'] },
    async () => {
        const project = contract.initial.projects[0]
        const args = { projectId: project.id, taskId: project.tasks[0].id }
        const call = { id: 'done', name: 'complete_task', args, review: true }
        for (const outcome of ['saved', 'wrong day', 'later revision', 'revoked', 'conflict'] as const) {
            const operations: unknown[] = []
            const board = structuredClone(contract.initial)
            let valid = true
            const workspace = createWorkspace(async <T>(req: Record<string, unknown>) => {
                operations.push(req.op)
                if (req.op === 'board') {
                    if (outcome === 'revoked' && board.revision > contract.initial.revision) valid = false
                    return structuredClone(board) as T
                }
                expect(req.expected).toBe(contract.initial.revision)
                expect(req.board).toBeUndefined()
                if (outcome === 'conflict') throw { code: 'conflict' }
                saveLocalProjectBoard(board, board.revision, req.command as ProjectTodoCommand)
                if (outcome === 'saved') return true as T
                if (outcome === 'wrong day') board.projects[0].tasks[0].completedOn = localDateAfter(-1)
                if (outcome === 'later revision') board.revision++
                throw new Error('lost')
            })
            const space: Space = { id: 'local', lease: 'first', owner: null, settings: {} }
            workspace.current.value = space
            const sync = { workspace, desktopBoard: createDesktopBoard(workspace) }
            const plan = await prepareTodoActions(sync, space, call, () => valid)
            await plan.save(plan.items[0])
            const saved = outcome === 'saved'
            expect(operations, outcome).toEqual(saved ? ['board', 'save'] : ['board', 'save', 'board'])
            expect(plan.items[0].status, outcome).toBe(
                saved ? 'saved' : outcome === 'revoked' ? 'uncertain' : 'conflict',
            )
            expect(workspace.edited.value, outcome).toBe(saved ? 1 : 0)
        }
    },
)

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
        let onAck: (() => void) | undefined
        const request = async (req: Record<string, unknown>) => {
            if (req.op === 'select') return { lease: req.mode, settings: { todos: true } }
            if (req.op === 'queue') return entries[0] ?? null
            if (req.op === 'ack') {
                expect(req.operation).toBe(entries[0]?.operation)
                entries.shift()
                onAck?.()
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
        const progress = storage.progress.value
        onAck = sync.reset
        await sync.run()
        expect(entries).toEqual([])
        expect(storage.progress.value).toBe(progress)
        expect(sync.lastSuccess.value).toBe(0)
        expect(receipts).toEqual(['a-synced', 'b-synced'])
    },
)

test(
    'concurrent wake and page loads share daily work and one current board',
    { tag: ['@logic', '@todos.sync'] },
    async () => {
        const calls: string[] = []
        const batches = [100, 1]
        let fail = true
        const workspace = createWorkspace(async <T>({ op }: Record<string, unknown>) => {
            calls.push(String(op))
            if (op === 'archive' && fail) throw new Error('busy')
            if (op === 'archive') return (batches.shift() ?? 0) as T
            if (op === 'board') return structuredClone(contract.initial) as T
            return 0 as T
        })
        workspace.current.value = { id: 'guest', owner: null, lease: 'one', settings: { automaticBackup: true } }
        const board = createDesktopBoard(workspace)
        await expect(board.api.load()).rejects.toThrow('busy')
        fail = false
        const [home, list] = await Promise.all([
            board.api.load(),
            board.api.load(),
            board.checkDate(workspace.current.value),
        ])
        expect(calls).toEqual(['archive', 'archive', 'archive', 'maintain', 'board'])
        expect(home).toBe(list)
        expect(workspace.changed.value).toBe(2)
        await board.api.load()
        expect(calls.slice(5)).toEqual(['board'])
    },
)

test(
    'a closed calendar cannot replace the next home read after a board change',
    { tag: ['@logic', '@todos.sync', '@home-tasks', '@calendar'] },
    async () => {
        const { createProjectTodosSync } = await import('../../app/src/features/project-todos/project-todos-sync')
        const { useProjectBoard } = await import('../../app/src/features/project-todos/use-project-board')
        const { effectScope, shallowRef } = await import('vue')
        const reads: ((revision: number) => void)[] = []
        let checks = 0
        let changed = false
        const workspace = createWorkspace(async <T>({ op }: Record<string, unknown>) => {
            if (op === 'board')
                return new Promise<T>((resolve) => reads.push((revision) => resolve({ revision, projects: [] } as T)))
            if (op === 'archive') checks++
            if (op === 'receive') return { changed } as T
            if (op === 'queue') return null as T
            return 0 as T
        })
        workspace.current.value = { id: 'one', lease: 'one', owner: 'alice', settings: { todos: true } }
        const scope = effectScope()
        const sync = scope.run(() =>
            createProjectTodosSync(
                shallowRef({ owner: 'alice', session: 1 }),
                {} as never,
                {} as never,
                workspace,
                () => ({
                    async send() {
                        throw new Error('unexpected write')
                    },
                    async pull() {
                        return { status: 'ready', through: 1, entries: [], next: null }
                    },
                }),
            ),
        )!
        try {
            const home = scope.run(() => useProjectBoard(sync, () => 'home'))!
            await expect.poll(() => reads.length).toBe(1)
            reads[0](1)
            await expect.poll(() => home.board.value?.revision).toBe(1)
            await sync.poll()
            const calendar = scope.run(() => effectScope())!
            const view = calendar.run(() => useProjectBoard(sync, () => 'calendar'))!
            await expect.poll(() => reads.length).toBe(2)
            expect(checks).toBe(1)
            calendar.stop()
            changed = true
            await sync.poll()
            await expect.poll(() => reads.length).toBe(3)
            expect(checks).toBe(2)
            reads[1](1)
            await expect.poll(() => view.loading.value).toBe(false)
            reads[2](2)
            await expect.poll(() => home.loading.value).toBe(false)
            expect(home.board.value?.revision).toBe(2)
        } finally {
            scope.stop()
            sync.transfer!.reset()
        }
    },
)

test(
    'a wake that finishes after a service switch cannot report the old error or poll the new service',
    { tag: ['@logic', '@todos.sync'] },
    async () => {
        const { createProjectTodosSync } = await import('../../app/src/features/project-todos/project-todos-sync')
        const { effectScope, shallowRef } = await import('vue')
        const connection = shallowRef({ owner: 'old', session: 1 })
        let reject!: (error: Error) => void
        const blocked = new Promise<never>((_, fail) => {
            reject = fail
        })
        const calls: string[] = []
        const workspace = createWorkspace(async <T>({ op, lease }: Record<string, unknown>) => {
            calls.push(lease + '/' + String(op))
            if (op === 'archive' && lease === 'old') return blocked
            if (op === 'queue') return null as T
            if (op === 'receive') return { changed: false } as T
            return 0 as T
        })
        const space = (id: string) => ({ id, lease: id, owner: id, settings: { todos: true, automaticBackup: true } })
        workspace.current.value = space('old')
        const scope = effectScope()
        const sync = scope.run(() =>
            createProjectTodosSync(connection, {} as never, {} as never, workspace, () => ({
                async send() {
                    throw new Error('unexpected write')
                },
                async pull() {
                    return { status: 'ready', through: 1, entries: [], next: null }
                },
            })),
        )!
        try {
            const old = sync.poll(true)
            await expect.poll(() => calls).toContain('old/archive')
            connection.value = { owner: 'new', session: 2 }
            workspace.current.value = space('new')
            await sync.poll(true)
            reject(new Error('stale'))
            await old
            expect(workspace.problem.value).toBe('')
            expect(calls).toEqual([
                'old/archive',
                'new/archive',
                'new/maintain',
                'new/queue',
                'new/cursor',
                'new/receive',
            ])
        } finally {
            scope.stop()
            sync.transfer!.reset()
        }
    },
)

test(
    'only reconnect bypasses network backoff and retries the original operation',
    { tag: ['@logic', '@todos.sync'] },
    async () => {
        const { AccountHttpError, AccountNetworkError } = await import('../../app/src/contracts/account-service')
        const { createProjectTodosSync } = await import('../../app/src/features/project-todos/project-todos-sync')
        const { effectScope, shallowRef } = await import('vue')
        const owner = JSON.stringify(['https://one.example.test', 'alice'])
        const connection = shallowRef<{ owner: string; session: number }>()
        const entry = { operation: 'offline', revision: 1, body: { command: {}, base: null } }
        const sent: [number, string][] = []
        const acknowledged: string[] = []
        const workspace = createWorkspace(async <T>(req: Record<string, unknown>) => {
            if (req.op === 'select') return { lease: 'a', owner, settings: { todos: true } } as T
            if (req.op === 'queue') return (acknowledged.length ? null : entry) as T
            if (req.op === 'ack') acknowledged.push(String(req.operation))
            if (req.op === 'cursor') return { since: 1 } as T
            if (req.op === 'receive') return { changed: false } as T
            return 0 as T
        })
        const { settings } = await workspace.select('resume')
        const scope = effectScope()
        let failure: Error | undefined = new AccountNetworkError('offline')
        let inFlight: Promise<void> | undefined
        const sync = scope.run(() =>
            createProjectTodosSync(connection, {} as never, {} as never, workspace, (session) => ({
                async send(item) {
                    sent.push([session, item.operation])
                    await inFlight
                    if (failure) throw failure
                    return { operation: item.operation, status: 'saved' }
                },
                async pull() {
                    return { status: 'ready', through: 1, entries: [], next: null }
                },
            })),
        )!
        try {
            await sync.poll(true)
            connection.value = { owner: JSON.stringify(['https://two.example.test', 'alice']), session: 1 }
            await sync.poll(true)
            connection.value = { owner: JSON.stringify(['https://one.example.test', 'bob']), session: 2 }
            await sync.poll(true)
            settings.todos = false
            connection.value = { owner, session: 3 }
            await sync.poll(true)
            settings.paused = true
            settings.todos = true
            await sync.poll(true)
            expect(sent).toEqual([])
            settings.paused = false
            await sync.poll()
            await sync.poll()
            expect(sent).toEqual([[3, 'offline']])
            failure = undefined
            await sync.poll(true)
            expect(sent).toEqual([
                [3, 'offline'],
                [3, 'offline'],
            ])
            expect(acknowledged).toEqual(['offline'])
            // A reconnect can arrive before the old transport rejects. Coalesce both events.
            acknowledged.length = 0
            let reject!: (cause: Error) => void
            inFlight = new Promise<void>((_, fail) => {
                reject = fail
            })
            const pending = sync.poll()
            await expect.poll(() => sent.length).toBe(3)
            await sync.poll(true)
            await sync.poll(true)
            inFlight = undefined
            reject(new AccountNetworkError('offline'))
            await pending
            await expect.poll(() => acknowledged, { timeout: 1500 }).toEqual(['offline'])
            expect(sent).toHaveLength(4)
            for (const status of [429, 503, 403]) {
                acknowledged.length = 0
                failure = new AccountHttpError(status, 'failure')
                const count = sent.length
                await sync.refresh()
                await sync.poll(true)
                expect(sent).toHaveLength(count + 1)
                expect(acknowledged).toEqual([])
            }
        } finally {
            scope.stop()
            sync.transfer!.reset()
        }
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
    await sync.run()
    sync.reset()
    expect(seen).toEqual(['first-syncFailed', 'first-rejected', 'first-syncConflict'])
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
