import { reactive, watch, onScopeDispose } from 'vue'
import type { WorkbenchTools, WorkItem, Review, ToolCall } from '../features/agent/workbench'
import { prepareHabit, prepareHabitCheckIn, type HabitTools } from '../features/project-todos/habits/habit-tools'
import { habitStats } from '../features/project-todos/habits/habit-queries'
import { createTodoQueries } from '../features/project-todos/todo-queries'
import { prepareTodoActions } from '../features/project-todos/todo-actions'
import type { ProjectTodosSync } from '../features/project-todos/project-todos-sync'
import { localDate } from '../features/project-todos/task-planning'
import type { NotesWorkspace } from '../features/notes/notes-workspace'
import { createNoteTools } from '../features/notes/note-tools'
import { workbenchPage } from '../shared/workbench-page'
import type { Reminders } from '../features/reminders/reminders'
import { clock } from '../features/reminders/schedule'
import { calendarRows, prepareAlarm, prepareTaskReminder, reminderCatalog } from '../features/reminders/reminder-tools'
import type { useBookmarks } from '../features/workbench/use-bookmarks'
import { bookmarkCatalog, prepareBookmark } from '../features/workbench/bookmark-tools'

type PreparedToolPlan = {
    items: WorkItem[]
    projects: { value: string; label: string }[]
    save: (item: WorkItem) => Promise<void>
}

function receipt({ id, title, date, projectId, kind, status, detail, remindersEnabled, habit }: WorkItem) {
    if (status === 'cancelled') return { local: status }
    if (kind === 'habit') {
        if (status === 'exists') return { title, local: status }
        const partial = status !== 'saved' && habit?.note === 'saved'
        return { title, local: partial ? 'partial' : status, ...habit, remindersEnabled }
    }
    if (kind === 'habitCheckIn') return { title, date, local: status }
    if (kind === 'bookmark') return { title, local: status }
    if (kind === 'alarm' || kind === 'taskReminder')
        return { title, date: date || undefined, schedule: detail, remindersEnabled, local: status }
    const sync = ['pending', 'synced', 'syncFailed', 'syncConflict', 'rejected'].includes(status) ? status : undefined
    const local = sync ? 'saved' : status
    const completed = local === 'saved' && kind !== 'note' && kind !== 'append' ? kind === 'complete' : undefined
    return { id, title, date: date || null, projectId, local, completed, sync }
}

