import { computed, reactive } from 'vue'

import { chatError, type AgentChat, type ChatError, type ChatProfile, type ChatSummary, type ChatTurn } from '../../contracts/agent-chat'
import type { ProviderCatalog, SavedProvider, Service } from '../../contracts/agent-provider'

type Selection = ChatProfile & { providerId: string }

function fromService(service: SavedProvider): Selection {
  const { id, baseUrl, credentialId, model, effort } = service
  return { providerId: id, baseUrl, credentialId, model, effort }
}

function fromHistory(entry: ChatSummary): Selection | undefined {
  if (entry.profile) return { providerId: entry.providerId, ...entry.profile }
}

export function createAgentChat(bridge: AgentChat) {
  const state = reactive({
    draft: '',
    services: [] as Service[],
    choice: undefined as Selection | undefined,
    turns: [] as ChatTurn[],
    chats: [] as ChatSummary[],
    current: '',
    loading: false,
    loadError: undefined as ChatError | undefined,
    refreshFailed: false,
    active: '',
    stopping: false,
    stopFailed: false,
    scrollTop: 0,
    follow: true,
  })
  const drafts = new Map<string, { text: string; choice?: Selection }>()
  const service = computed(() => state.services.find(item => item.enabled
    && item.id === state.choice?.providerId && item.baseUrl === state.choice.baseUrl))
  const key = computed(() => service.value?.keys.find(item => item.enabled && item.id === state.choice?.credentialId))
  const canSubmit = computed(() => !!key.value && !!state.choice?.model.trim() && state.choice.model.length <= 160)
  let defaultService: SavedProvider | null = null
  let explicit = false
  let editor = ''
  let generation = 0
  let initialized = false

  function draftKey(id: string, choice?: Selection) {
    return id || (choice ? 'new:' + choice.providerId + ':' + choice.baseUrl : '')
  }

  function clearView(id: string, target = defaultService) {
    state.current = id
    state.turns = []
    const entry = state.chats.find(chat => chat.id === id)
    const initial = entry ? fromHistory(entry) : !id && target ? fromService(target) : undefined
    const draft = drafts.get(draftKey(id, initial))
    state.draft = draft?.text ?? ''
    explicit = !!id || !!draft?.choice
    state.choice = draft?.choice ?? initial
    state.loadError = undefined
    state.scrollTop = 0
    state.follow = true
    state.loading = false
  }

  function reset() {
    ++generation
    if (state.current) void bridge.close(state.current).catch(() => {})
    initialized = false
    defaultService = null
    state.services = []
    editor = ''
    drafts.clear()
    state.chats = []
    state.refreshFailed = false
    state.active = ''
    state.stopping = false
    state.stopFailed = false
    clearView('')
  }

  async function select(id: string, target = defaultService) {
    if (!editor || state.active) return
    const current = ++generation
    const previous = draftKey(state.current, state.choice)
    if (state.draft || (state.current && state.choice)) {
      drafts.set(previous, { text: state.draft, choice: state.choice && { ...state.choice } })
    } else drafts.delete(previous)
    if (state.current && state.current !== id) void bridge.close(state.current).catch(() => {})
    clearView(id, target)
    initialized = true
    if (!id) return
    state.loading = true
    try {
      const turns = await bridge.read(editor, defaultService?.revision ?? 0, id)
      if (current === generation) state.turns = turns
    } catch (reason) {
      if (current === generation) state.loadError = chatError(reason)
    } finally {
      if (current === generation) state.loading = false
    }
  }

  async function load(refreshOnly = false) {
    if (!editor || state.active) return
    const current = ++generation
    state.refreshFailed = false
    if (!refreshOnly) {
      state.loading = true
      state.loadError = undefined
    }
    try {
      const entries = await bridge.list(editor, defaultService?.revision ?? 0)
      if (current !== generation) return
      state.chats = entries
      if (refreshOnly) return
      const latest = entries.find(chat => chat.profile && state.services.some(item =>
        item.enabled && item.id === chat.providerId && item.baseUrl === chat.profile?.baseUrl))
      await select(state.current || latest?.id || '')
    } catch (reason) {
      if (current !== generation) return
      if (refreshOnly) state.refreshFailed = true
      else state.loadError = chatError(reason)
    } finally {
      if (current === generation) state.loading = false
    }
  }

  function detach(editId: string) {
    if (editId !== editor) return
    ++generation
    editor = ''
  }

  function bind(catalog: ProviderCatalog) {
    const changed = defaultService?.id !== catalog.provider?.id || defaultService?.revision !== catalog.provider?.revision
    defaultService = catalog.provider
    state.services = catalog.services
    if (!explicit && !state.current && !state.draft) {
      state.choice = defaultService ? fromService(defaultService) : undefined
    }
    if (editor === catalog.editId && (initialized || state.loading) && !(changed && state.loading)) return
    editor = catalog.editId
    void load(initialized && !state.loading && !state.loadError)
  }

  function configure(settings: Partial<Pick<ChatProfile, 'model' | 'effort' | 'credentialId'>>) {
    if (!state.choice || state.active || state.loading) return
    explicit = true
    Object.assign(state.choice, settings)
  }

  function chooseService(id: string) {
    const next = state.services.find(item => item.id === id && item.enabled)
    if (!next || !editor || state.active || state.loading) return
    void select('', next)
    explicit = true
  }

  async function send(editId: string) {
    const question = state.draft.trim()
    const target = service.value
    if (!target || !state.choice || !canSubmit.value || !editor || editId !== editor || !question
      || state.active || state.loading || state.loadError) return
    const choice = { ...state.choice, model: state.choice.model.trim() }
    ++generation
    const previous = state.turns.at(-1)
    const continuing = !!state.current && !previous?.error
    if (!continuing) {
      drafts.delete(draftKey(state.current, choice))
      if (state.current) void bridge.close(state.current).catch(() => {})
      clearView(crypto.randomUUID())
    }
    explicit = true
    state.choice = choice
    const chatId = state.current
    const requestId = crypto.randomUUID()
    const revision = target.revision
    state.active = requestId
    state.stopFailed = false
    state.draft = ''
    state.follow = true
    const turn = reactive<ChatTurn>({ id: requestId, question, answer: '' })
    state.turns.push(turn)
    const parts: string[] = []
    let sequence = 0
    try {
      const answer = await bridge.send({
        editId, providerId: target.id, revision, chatId, requestId, continuing, text: question,
        choice: { version: target.version, credentialId: choice.credentialId, model: choice.model, effort: choice.effort },
      }, update => {
        if (requestId !== state.active || update.sequence <= sequence) return
        sequence = update.sequence
        parts[update.index] = update.replace ? update.text : (parts[update.index] ?? '') + update.text
        turn.answer = parts.join('\n\n')
      })
      if (requestId !== state.active) return
      turn.answer = answer
    } catch (reason) {
      if (requestId !== state.active) return
      turn.error = chatError(reason)
      if (turn.error !== 'stopped') state.draft = question
    } finally {
      if (requestId === state.active) {
        state.active = ''
        state.stopping = false
        state.stopFailed = false
        await load(true)
      }
    }
  }

  async function stop() {
    const requestId = state.active
    if (!requestId || state.stopping) return
    state.stopping = true
    state.stopFailed = false
    try {
      await bridge.stop(requestId)
    } catch {
      if (state.active === requestId) {
        state.stopping = false
        state.stopFailed = true
      }
    }
  }

  return { state, service, key, canSubmit, bind, detach, select, chooseService, configure, load, send, stop, reset }
}

export type ChatSession = ReturnType<typeof createAgentChat>
