import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

import type { ProjectBoard, ProjectTodoCommand } from '../src/contracts/project-todos'
import { saveLocalProjectBoard, validateWebBoard } from '../src/features/project-todos/local-project-todos'

const contract = JSON.parse(
    readFileSync(new URL('../server/tests/fixtures/project-todo-commands.json', import.meta.url), 'utf8'),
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
        const { createWorkspace } = await import('../src/shared/workspace')
        const { createTransfer } = await import('../src/features/project-todos/transfer')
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
    },
)
