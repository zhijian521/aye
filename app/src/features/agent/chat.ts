import type { WorkbenchTools } from '../../contracts/workbench-tools'
import { createWorkbench } from './workbench'
import { computed, reactive, ref } from 'vue'

import {
    chatError,
    type AgentChat,
    type ChatAttachment,
    type ChatChange,
    type ChatError,
    type ChatProfile,
    type ChatSummary,
    type ChatTurn,
} from '../../contracts/agent-chat'
import type { ProviderCatalog, SavedProvider, Service } from '../../contracts/agent-provider'
import { modelChoice } from './provider-settings'

export type { ChatAttachment }

type Selection = ChatProfile & { providerId: string }
type Running = {
    requestId: string
    choice: Selection
    turns: ChatTurn[]
    stopping: boolean
    stopFailed: boolean
    revoked: boolean
}
function fromService(service: SavedProvider): Selection {
    const { id, baseUrl, credentialId, model, effort } = service
    return { providerId: id, baseUrl, credentialId, model, effort }
}

export function createAgentChat(bridge: AgentChat, assistant = false, getTools?: () => WorkbenchTools | undefined) {
    const workbench =
        assistant && bridge.replyTool && getTools ? createWorkbench(getTools, bridge.replyTool) : undefined
    const running = reactive(new Map<string, Running>())
    const pending = reactive(new Map<string, { entry: ChatSummary; turns: ChatTurn[] }>())
    const state = reactive({
        draft: '',
        files: [] as ChatAttachment[],
        readingFiles: false,
        vision: '',
        managing: false,
        visible: false,
        libraryOpen: false,
        unread: new Set<string>(),
        replies: 0,
        running,
        services: [] as Service[],
        enabledProvider: '',
        choice: undefined as Selection | undefined,
        turns: [] as ChatTurn[],
        stored: [] as ChatSummary[],
        get chats(): ChatSummary[] {
            return [...Array.from(pending.values(), (item) => item.entry), ...this.stored]
        },
        current: '',
        loading: false,
        loadError: undefined as ChatError | undefined,
        refreshFailed: false,
        get active(): string {
            return running.get(this.current)?.requestId ?? ''
        },
        get stopping(): boolean {
            return !!running.get(this.current)?.stopping
        },
        get stopFailed(): boolean {
            return !!running.get(this.current)?.stopFailed
        },
        scrollTop: 0,
        follow: true,
    })
    const drafts = reactive(new Map<string, { text: string; choice?: Selection; files: ChatAttachment[] }>())
    // Timings are local to this window. Older engine receipts may only have token counts.
    const timings = new Map<string, Map<string, number>>()
    const positions = new Map<string, { scrollTop: number; follow: boolean }>()
    const receiving = computed(() => !!state.active)
    const current = computed(() => state.chats.find((item) => item.id === state.current))
    const service = computed(() =>
        state.services.find(
            (item) =>
                item.id === state.enabledProvider &&
                item.enabled &&
                item.id === state.choice?.providerId &&
                item.baseUrl === state.choice.baseUrl,
        ),
    )
    const key = computed(() =>
        service.value?.keys.find((item) => item.enabled && item.id === state.choice?.credentialId),
    )
    const imageTarget = computed(() =>
        JSON.stringify([
            service.value?.id,
            service.value?.version,
            service.value?.baseUrl,
            key.value?.id,
            state.choice?.model.trim(),
        ]),
    )
    const needsImages = computed(() => state.files.some((file) => file.kind === 'image'))
    const canSubmit = computed(
        () =>
            !state.managing &&
            !state.readingFiles &&
            !current.value?.archived &&
            (!needsImages.value || imageTarget.value === state.vision) &&
            !!key.value &&
            !!state.choice?.model.trim() &&
            state.choice.model.length <= 160,
    )
    const differentSite = computed(
        () =>
            !!current.value &&
            !!service.value &&
            (current.value.providerId !== service.value.id || current.value.profile?.baseUrl !== service.value.baseUrl),
    )
    let defaultService: SavedProvider | null = null
    const editorId = ref('')
    const focusRequest = ref(0)
    const switchingLocked = computed(() => state.managing)
    let generation = 0
    let initialized = false
    let focusOnBind = false
    const sessions = new Map<string, string>()
    let refreshId = 0

    function draftKey(id: string, choice?: Selection) {
        return id + '|' + (choice ? JSON.stringify([choice.providerId, choice.baseUrl]) : '')
    }

    function activeChoice(saved?: Selection): Selection | undefined {
        if (!defaultService) return
        const active = fromService(defaultService)
        const site = state.services.find((item) => item.id === active.providerId)
        if (
            saved &&
            saved.providerId === active.providerId &&
            saved.baseUrl === active.baseUrl &&
            (saved.model === active.model || site?.models?.includes(saved.model))
        ) {
            active.model = saved.model
            active.effort = saved.effort
        }
        return active
    }

    function clearView(id: string) {
        state.current = id
        state.turns = []
        const entry = state.chats.find((chat) => chat.id === id)
        const from = entry?.profile ? { ...entry.profile, providerId: entry.providerId } : undefined
        const initial = activeChoice(from)
        const draft = drafts.get(draftKey(id, initial ?? from))
        state.draft = draft?.text ?? ''
        state.files = draft?.files ?? []
        state.choice =
            activeChoice(draft?.choice ?? initial) ?? (draft?.choice && !defaultService ? draft.choice : undefined)
        state.loadError = undefined
        const position = positions.get(id)
        state.scrollTop = position?.scrollTop ?? 0
        state.follow = position?.follow ?? true
        state.loading = false
    }

    function close(chatId: string) {
        const requestId = sessions.get(chatId)
        if (requestId && sessions.delete(chatId)) void bridge.close(chatId, requestId).catch(() => {})
    }

    function reset() {
        workbench?.reset()
        focusOnBind = false
        ++generation
        for (const chatId of sessions.keys()) close(chatId)
        running.clear()
        pending.clear()
        initialized = false
        defaultService = null
        state.services = []
        state.enabledProvider = ''
        editorId.value = ''
        state.libraryOpen = false
        ++refreshId
        drafts.clear()
        positions.clear()
        timings.clear()
        state.vision = ''
        state.readingFiles = false
        state.managing = false
        state.unread.clear()
        state.stored = []
        state.refreshFailed = false
        clearView('')
    }

    function switchView(id: string) {
        const current = ++generation
        const previous = draftKey(state.current, state.choice)
        if (state.current && !state.loading)
            positions.set(state.current, { scrollTop: state.scrollTop, follow: state.follow })
        if (state.draft || state.files.length || (state.current && state.choice)) {
            drafts.set(previous, { text: state.draft, files: state.files, choice: state.choice && { ...state.choice } })
        } else drafts.delete(previous)
        if (state.current !== id && !receiving.value) close(state.current)
        clearView(id)
        initialized = true
        return current
    }

    async function select(id: string) {
        if (!editorId.value || switchingLocked.value) return
        const current = switchView(id)
        if (!id) return
        const live = running.get(id)
        const local = live?.turns ?? pending.get(id)?.turns
        if (local) {
            state.turns = local
            state.unread.delete(id)
            return
        }
        state.loading = true
        try {
            const turns = await bridge.read(editorId.value, defaultService?.revision ?? 0, id)
            if (current === generation) {
                const measured = timings.get(id)
                if (measured) {
                    for (const turn of turns) turn.elapsedMs ??= measured.get(turn.id)
                    const last = turns.at(-1)
                    const head = state.stored.find((entry) => entry.id === id)?.head
                    if (last && head) last.elapsedMs ??= measured.get(head)
                }
                state.turns = turns
                state.unread.delete(id)
            }
        } catch (reason) {
            if (current === generation) state.loadError = chatError(reason)
        } finally {
            if (current === generation) state.loading = false
        }
    }

    function startNew() {
        if (!editorId.value || switchingLocked.value) return
        void select('')
        ++focusRequest.value
    }

    // Home opens before the provider editor binds. Keep history refresh from selecting the last chat.
    function openDraft(text: string, resume: boolean, attachment?: ChatAttachment) {
        if (switchingLocked.value || state.readingFiles) return false
        if (resume && (!current.value || current.value.archived || state.active || state.loading || state.loadError))
            return false
        const target = defaultService ? fromService(defaultService) : undefined
        const saved =
            !resume && state.current ? drafts.get(draftKey('', target)) : { text: state.draft, files: state.files }
        if (text && saved?.files.length) return false
        if (attachment && (saved?.files.length ?? 0) >= 4) return false
        const draft = [saved?.text, text].filter(Boolean).join('\n')
        if (draft.length > 16000) return false
        if (!resume && state.current) switchView('')
        // A detached initial load may still be marked as loading.
        if (!resume) {
            initialized = true
            state.loading = false
            state.loadError = undefined
        }
        state.draft = draft
        if (attachment) state.files.push(attachment)
        focusOnBind = !editorId.value
        if (editorId.value) ++focusRequest.value
        return true
    }

    async function load(refreshOnly = false) {
        if (!editorId.value || (state.active && !refreshOnly)) return
        const current = refreshOnly ? generation : ++generation
        const refresh = ++refreshId
        state.refreshFailed = false
        if (!refreshOnly) {
            state.loading = true
            state.loadError = undefined
        }
        try {
            const entries = (await bridge.list(editorId.value, defaultService?.revision ?? 0)).filter(
                (entry) => !!entry.assistant === assistant,
            )
            if (refresh !== refreshId || (!refreshOnly && current !== generation)) return
            for (const entry of entries) pending.delete(entry.id)
            state.stored = entries
            if (refreshOnly) return
            const latest = entries.find(
                (chat) =>
                    !chat.archived &&
                    chat.profile &&
                    state.services.some(
                        (item) => item.enabled && item.id === chat.providerId && item.baseUrl === chat.profile?.baseUrl,
                    ),
            )
            await select(state.current || latest?.id || '')
        } catch (reason) {
            if (refresh !== refreshId || current !== generation) return
            if (refreshOnly) state.refreshFailed = true
            else state.loadError = chatError(reason)
        } finally {
            if (!refreshOnly && current === generation) state.loading = false
        }
    }

    function temporary(id: string) {
        return pending.has(id)
    }

    async function manage(entry: ChatSummary, change: ChatChange) {
        if (!editorId.value || state.managing || running.has(entry.id)) throw 'busy'
        const id = editorId.value
        state.managing = true
        let cleanupFailed = false
        try {
            try {
                if (pending.has(entry.id)) {
                    if (change.action !== 'delete') throw 'busy'
                    const entries = await bridge.list(id, defaultService?.revision ?? 0)
                    if (editorId.value !== id) return
                    if (entries.some((row) => row.id === entry.id)) {
                        await load(true)
                        throw 'stale'
                    }
                    pending.delete(entry.id)
                } else {
                    await bridge.manage(id, defaultService?.revision ?? 0, entry.id, entry.head, entry.version, change)
                }
            } catch (error) {
                if (error !== 'cleanupFailed') throw error
                cleanupFailed = true
            }
            if (editorId.value !== id) return
            if (change.action === 'delete') {
                workbench?.forget(entry.id)
                for (const key of drafts.keys()) if (key.startsWith(entry.id + '|')) drafts.delete(key)
                positions.delete(entry.id)
                timings.delete(entry.id)
                state.unread.delete(entry.id)
                sessions.delete(entry.id)
                state.stored = state.stored.filter((item) => item.id !== entry.id)
                if (state.current === entry.id) clearView('')
            }
            await load(true)
            if (cleanupFailed) throw 'cleanupFailed'
        } finally {
            if (id === editorId.value) state.managing = false
        }
    }

    function hasDraft(id: string) {
        if (state.current === id) return !!state.draft || !!state.files.length
        const draft = drafts.get(draftKey(id, activeChoice()))
        return !!draft?.text || !!draft?.files.length
    }

    function detach(editId: string) {
        if (editId !== editorId.value) return
        ++generation
        ++refreshId
        state.vision = ''
        state.managing = false
        editorId.value = ''
    }

    function revoke(task: Running) {
        if (task.revoked) return
        task.revoked = true
        task.turns.at(-1)!.answer = ''
        if (workbench) {
            workbench.cancel(task.requestId)
            void bridge.stop(task.requestId).catch(() => {})
        }
    }
    function revokeTools() {
        if (!workbench) return
        for (const task of running.values()) revoke(task)
        workbench.reset()
    }

    function bind(catalog: ProviderCatalog) {
        const changed =
            defaultService?.id !== catalog.provider?.id || defaultService?.revision !== catalog.provider?.revision
        // Provider changes invalidate grants, but local receipts still belong to this workspace.
        if (changed) workbench?.reset({ keepReceipts: true })
        defaultService = catalog.provider
        state.enabledProvider = defaultService?.id ?? ''
        state.services = catalog.services
        for (const task of running.values()) {
            const choice = task.choice
            if (
                (changed && workbench) ||
                !state.services.some(
                    (item) =>
                        item.enabled &&
                        item.id === choice.providerId &&
                        item.baseUrl === choice.baseUrl &&
                        item.keys.some((key) => key.id === choice.credentialId && key.enabled),
                )
            )
                revoke(task)
        }
        const next = activeChoice(state.choice)
        if (state.choice && draftKey('', next) !== draftKey('', state.choice)) {
            drafts.set(draftKey(state.current, state.choice), {
                text: state.draft,
                choice: state.choice,
                files: state.files,
            })
            state.draft = ''
            state.files = []
        }
        if (next && draftKey('', next) !== draftKey('', state.choice)) {
            const saved = drafts.get(draftKey(state.current, next))
            if (saved && !state.draft && !state.files.length) {
                state.draft = saved.text
                state.files = saved.files
                state.choice = activeChoice(saved.choice)
            } else state.choice = next
        } else state.choice = next
        if (focusOnBind) {
            focusOnBind = false
            ++focusRequest.value
        }
        if (editorId.value === catalog.editId && (initialized || state.loading) && !(changed && state.loading)) return
        editorId.value = catalog.editId
        void load(initialized && !state.loading && !state.loadError)
    }

    function configure(settings: Partial<Pick<ChatProfile, 'model' | 'effort'>>) {
        if (!state.choice || receiving.value || state.loading) return
        const id = settings.model?.trim()
        const item = service.value
        if (id && id !== state.choice.model.trim()) {
            const next = item && modelChoice(item, id)
            if (next) state.choice.effort = next.effort
        }
        Object.assign(state.choice, settings)
    }

    async function send(
        editId: string,
        memory?: import('../../contracts/agent-memory').MemoryGrant,
        extension?: import('../../contracts/agent-extensions').ExtensionGrant,
    ) {
        const question = state.draft.trim()
        const target = service.value
        if (
            !target ||
            !state.choice ||
            !canSubmit.value ||
            !editorId.value ||
            editId !== editorId.value ||
            !question ||
            state.active ||
            state.loading ||
            state.loadError
        )
            return
        const choice = { ...state.choice, model: state.choice.model.trim() }
        const vision = state.vision
        const files = state.files
        drafts.delete(draftKey(state.current, choice))
        ++generation
        const continuing = !!state.current && !state.turns.at(-1)?.error
        const mode = state.current ? undefined : workbench?.modes.get('')
        if (!continuing) {
            close(state.current)
            clearView(crypto.randomUUID())
        }
        state.choice = choice
        const chatId = state.current
        const requestId = crypto.randomUUID()
        if (mode && !continuing) {
            workbench?.modes.delete('')
            workbench?.modes.set(chatId, mode)
        }
        const revision = target.revision
        sessions.set(chatId, requestId)
        state.files = []
        state.draft = ''
        state.follow = true
        const fileNames = files.map((file) => '[' + file.name + ']').join(' ')
        const turn = reactive<ChatTurn>({
            id: requestId,
            question: [question, fileNames].filter(Boolean).join('\n'),
            answer: '',
            route: { baseUrl: choice.baseUrl, model: choice.model },
        })
        state.turns.push(turn)
        const task = reactive<Running>({
            requestId,
            choice,
            turns: state.turns,
            stopping: false,
            stopFailed: false,
            revoked: false,
        })
        running.set(chatId, task)
        const tools = workbench?.start(
            chatId,
            requestId,
            // A failed stop can be retried, but must never reopen this turn's tool grant.
            () => running.get(chatId) === task && !task.revoked && !task.stopping && !task.stopFailed,
        )
        if (!continuing) {
            const entry: ChatSummary = {
                assistant,
                id: chatId,
                head: null,
                group: '',
                title: question.slice(0, 40),
                version: 0,
                archived: false,
                updated: Date.now(),
                hasAttachments: !!files.length,
                hasImages: files.some((file) => file.kind === 'image'),
                revision,
                providerId: target.id,
                profile: choice,
            }
            pending.set(chatId, { entry, turns: state.turns })
        }
        const parts: string[] = []
        let sequence = 0
        const started = performance.now()
        try {
            const answer = await bridge.send(
                {
                    editId,
                    providerId: target.id,
                    revision,
                    chatId,
                    requestId,
                    continuing,
                    assistant,
                    memory,
                    extension,
                    workbench: tools?.grant,
                    text: question,
                    attachments: files,
                    choice: {
                        version: target.version,
                        credentialId: choice.credentialId,
                        model: choice.model,
                        effort: choice.effort,
                    },
                },
                (update) => {
                    if (update.tool) {
                        void tools?.handle(update.tool)
                        return
                    }
                    if (running.get(chatId) !== task || task.revoked || task.stopping || update.sequence <= sequence)
                        return
                    sequence = update.sequence
                    parts[update.index] = update.replace ? update.text : (parts[update.index] ?? '') + update.text
                    turn.answer = parts.join('\n\n')
                },
            )
            if (running.get(chatId) !== task) return
            if (task.revoked) throw 'revoked'
            turn.answer = typeof answer === 'string' ? answer : answer.answer
            if (!task.stopping) state.replies++
            if (turn.route && typeof answer !== 'string') turn.route.usage = answer.usage
            if (!state.visible || state.current !== chatId) state.unread.add(chatId)
        } catch (reason) {
            if (running.get(chatId) !== task) return
            const error = task.revoked ? 'revoked' : chatError(reason)
            turn.error = error
            if (error === 'revoked' || error === 'stale') turn.answer = ''
            if (turn.error === 'imageUnavailable' && state.vision === vision) state.vision = ''
            if (turn.error !== 'stopped') {
                if (
                    state.current === chatId &&
                    (!defaultService || draftKey('', state.choice) === draftKey('', choice))
                ) {
                    if (!defaultService) state.choice = choice
                    state.draft = question
                    state.files = files
                } else {
                    drafts.set(draftKey(chatId, choice), { text: question, choice, files })
                    state.unread.add(chatId)
                }
            }
        } finally {
            workbench?.cancel(requestId)
            if (running.get(chatId) === task) {
                turn.elapsedMs = performance.now() - started
                const measured = timings.get(chatId) ?? new Map<string, number>()
                measured.set(turn.id, turn.elapsedMs)
                timings.set(chatId, measured)
                running.delete(chatId)
                if (state.current !== chatId || turn.error) close(chatId)
                await load(true)
            }
        }
    }

    async function stop() {
        const task = running.get(state.current)
        if (!task || task.stopping) return
        task.stopping = true
        task.stopFailed = false
        workbench?.cancel(task.requestId)
        try {
            await bridge.stop(task.requestId)
        } catch {
            task.stopFailed = true
            task.stopping = false
        }
    }

    return {
        workbench,
        assistant,
        state,
        editorId,
        focusRequest,
        switchingLocked,
        startNew,
        temporary,
        service,
        key,
        current,
        receiving,
        canSubmit,
        differentSite,
        imageTarget,
        needsImages,
        manage,
        hasDraft,
        bind,
        detach,
        select,
        configure,
        load,
        send,
        stop,
        reset,
        openDraft,
        revokeTools,
    }
}

export type ChatSession = ReturnType<typeof createAgentChat>