function signature(row: WorkItem) {
    if (row.kind === 'habit') return JSON.stringify([row.kind, row.title])
    if (row.kind === 'habitCheckIn') return JSON.stringify([row.kind, row.id, row.date])
    if (row.kind === 'bookmark') return JSON.stringify([row.kind, row.detail])
    if (row.kind === 'alarm') return JSON.stringify([row.kind, row.title, row.detail])
    if (row.kind === 'taskReminder') return JSON.stringify([row.kind, row.id, row.date, row.detail])
    return JSON.stringify([
        row.kind,
        row.projectId,
        row.kind === 'create' || row.kind === 'note' ? row.title.trim() : row.id,
        row.date,
        row.markdown,
    ])
}
export function workbenchTools({
    sync,
    notes,
    reminders,
    bookmarks,
    openNote,
    openTask,
    openBookmarks,
    habits,
    openPlan,
}: {
    habits: HabitTools
    openPlan: (id: string) => void
    sync: ProjectTodosSync
    notes: NotesWorkspace
    reminders: Reminders
    bookmarks: ReturnType<typeof useBookmarks>
    openNote: (id: string) => void
    openTask: (target: { taskId: string; projectId: string }) => void
    openBookmarks: () => void
}): WorkbenchTools {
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
            const today = localDate()
            const queries = createTodoQueries(workspace, valid)
            const documents = createNoteTools(notes, valid)
            const allowedNotes = new Map<string, string | null>()
            const tasksPage = workbenchPage()
            const agendaPage = workbenchPage()
            const remindersPage = workbenchPage()
            const bookmarksPage = workbenchPage()
            const previous = new Map<string, unknown>()
            const handled = new Set<string>()
            function duplicate(rows: WorkItem[]) {
                const ids = rows.map(signature)
                return new Set(ids).size !== ids.length || ids.some((id) => handled.has(id))
            }
            function open(item: WorkItem) {
                if (space !== workspace?.current.value) return
                if (item.kind === 'note' || item.kind === 'append') openNote(item.id)
                else if (item.kind === 'habit' || item.kind === 'habitCheckIn') openPlan(item.id)
                else if (item.kind === 'bookmark') openBookmarks()
                else if (item.kind === 'alarm') reminders.commands.manage(item.id)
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
            async function prepare(
                call: ToolCall,
                canCommit: () => boolean,
            ): Promise<PreparedToolPlan | { error: string }> {
                const { name, args } = call
                switch (name) {
                    case 'create_habit':
                        return prepareHabit(habits, args, canCommit)
                    case 'check_in_habit':
                        return prepareHabitCheckIn(habits, args, canCommit, today)
                    case 'create_note':
                        return note(call, canCommit)
                    case 'append_note':
                        return documents.append(args.reference, args.markdown, canCommit)
                    case 'create_bookmark':
                        return prepareBookmark(bookmarks, args, canCommit)
                    case 'create_alarm':
                        return prepareAlarm(reminders, args, canCommit)
                    case 'set_task_reminder':
                        return prepareTaskReminder(reminders, args, canCommit, async () => {
                            const result = await queries.tasks({
                                projectId: args.projectId,
                                query: null,
                                from: null,
                                to: null,
                                status: 'open',
                            })
                            return result.data?.find(
                                (task) => task.id === args.taskId && task.projectId === args.projectId,
                            )
                        })
                    default:
                        return prepareTodoActions(sync, space!, call, canCommit)
                }
            }
            return {
                grant: { lease: space.lease, mode, today, time: clock(Date.now()) },
                async call(call, review, claim) {
                    if (!valid()) return { error: 'revoked' }
                    const { name, args } = call
                    if (name === 'list_bookmarks') {
                        await claim(false)
                        return bookmarksPage(args.offset, bookmarkCatalog(bookmarks, args.query))
                    }
                    if (name === 'list_reminders') {
                        await claim(false)
                        return remindersPage(args.offset, reminderCatalog(reminders, args.kind), {
                            remindersEnabled: reminders.prefs.value.enabled,
                        })
                    }
                    if (name === 'list_tasks' || name === 'calendar') {
                        await claim(false)
                        const result = await queries.tasks(
                            name === 'calendar'
                                ? { from: args.from, to: args.to, query: null, projectId: null, status: 'all' }
                                : args,
                        )
                        if (!result.data) return result
                        if (name === 'list_tasks') return tasksPage(args.offset, result.data)
                        if (typeof args.from !== 'string' || typeof args.to !== 'string')
                            return { error: 'invalidRange' }
                        return agendaPage(args.offset, calendarRows(reminders, result.data, args.from, args.to), {
                            remindersEnabled: reminders.prefs.value.enabled,
                        })
                    }
                    if (name === 'habit_stats') {
                        await claim(false)
                        return habitStats(workspace, valid, args)
                    }
                    if (name === 'list_notes') {
                        await claim(false)
                        return documents.list(args.offset)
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
                    const plan = await prepare(call, canCommit)
                    if ('error' in plan) return plan
                    if (!valid()) return { error: 'revoked' }
                    const original = plan.items.map(signature)
                    if (original.some((id) => handled.has(id))) return { error: 'alreadyHandled' }
                    const prompt =
                        call.review ||
                        mode === 'ask' ||
                        name === 'append_note' ||
                        name === 'create_habit' ||
                        name === 'check_in_habit' ||
                        plan.items.length > 1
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
                    const save = plan.save
                    async function commit(row: WorkItem) {
                        if (!row.included || !canCommit()) {
                            row.status = 'cancelled'
                            return
                        }
                        row.status = 'saving'
                        try {
                            await save(row)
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
