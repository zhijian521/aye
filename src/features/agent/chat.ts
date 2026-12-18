import { computed, reactive, ref } from 'vue'

import { chatError, type AgentChat, type ChatAttachment, type ChatChange, type ChatError, type ChatProfile, type ChatSummary, type ChatTurn } from '../../contracts/agent-chat'
import type { ProviderCatalog, SavedProvider, Service } from '../../contracts/agent-provider'
import { modelSettings } from './provider-settings'

type Selection = ChatProfile & { providerId: string }
type Running = {
  requestId: string
  choice: Selection
  turns: ChatTurn[]
  stopping: boolean
  stopFailed: boolean
  revoked: boolean
}
type Transfer = {
  mode: 'history' | 'summary'
  source: Selection
  draft: string
  files: ChatAttachment[]
  error?: ChatError
}

function fromService(service: SavedProvider): Selection {
  const { id, baseUrl, credentialId, model, effort } = service
  return { providerId: id, baseUrl, credentialId, model, effort }
}

function fromHistory(entry: ChatSummary): Selection | undefined {
  if (entry.profile) return { providerId: entry.providerId, ...entry.profile }
}

export function createAgentChat(bridge: AgentChat) {
  const running = reactive(new Map<string, Running>())
  const pending = reactive(new Map<string, { entry: ChatSummary; turns: ChatTurn[] }>())
  const state = reactive({
    draft: '',
    files: [] as ChatAttachment[],
    readingFiles: false,
    vision: '',
    managing: false,
    visible: false,
    unread: new Set<string>(),
    running,
    hasAttachments: false,
    hasImages: false,
    services: [] as Service[],
    choice: undefined as Selection | undefined,
    turns: [] as ChatTurn[],
    stored: [] as ChatSummary[],
    get chats(): ChatSummary[] {
      return [...Array.from(pending.values(), item => item.entry), ...this.stored]
    },
    current: '',
    head: null as string | null,
    destination: undefined as Service | undefined,
    transfer: undefined as Transfer | undefined,
    loading: false,
    loadError: undefined as ChatError | undefined,
    refreshFailed: false,
    get active(): string { return running.get(this.current)?.requestId ?? '' },
    get stopping(): boolean { return !!running.get(this.current)?.stopping },
    get stopFailed(): boolean { return !!running.get(this.current)?.stopFailed },
    scrollTop: 0,
    follow: true,
  })
  const drafts = reactive(new Map<string, { text: string; choice?: Selection; files: ChatAttachment[] }>())
  const positions = new Map<string, { scrollTop: number; follow: boolean }>()
  const receiving = computed(() => !!state.active)
  const current = computed(() => state.chats.find(item => item.id === state.current))
  const service = computed(() => state.services.find(item => item.enabled
    && item.id === state.choice?.providerId && item.baseUrl === state.choice.baseUrl))
  const key = computed(() => service.value?.keys.find(item => item.enabled && item.id === state.choice?.credentialId))
  const imageTarget = computed(() => JSON.stringify([service.value?.id, service.value?.version, service.value?.baseUrl,
    key.value?.id, state.choice?.model.trim()]))
  const needsImages = computed(() => (!state.transfer && state.hasImages) || state.files.some(file => file.kind === 'image'))
  const canSubmit = computed(() => !state.managing && !state.readingFiles && !current.value?.archived
    && (!needsImages.value || imageTarget.value === state.vision) && !!key.value
    && !!state.choice?.model.trim() && state.choice.model.length <= 160)
  const canFork = computed(() => state.head != null && !state.hasAttachments && !!state.turns.length && state.turns.every(turn => !turn.error))
  let defaultService: SavedProvider | null = null
  let explicit = false
  const editorId = ref('')
  const focusRequest = ref(0)
  const switchingLocked = computed(() => state.managing || (!!state.active && !!(state.transfer || state.destination)))
  let generation = 0
  let initialized = false
  let focusOnBind = false
  const sessions = new Map<string, string>()
  let refreshId = 0

  function draftKey(id: string, choice?: Selection) {
    return id || (choice ? 'new:' + choice.providerId + ':' + choice.baseUrl : '')
  }

  function clearView(id: string, target = defaultService) {
    state.destination = undefined
    state.transfer = undefined
    state.current = id
    state.turns = []
    const entry = state.chats.find(chat => chat.id === id)
    state.head = entry?.head ?? null
    state.hasAttachments = !!entry?.hasAttachments
    state.hasImages = !!entry?.hasImages
    const initial = entry ? fromHistory(entry) : !id && target ? fromService(target) : undefined
    const draft = drafts.get(draftKey(id, initial))
    state.draft = draft?.text ?? ''
    state.files = draft?.files ?? []
    explicit = !!id || !!draft?.choice
    state.choice = draft?.choice ?? initial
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
    focusOnBind = false
    ++generation
    for (const chatId of sessions.keys()) close(chatId)
    running.clear()
    pending.clear()
    initialized = false
    defaultService = null
    state.services = []
    editorId.value = ''
    ++refreshId
    drafts.clear()
    positions.clear()
    state.vision = ''
    state.readingFiles = false
    state.managing = false
    state.unread.clear()
    state.stored = []
    state.refreshFailed = false
    clearView('')
  }

  function switchView(id: string, target = defaultService) {
    cancelTransfer()
    const current = ++generation
    const previous = draftKey(state.current, state.choice)
    if (state.current && !state.loading) positions.set(state.current, { scrollTop: state.scrollTop, follow: state.follow })
    if (state.draft || state.files.length || (state.current && state.choice)) {
      drafts.set(previous, { text: state.draft, files: state.files, choice: state.choice && { ...state.choice } })
    } else drafts.delete(previous)
    if (state.current !== id && !receiving.value) close(state.current)
    clearView(id, target)
    initialized = true
    return current
  }

  async function select(id: string, target = defaultService) {
    if (!editorId.value || switchingLocked.value) return
    const current = switchView(id, target)
    if (!id) return
    const live = running.get(id)
    const local = live?.turns ?? pending.get(id)?.turns
    if (local) {
      state.turns = local
      if (live) state.choice = live.choice
      state.unread.delete(id)
      return
    }
    state.loading = true
    try {
      const turns = await bridge.read(editorId.value, defaultService?.revision ?? 0, id)
      if (current === generation) {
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
  function openDraft(text: string, resume: boolean) {
    if (switchingLocked.value || state.readingFiles || state.transfer || state.destination) return false
    if (resume && (!current.value || current.value.archived || state.active || state.loading || state.loadError)) return false
    const target = defaultService ? fromService(defaultService) : undefined
    const saved = !resume && state.current ? drafts.get(draftKey('', target)) : { text: state.draft, files: state.files }
    if (text && saved?.files.length) return false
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
    focusOnBind = true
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
      const entries = await bridge.list(editorId.value, defaultService?.revision ?? 0)
      if (refresh !== refreshId || (!refreshOnly && current !== generation)) return
      for (const entry of entries) pending.delete(entry.id)
      state.stored = entries
      if (refreshOnly) {
        const latest = entries.find(item => item.id === state.current)
        if (latest && !state.active && !state.loading && !state.transfer) {
          state.hasAttachments ||= !!latest.hasAttachments
          state.hasImages ||= !!latest.hasImages
        }
        return
      }
      const latest = entries.find(chat => !chat.archived && chat.profile && state.services.some(item =>
        item.enabled && item.id === chat.providerId && item.baseUrl === chat.profile?.baseUrl))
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
          if (entries.some(row => row.id === entry.id)) {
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
        drafts.delete(entry.id)
        positions.delete(entry.id)
        state.unread.delete(entry.id)
        sessions.delete(entry.id)
        state.stored = state.stored.filter(item => item.id !== entry.id)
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
    const draft = drafts.get(id)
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

  function bind(catalog: ProviderCatalog) {
    const changed = defaultService?.id !== catalog.provider?.id || defaultService?.revision !== catalog.provider?.revision
    defaultService = catalog.provider
    state.services = catalog.services
    for (const task of running.values()) {
      const choice = task.choice
      if (!state.services.some(item => item.enabled && item.id === choice.providerId && item.baseUrl === choice.baseUrl
        && item.keys.some(key => key.id === choice.credentialId && key.enabled))) {
        task.revoked = true
        task.turns.at(-1)!.answer = ''
      }
    }
    const destination = state.destination
    if (destination && !catalog.services.some(item => item.enabled && item.id === destination.id
      && item.version === destination.version && item.baseUrl === destination.baseUrl)) state.destination = undefined
    if (!explicit && !state.current && (!state.draft || !state.choice) && !state.files.length) {
      state.choice = defaultService ? fromService(defaultService) : undefined
    }
    if (focusOnBind) {
      focusOnBind = false
      ++focusRequest.value
    }
    if (editorId.value === catalog.editId && (initialized || state.loading) && !(changed && state.loading)) return
    editorId.value = catalog.editId
    void load(initialized && !state.loading && !state.loadError)
  }

  function configure(settings: Partial<Pick<ChatProfile, 'model' | 'effort' | 'credentialId'>>) {
    if (!state.choice || receiving.value || state.loading) return
    explicit = true
    const id = settings.model?.trim()
    const item = service.value
    if (id && id !== state.choice.model.trim() && item && (item.model === id || item.models?.includes(id))) {
      state.choice.effort = modelSettings(item, id).effort
    }
    Object.assign(state.choice, settings)
  }

  function chooseService(id: string) {
    const next = state.services.find(item => item.id === id && item.enabled)
    if (!next || !editorId.value || state.transfer || state.loading) return
    if (state.current) {
      state.destination = service.value?.id === id ? undefined : next
      return
    }
    void select('', next)
    explicit = true
  }

  function cancelTransfer() {
    state.destination = undefined
    if (state.active || !state.transfer) return
    state.choice = state.transfer.source
    state.draft = state.transfer.draft
    state.files = state.transfer.files
    state.transfer = undefined
  }

  function confirmTransfer(mode: Transfer['mode'] | 'fresh', summary = '') {
    const next = state.destination
    if (!editorId.value || !next || state.active || state.loading || state.transfer) return
    if (mode === 'fresh') {
      void select('', next)
      explicit = true
      return
    }
    if (!state.choice || state.loadError || (mode === 'history' ? !canFork.value : !summary.trim())) return
    state.destination = undefined
    state.transfer = { mode, source: { ...state.choice }, draft: state.draft, files: state.files }
    state.files = []
    state.choice = fromService(next)
    if (mode === 'summary') state.draft = summary.trim()
  }

  async function send(editId: string) {
    const question = state.draft.trim()
    const target = service.value
    if (!target || !state.choice || !canSubmit.value || !editorId.value || editId !== editorId.value || !question
      || state.active || state.loading || state.loadError) return
    const choice = { ...state.choice, model: state.choice.model.trim() }
    const vision = state.vision
    const files = state.files
    const transfer = state.transfer
    const summary = transfer?.mode === 'summary'
    const forkFrom = transfer?.mode === 'history' ? state.head : undefined
    if (state.destination || forkFrom === null || (transfer?.mode === 'history' && !canFork.value)) return
    if (!transfer) drafts.delete(draftKey(state.current, choice))
    ++generation
    if (transfer) transfer.error = undefined
    const continuing = !summary && !!state.current && !state.turns.at(-1)?.error
    if (!continuing && !summary) {
      close(state.current)
      clearView(crypto.randomUUID())
    }
    explicit = true
    state.choice = choice
    const chatId = summary ? crypto.randomUUID() : state.current
    const requestId = crypto.randomUUID()
    const revision = target.revision
    const viewId = state.current
    sessions.set(chatId, requestId)
    state.files = []
    state.draft = ''
    state.follow = true
    const fileNames = files.map(file => '[' + file.name + ']').join(' ')
    const turn = reactive<ChatTurn>({ id: requestId, question: [question, fileNames].filter(Boolean).join('\n'), answer: '',
      route: { baseUrl: choice.baseUrl, model: choice.model } })
    state.turns.push(turn)
    const task = reactive<Running>({ requestId, choice, turns: state.turns, stopping: false, stopFailed: false, revoked: false })
    running.set(viewId, task)
    if (!continuing && !summary) {
      const entry: ChatSummary = { id: chatId, head: null, group: '', title: question.slice(0, 40), version: 0,
        archived: false, updated: Date.now(), hasAttachments: !!files.length, hasImages: files.some(file => file.kind === 'image'),
        revision, providerId: target.id, profile: choice }
      pending.set(chatId, { entry, turns: state.turns })
    }
    const parts: string[] = []
    let sequence = 0
    try {
      const answer = await bridge.send({
        editId, providerId: target.id, revision, chatId, requestId, continuing, forkFrom, summaryOnly: summary, text: question, attachments: files,
        choice: { version: target.version, credentialId: choice.credentialId, model: choice.model, effort: choice.effort },
      }, update => {
        if (running.get(viewId) !== task || task.revoked || update.sequence <= sequence) return
        sequence = update.sequence
        parts[update.index] = update.replace ? update.text : (parts[update.index] ?? '') + update.text
        turn.answer = parts.join('\n\n')
      })
      if (running.get(viewId) !== task) return
      if (task.revoked) throw 'revoked'
      turn.answer = typeof answer === 'string' ? answer : answer.answer
      if (turn.route && typeof answer !== 'string') turn.route.usage = answer.usage
      drafts.delete(chatId)
      if (!state.visible || state.current !== viewId) state.unread.add(chatId)
      if (state.current !== viewId) return
      if (summary) {
        drafts.set(state.current, { text: transfer.draft, choice: transfer.source, files: transfer.files })
        state.hasImages = false
        state.hasAttachments = false
        close(viewId)
        state.current = chatId
        state.turns = [turn]
      }
      state.hasAttachments ||= !!files.length
      state.hasImages ||= files.some(file => file.kind === 'image')
      state.head = requestId
      state.transfer = undefined
    } catch (reason) {
      if (running.get(viewId) !== task) return
      const error = task.revoked ? 'revoked' : chatError(reason)
      if (transfer) {
        state.turns.pop()
        transfer.error = error
        state.draft = question
        return
      }
      turn.error = error
      if (error === 'revoked' || error === 'stale') turn.answer = ''
      if (turn.error === 'imageUnavailable' && state.vision === vision) state.vision = ''
      if (turn.error !== 'stopped') {
        if (state.current === viewId) {
          state.draft = question
          state.files = files
        } else {
          drafts.set(chatId, { text: question, choice, files })
          state.unread.add(chatId)
        }
      }
    } finally {
      if (running.get(viewId) === task) {
        running.delete(viewId)
        if (state.current !== chatId || turn.error || transfer?.error) close(chatId)
        await load(true)
      }
    }
  }

  async function stop() {
    const task = running.get(state.current)
    if (!task || task.stopping) return
    task.stopping = true
    task.stopFailed = false
    try {
      await bridge.stop(task.requestId)
    } catch {
      task.stopping = false
      task.stopFailed = true
    }
  }

  return { state, editorId, focusRequest, switchingLocked, startNew, temporary, service, key, current, receiving, canSubmit, canFork, imageTarget, needsImages, manage, hasDraft, bind, detach, select, chooseService, confirmTransfer, cancelTransfer,
    configure, load, send, stop, reset, openDraft }
}

export type ChatSession = ReturnType<typeof createAgentChat>
