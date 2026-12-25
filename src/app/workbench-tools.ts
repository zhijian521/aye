import { reactive, watch, onScopeDispose } from 'vue'
import type { WorkbenchTools, WorkItem, Review, ToolCall } from '../features/agent/workbench'
import { habitStats } from '../features/project-todos/habits/habit-queries'
import { createTodoQueries } from '../features/project-todos/todo-queries'
import { prepareTodoActions } from '../features/project-todos/todo-actions'
import type { ProjectTodosSync } from '../features/project-todos/project-todos-sync'
import { localDate } from '../features/project-todos/task-planning'
import type { NotesWorkspace } from '../features/notes/notes-workspace'
import { createNoteTools } from '../features/notes/note-tools'

function receipt({ id, title, date, projectId, kind, status }: WorkItem) {
    if (status === 'cancelled') return { local: status }
    const sync = ['pending', 'synced', 'syncFailed', 'syncConflict', 'rejected'].includes(status) ? status : undefined
    const local = sync ? 'saved' : status
    const completed = local === 'saved' && kind !== 'note' && kind !== 'append' ? kind === 'complete' : undefined
    return { id, title, date: date || null, projectId, local, completed, sync }
}

function signature(row: WorkItem) {
    return JSON.stringify([
        row.kind,
        row.projectId,
        row.kind === 'create' || row.kind === 'note' ? row.title.trim() : row.id,
        row.date,
        row.markdown,
    ])
}
export function workbenchTools(
    sync: ProjectTodosSync,
    notes: NotesWorkspace,
    openNote: (id: string) => void,
    openTask: (target: { taskId: string; projectId: string }) => void,
): WorkbenchTools {
    const { workspace, transfer } = sync
    const waiting = new Map<string, WorkItem>()
    function track(row: WorkItem) {
        if (row.status !== 'pending') return
        if (waiting.size >= 200) waiting.delete(waiting.keys().next().value!)
        waiting.set(row.operation, row)
    }
    const acknowledge = (id: string, status: 'synced' | 'syncFailed' | 'rejected' | 'syncConflict') => {
        const item = waiting.get(id)
        if (item) item.status = status
        if (status === 'synced' || status === 'syncConflict') waiting.delete(id)
    }
    transfer?.receipts.add(acknowledge)
    onScopeDispose(() => transfer?.receipts.delete(acknowledge))
    if (workspace) watch(workspace.current, () => waiting.clear(), { flush: 'sync' })
    return {
        available: () => !!workspace?.current.value,
        start(mode, active) {
            const space = workspace?.current.value
            if (!space || !workspace) return
            const valid = () => active() && space === workspace.current.value
            const queries = createTodoQueries(workspace, valid)
            const documents = createNoteTools(notes, valid)
            const allowedNotes = new Map<string, string | null>()
            const previous = new Map<string, unknown>()
            const handled = new Set<string>()
            function duplicate(rows: WorkItem[]) {
                const ids = rows.map(signature)
                return new Set(ids).size !== ids.length || ids.some((id) => handled.has(id))
            }
            function open(item: WorkItem) {
                if (space !== workspace?.current.value) return
                if (item.kind === 'note' || item.kind === 'append') openNote(item.id)
                else openTask({ projectId: item.projectId, taskId: item.id })
            }
            function note(call: ToolCall, canCommit: () => boolean) {
                const { title, markdown } = call.args
                if (
                    typeof title !== 'string' ||
                    !title.trim() ||
                    title.length > 80 ||
                    typeof markdown !== 'string' ||
                    !markdown.trim() ||
                    markdown.length > 32000
                )
                    throw new Error()
                const id = crypto.randomUUID()
                const item: WorkItem = {
                    kind: 'note',
                    title: title.trim(),
                    id,
                    operation: id,
                    markdown,
                    date: '',
                    projectId: '',
                    included: true,
                    status: 'preview',
                }
                return {
                    items: [item],
                    projects: [],
                    async save(row: WorkItem) {
                        try {
                            await notes.queueEditorWrite(() =>
                                notes.create('document', row.title, null, row.markdown, false, {
                                    id,
                                    valid: canCommit,
                                }),
                            )
                            row.status = 'saved'
                        } catch {
                            if (!valid()) {
                                row.status = 'uncertain'
                                return
                            }
                            await notes.refresh()
                            row.status = notes.byId.value.has(id) ? 'saved' : notes.error.value ? 'uncertain' : 'failed'
                        }
                    },
                }
            }
            return {
                grant: { lease: space.lease, mode, today: localDate() },
                async call(call, review, claim) {
                    if (!valid()) return { error: 'revoked' }
                    const { name, args } = call
                    if (name === 'habit_stats') {
                        await claim(false)
                        return habitStats(workspace, valid, args)
                    }
                    if (name === 'search_notes') {
                        await claim(false)
                        return documents.search(args.query)
                    }
                    if (name === 'read_note') {
                        const entry = documents.resolve(args.reference)
                        const offset = args.offset
                        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 98304)
                            return { error: 'invalidOffset' }
                        const prompt = call.review || mode !== 'auto'
                        if (allowedNotes.get(entry.id) === null) return { error: 'cancelled' }
                        if (prompt && allowedNotes.get(entry.id) !== entry.hash) {
                            const expires = Date.now() + 60000
                            const item = reactive<WorkItem>({
                                kind: 'readNote',
                                title: entry.title,
                                id: entry.id,
                                operation: call.id,
                                included: true,
                                date: '',
                                projectId: '',
                                status: 'preview',
                            })
                            const approved = await review(
                                reactive<Review>({ items: [item], projects: [], duplicate: () => false, open }),
                            )
                            if (!approved || !valid() || Date.now() >= expires) {
                                item.status = 'cancelled'
                                allowedNotes.set(entry.id, null)
                                return { error: 'cancelled' }
                            }
                            allowedNotes.set(entry.id, entry.hash)
                            item.status = 'authorized'
                        }
                        await claim(prompt)
                        return documents.read(entry, offset)
                    }
                    if (['projects', 'today', 'range'].includes(name)) {
                        await claim(false)
                        if (name === 'projects') return queries.projects()
                        if (name === 'today') return queries.today()
                        if (typeof args.from !== 'string' || typeof args.to !== 'string')
                            return { error: 'invalidRange' }
                        return queries.range(args.from, args.to)
                    }
                    if (mode === 'read') return { error: 'readOnly' }
                    const key = JSON.stringify([name, args])
                    if (previous.has(key)) return { error: 'alreadyHandled', previous: previous.get(key) }
                    // Leave time for a claimed write to return before the native 70-second timeout.
                    const expires = Date.now() + 60000
                    const canCommit = () => valid() && Date.now() < expires + 5000
                    const plan =
                        name === 'create_note'
                            ? note(call, canCommit)
                            : name === 'append_note'
                              ? documents.append(args.reference, args.markdown, canCommit)
                              : await prepareTodoActions(sync, space, call, canCommit)
                    if (!valid()) return { error: 'revoked' }
                    const original = plan.items.map(signature)
                    if (original.some((id) => handled.has(id))) return { error: 'alreadyHandled' }
                    const prompt = call.review || mode === 'ask' || name === 'append_note' || plan.items.length > 1
                    const card = reactive<Review>({ items: plan.items, projects: plan.projects, open, duplicate })
                    const decision = review(card)
                    if (!prompt) card.decide?.(true)
                    const approved = await decision
                    const repeated = duplicate(card.items.filter((item) => item.included))
                    for (const id of original) handled.add(id)
                    if (!approved || !valid() || Date.now() >= expires || repeated) {
                        for (const row of card.items) row.status = 'cancelled'
                        const result = { error: 'cancelled' }
                        previous.set(key, result)
                        return result
                    }
                    for (const item of card.items) if (item.included) handled.add(signature(item))
                    await claim(prompt)
                    async function commit(row: WorkItem) {
                        if (!row.included || !canCommit()) {
                            row.status = 'cancelled'
                            return
                        }
                        row.status = 'saving'
                        try {
                            await plan.save(row)
                            track(row)
                        } catch {
                            row.status = 'uncertain'
                        }
                    }
                    for (const row of card.items) await commit(row)
                    const failed = card.items.filter((row) => row.status === 'failed')
                    if (failed.length && valid() && Date.now() < expires) {
                        const retry = await new Promise<boolean>((resolve) => {
                            const timer = setTimeout(() => card.retry?.(false), expires - Date.now())
                            card.retry = (yes) => {
                                clearTimeout(timer)
                                card.retry = undefined
                                resolve(yes)
                            }
                        })
                        if (retry && valid() && Date.now() < expires) for (const row of failed) await commit(row)
                    }
                    const result = {
                        items: card.items.map(receipt),
                    }
                    previous.set(key, result)
                    return result
                },
            }
        },
    }
}
