import { expect, test } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { ProjectBoard } from '../../app/src/contracts/project-todos'
import { configureNotesStorage, saveDraftContent, writeDraft } from '../../app/src/features/notes/notes-storage'
import { createDesktopBoard } from '../../app/src/features/project-todos/desktop-board'
import { editTaskCommand } from '../../app/src/features/project-todos/task-planning'
import { createWorkspace, type WorkspaceRequest } from '../../app/src/shared/workspace'
import { applyNoteEdit, installNoteReads } from './fixtures/desktop-notes'

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

async function measure(handle: (request: Record<string, unknown>) => unknown) {
    const calls: { request: Record<string, unknown>; sent: number; received: number }[] = []
    const workspace = createWorkspace((async (request) => {
        if (request.op === 'select') return { lease: randomUUID(), settings: {} }
        const result = handle(request)
        calls.push({ request, sent: bytes(request), received: bytes(result) })
        return result
    }) as WorkspaceRequest)
    const space = await workspace.select('local')
    return { workspace, space, calls }
}

test('one task change sends one command regardless of board size', { tag: ['@logic', '@todos.sync'] }, async () => {
    const { initial } = JSON.parse(
        readFileSync(new URL('../../server/tests/fixtures/project-todo-commands.json', import.meta.url), 'utf8'),
    ) as { initial: ProjectBoard }
    let baseline: number[] | undefined
    for (const count of [10, 100, 1000]) {
        const { workspace, space, calls } = await measure(() => true)
        const desktop = createDesktopBoard(workspace)
        let board = structuredClone(initial)
        const project = board.projects[0]
        project.tasks = Array.from({ length: count }, (_, i) => ({
            ...project.tasks[0],
            id: '10000000-0000-4000-8000-' + String(i).padStart(12, '0'),
        }))
        const task = project.tasks[0]
        const toggle = { type: 'task.complete', projectId: project.id, id: task.id } as const
        const renamed = { ...task, title: '修改' }
        const completedOn = '2026-12-19'
        for (const [command, expected] of [
            [
                { ...toggle, completed: true, completedOn },
                { ...task, completed: true, completedOn },
            ],
            [{ ...toggle, completed: false }, task],
            [editTaskCommand(project.id, renamed, task.dueDate), renamed],
        ] as const) {
            const operation = randomUUID()
            const index = calls.length
            const result = await desktop.saveInSpace(space, board.revision, command, operation, () => true, {
                base: board,
            })
            expect(calls).toHaveLength(index + 1)
            expect(calls[index].request).toEqual({
                op: 'save',
                lease: space.lease,
                expected: board.revision,
                command,
                operation,
            })
            expect(result.status).toBe('saved')
            expect(result.board.revision).toBe(board.revision + 1)
            expect(result.board.projects[0].tasks[0]).toEqual(expected)
            expect(result.board.projects[0].tasks.slice(1)).toEqual(project.tasks.slice(1))
            board = result.board
        }
        const sizes = calls.map((call) => call.sent)
        baseline ??= sizes
        expect(sizes).toEqual(baseline)
    }
})

test(
    'autosave transfers one note and the catalog, never the other bodies',
    { tag: ['@logic', '@notes.sync'] },
    async () => {
        const read = installNoteReads()
        const content = '文'.repeat(2728)
        const markdown = 'updated!' + content
        const hash = digest(markdown)
        let baseline: number[] | undefined
        for (const count of [10, 100, 240]) {
            const bodies: Record<string, string> = {}
            const entries = Array.from({ length: count }, (_, i) => {
                const body = String(i).padStart(8, '0') + content
                const hash = digest(body)
                bodies[hash] = body
                return {
                    id: '20000000-0000-4000-8000-' + String(i).padStart(12, '0'),
                    title: '正文',
                    kind: 'document',
                    hash,
                    parentId: null,
                    deletedAt: null,
                    updatedAt: 1,
                }
            })
            const library = { entries, generation: 1 }
            const stored = { version: 1, data: { library, bodies, drafts: [] } as unknown }
            const first = entries[0]
            const draft = {
                id: randomUUID(),
                documentId: first.id,
                title: first.title,
                baseHash: first.hash,
                updatedAt: 2,
                markdown,
            }
            const { workspace, calls } = await measure((req) => {
                expect(req.kind).toBe('notes')
                if (req.op === 'readObject') return read(req as Parameters<typeof read>[0], stored)
                const edit = req.edit as Parameters<typeof applyNoteEdit>[1]
                if (req.op !== 'writeObject' || !edit || req.version !== stored.version)
                    throw new Error('unexpected write')
                stored.data = applyNoteEdit(stored.data, edit)
                return ++stored.version
            })
            configureNotesStorage(workspace)
            try {
                await writeDraft(draft)
                await writeDraft({ ...draft })
                const saved = await saveDraftContent(draft, hash)
                expect(calls.map(({ request }) => request.part ?? (request.edit as { type: string }).type)).toEqual([
                    'draftState',
                    'draft',
                    'draftState',
                    'library',
                    'commit',
                ])
                const sizes = calls.map((call) => call.sent)
                baseline ??= sizes
                expect(sizes).toEqual(baseline)
                expect(sizes.reduce((a, b) => a + b)).toBeLessThan(2 * bytes(draft) + 2048)
                expect(calls.reduce((n, call) => n + call.received, 0)).toBeLessThan(
                    bytes(library) + bytes(draft) + 1024,
                )
                expect(saved.entries[0]).toEqual({ ...first, hash, updatedAt: expect.any(Number) })
                expect(saved.entries.slice(1)).toEqual(entries.slice(1))
                const next = { ...bodies, [hash]: markdown }
                delete next[first.hash]
                expect(stored).toEqual({ version: 3, data: { library: saved, bodies: next, drafts: [] } })
            } finally {
                configureNotesStorage()
            }
        }
    },
)
