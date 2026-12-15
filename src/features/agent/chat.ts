import { reactive } from 'vue'

import { chatError, type AgentChat, type ChatError, type ChatSummary, type ChatTurn } from '../../contracts/agent-chat'
import type { SavedProvider } from '../../contracts/agent-provider'

export function createAgentChat(bridge: AgentChat) {
  const state = reactive({
    draft: '',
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
  const drafts = new Map<string, string>()
  let target: SavedProvider | undefined
  let editor = ''
  let generation = 0
  let initialized = false

  function clearView(id: string) {
    state.current = id
    state.turns = []
    state.draft = drafts.get(id) ?? ''
    state.loadError = undefined
    state.scrollTop = 0
    state.follow = true
    state.loading = false
  }

  function reset() {
    ++generation
    if (state.current) void bridge.close(state.current).catch(() => {})
    initialized = false
    target = undefined
    editor = ''
    drafts.clear()
    state.chats = []
    state.refreshFailed = false
    state.active = ''
    state.stopping = false
    state.stopFailed = false
    clearView('')
  }

  async function select(id: string) {
    if (!target || !editor || state.active) return
    const current = ++generation
    if (state.draft) drafts.set(state.current, state.draft)
    else drafts.delete(state.current)
    if (state.current && state.current !== id) void bridge.close(state.current).catch(() => {})
    clearView(id)
    initialized = true
    if (!id) return
    state.loading = true
    try {
      const turns = await bridge.read(editor, target.revision, id)
      if (current === generation) state.turns = turns
    } catch (reason) {
      if (current === generation) state.loadError = chatError(reason)
    } finally {
      if (current === generation) state.loading = false
    }
  }

  async function load(refreshOnly = false) {
    if (!target || !editor || state.active) return
    const current = ++generation
    state.refreshFailed = false
    if (!refreshOnly) {
      state.loading = true
      state.loadError = undefined
    }
    try {
      const entries = await bridge.list(editor, target.revision)
      if (current !== generation) return
      state.chats = entries
      if (refreshOnly) return
      const latest = entries.find(chat => chat.revision === target?.revision)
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

  function bind(provider: SavedProvider | null, editId: string) {
    if (target && (target.id !== provider?.id || target.revision !== provider.revision)) reset()
    target = provider ?? undefined
    if (editor === editId && (state.loading || initialized)) return
    editor = editId
    if (provider) void load(initialized && !state.loading && !state.loadError)
  }

  async function send(editId: string) {
    const question = state.draft.trim()
    if (!target || editId !== editor || !question || state.active || state.loading || state.loadError) return
    ++generation
    const previous = state.turns.at(-1)
    const continuing = !!state.current && !previous?.error
    if (!continuing) {
      drafts.delete(state.current)
      if (state.current) void bridge.close(state.current).catch(() => {})
      clearView(crypto.randomUUID())
    }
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
      const answer = await bridge.send({ editId, revision, chatId, requestId, continuing, text: question }, update => {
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

  return { state, bind, detach, select, load, send, stop, reset }
}

export type ChatSession = ReturnType<typeof createAgentChat>
