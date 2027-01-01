import { reactive, ref, shallowRef } from 'vue'
import { t } from '../localization'

export type WorkspaceRequest = <T>(request: Record<string, unknown>) => Promise<T>
export interface Space {
    id: string
    lease: string
    owner: string | null
    partial?: boolean
    settings: Record<string, boolean>
}

export function createWorkspace(request: WorkspaceRequest) {
    const current = shallowRef<Space>()
    const problem = ref('')
    const changed = ref(0)
    const edited = ref(0)
    const progress = ref(0)
    const historyIncomplete = ref(false)
    const beforeSwitch = new Set<() => Promise<void>>()
    let switching = 0
    let pending: Promise<Space> | undefined
    function select(mode: 'account' | 'local' | 'resume' | 'copy', options: Record<string, unknown> = {}) {
        const generation = ++switching
        const lease = current.value?.lease
        const previous = current.value
        const saving = previous && beforeSwitch.size ? Promise.all([...beforeSwitch].map((save) => save())) : undefined
        if (!saving) current.value = undefined
        problem.value = ''
        const prior = pending
        pending = (async () => {
            if (saving) {
                try {
                    await saving
                } catch (cause) {
                    if (mode === 'copy' || (mode === 'account' && !options.existingOnly)) throw cause
                    problem.value = t('notes.notSaved')
                }
                if (generation === switching) current.value = undefined
            }
            await prior?.catch(() => {})
            if (generation !== switching) throw new Error(t('todos.sessionChanged'))
            const space = await request<Space>({ op: 'select', mode, lease, ...options })
            if (generation !== switching) throw new Error(t('todos.sessionChanged'))
            if (!space?.lease) throw new Error(t('todos.localOpenFailed'))
            // Apply defaults before saved preferences. The native select path persists
            // missing defaults so sync and backup workers use the same settings.
            const { shortcuts, ...saved } = space.settings
            space.settings = reactive({
                automaticBackup: true,
                ...(space.owner
                    ? {
                          todos: true,
                          habits: true,
                          reminders: true,
                          notes: true,
                          bookmarks: true,
                          fantasy: true,
                      }
                    : {}),
                ...saved,
                ...(space.owner && shortcuts === false ? { bookmarks: false } : {}),
            })
            historyIncomplete.value = !!space.partial
            current.value = space
            return space
        })()
        void pending.catch((error) => {
            if (generation === switching)
                problem.value = error instanceof Error ? error.message : t('todos.localOpenFailed')
        })
        return pending
    }
    async function ready() {
        const space = current.value ?? (await pending)
        if (!space || current.value !== space) throw new Error(t('todos.sessionChanged'))
        return space
    }
    async function run<T>(op: string, fields: Record<string, unknown> = {}, selected?: Space) {
        const space = selected ?? (await ready())
        if (current.value !== space) throw new Error(t('todos.sessionChanged'))
        const result = await request<T>({ ...fields, op, lease: space.lease })
        if (current.value !== space) throw new Error(t('todos.sessionChanged'))
        return result
    }
    return { current, problem, changed, edited, progress, historyIncomplete, ready, select, run, beforeSwitch }
}
export type Workspace = ReturnType<typeof createWorkspace>

type ModuleKind = 'habits' | 'bookmarks' | 'notes' | 'alarms' | 'reminders' | 'shortcuts'
type Stored<T> = { version: number; data: T }
type ObjectRead = { part: string; hashes?: string[]; documentId?: string; draftId?: string; knownVersion?: number }

export function moduleStorage<T>(workspace: Workspace, kind: ModuleKind, initial: () => T) {
    let pending = Promise.resolve()
    async function transaction<R, Snapshot, Write>(
        use: (data: Snapshot, save: (next: Write) => void, space: Space) => R,
        selected: Promise<Space>,
        project: (data: T) => Snapshot,
        read?: ObjectRead,
    ) {
        const space = await selected
        const query = { ...read, kind }
        for (let attempt = 0; attempt < 4; attempt++) {
            let stored = await workspace.run<Stored<Snapshot> | null>('readObject', query, space)
            if (!stored) {
                const data = initial()
                try {
                    const version = await workspace.run<number>('writeObject', { kind, version: 0, data }, space)
                    stored = { version, data: project(data) }
                } catch (error) {
                    if ((error as { code?: string }).code !== 'conflict') throw error
                    continue
                }
            }
            let replacement: Write | undefined
            const value = use(
                stored.data,
                (next) => {
                    replacement = next
                },
                space,
            )
            if (replacement === undefined) return value
            try {
                const change = read ? { edit: replacement } : { data: replacement }
                await workspace.run('writeObject', { kind, version: stored.version, ...change }, space)
                return value
            } catch (error) {
                if ((error as { code?: string }).code !== 'conflict') throw error
            }
        }
        throw new Error(t('syncSettings.listChanged'))
    }
    function enqueue<R>(run: (selected: Promise<Space>) => Promise<R>) {
        const selected = workspace.ready()
        void selected.catch(() => {})
        const result = pending.then(() => run(selected))
        pending = result.then(
            () => {},
            () => {},
        )
        return result
    }
    function access<R>(use: (data: T, save: (next: T) => void, space: Space) => R) {
        return enqueue((selected) => transaction(use, selected, (data) => data))
    }
    // A projection can only produce a native edit command, never replace the full object.
    access.readPart = <Snapshot>(query: ObjectRead, fromEmpty: (data: T) => Snapshot) =>
        enqueue((selected) => transaction((data) => data, selected, fromEmpty, query))
    access.editPart = <Snapshot, R>(
        query: ObjectRead,
        fromEmpty: (data: T) => Snapshot,
        prepare: (
            data: Snapshot,
            edit: (command: { type: string } & Record<string, unknown>) => void,
            space: Space,
        ) => R,
    ) => enqueue((selected) => transaction(prepare, selected, fromEmpty, query))
    return access
}

export function moduleSession<T extends { owner: string }>(
    workspace: Workspace | undefined,
    session: T | undefined,
    module: ModuleKind,
) {
    if (!workspace) return session
    const space = workspace.current.value
    if (session && space?.owner === session.owner && space.settings[module] && !space.settings.paused) return session
}
