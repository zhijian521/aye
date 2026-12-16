import { titleWithSuffix } from './note-title'
import { t } from '../../localization'
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { bodyHash } from './notes-data'
import { discardDraft, DraftConflict, forkRecoveredDraft, readBody, readDrafts, saveDraftContent, writeDraft } from './notes-storage'
import type { NotesDraft } from './notes-storage'
import type { NotesWorkspace } from './notes-workspace'

interface EditState {
  draft: NotesDraft
  dirty: boolean
}

export function useNoteEditor(workspace: NotesWorkspace) {
  const body = ref('')
  const openedId = ref('')
  const bodyOwner = ref('')
  const loadingBody = ref(false)
  const draftConflict = ref(false)
  const bodyError = ref('')
  const recovery = shallowRef<NotesDraft[]>([])
  let edit: EditState | undefined
  let opening = 0
  let draftTimer: ReturnType<typeof setTimeout> | undefined
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let recovering = false

  function message(error: unknown) {
    return error instanceof Error ? error.message : t('notes.notSaved')
  }

  const selectedSpace = workspace.storage?.current.value
  function checkSpace() {
    if (selectedSpace !== workspace.storage?.current.value) throw new Error(t('todos.sessionChanged'))
  }
  const ordered = <T>(write: () => Promise<T>) => workspace.queueEditorWrite(() => { checkSpace(); return write() })

  function protect(state: EditState) {
    if (!state.dirty) return Promise.resolve()
    return ordered(() => writeDraft({ ...state.draft })).catch(error => {
      if (edit === state) {
        bodyError.value = t('notes.draftWriteFailed', { error: message(error) })
        draftConflict.value = false
      }
      throw error
    })
  }

  async function save(state = edit) {
    if (!state?.dirty) return true
    clearTimeout(saveTimer)
    clearTimeout(draftTimer)
    const saved = { ...state.draft }
    if (edit === state) {
      draftConflict.value = false
      bodyError.value = ''
    }
    try {
      await ordered(async () => {
        saved.baseHash = state.draft.baseHash
        await writeDraft(saved)
        const hash = await bodyHash(saved.markdown)
        checkSpace()
        const library = await saveDraftContent(saved, hash)
        state.draft.baseHash = hash
        state.dirty = state.draft.markdown !== saved.markdown
        workspace.committed(library)
        if (state.dirty) await writeDraft({ ...state.draft })
      })
      return true
    } catch (error) {
      if (edit === state) {
        draftConflict.value = error instanceof DraftConflict
        bodyError.value = message(error)
      }
      return false
    }
  }

  function change(markdown: string) {
    if (!edit || edit.draft.markdown === markdown) return
    const state = edit
    body.value = markdown
    state.draft.markdown = markdown
    state.draft.updatedAt = Date.now()
    state.dirty = true
    clearTimeout(draftTimer)
    draftTimer = setTimeout(() => { void protect(state).catch(() => {}) }, 120)
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => { void save(state) }, 850)
  }

  async function open() {
    const request = ++opening
    // 刚返回页面时，上一实例的保存可能仍在写入本机。
    if (!edit) await workspace.waitForEditorWrites()
    if (request !== opening) return
    const next = workspace.current.value
    const previous = edit
    if (previous && next?.id === previous.draft.documentId && (previous.dirty || next.hash === previous.draft.baseHash)) return
    clearTimeout(draftTimer)
    clearTimeout(saveTimer)
    if (previous?.dirty) {
      const persisted = await protect(previous).then(() => true, () => false)
      if (!persisted) {
        if (request === opening && workspace.selected.value !== previous.draft.documentId) workspace.selected.value = previous.draft.documentId
        return
      }
      void save(previous)
    }
    if (request !== opening) return
    edit = undefined
    bodyOwner.value = next?.kind === 'document' ? next.id : ''
    body.value = ''
    bodyError.value = ''
    recovery.value = []
    openedId.value = ''
    loadingBody.value = false
    draftConflict.value = false
    if (next?.kind !== 'document') return
    loadingBody.value = true
    try {
      const [markdown, drafts] = await Promise.all([readBody(next.hash), readDrafts(next.id)])
      if (request !== opening) return
      const draft = { id: crypto.randomUUID(), documentId: next.id, title: next.title, markdown, baseHash: next.hash, updatedAt: Date.now() }
      edit = { draft, dirty: false }
      body.value = markdown
      recovery.value = drafts.filter(item => item.markdown !== markdown)
      openedId.value = next.id
    } catch (error) {
      if (request === opening) bodyError.value = message(error)
    } finally {
      if (request === opening) loadingBody.value = false
    }
  }

  async function recover(draft: NotesDraft) {
    if (recovering || edit?.draft.documentId !== draft.documentId) return
    const previous = edit
    const fork = { ...draft, id: crypto.randomUUID(), updatedAt: Date.now() }
    recovering = true
    try {
      await ordered(() => forkRecoveredDraft(draft, fork))
      for (;;) {
        if (edit !== previous) return
        const previousBody = previous.draft.markdown
        await protect(previous)
        if (previous.draft.markdown === previousBody) break
      }
      if (edit !== previous) return
      clearTimeout(draftTimer)
      clearTimeout(saveTimer)
      edit = { draft: fork, dirty: true }
      body.value = fork.markdown
      draftConflict.value = fork.baseHash !== workspace.current.value?.hash
      bodyError.value = draftConflict.value ? t('notes.contentUpdated') : ''
      recovery.value = [
        ...(previous.dirty ? [{ ...previous.draft }] : []),
        ...recovery.value.filter(item => item.id !== draft.id && item.id !== previous.draft.id),
      ]
    } catch (error) {
      if (edit === previous) {
        draftConflict.value = false
        bodyError.value = t('notes.draftRecoveryFailed', { error: message(error) })
      }
    } finally {
      recovering = false
    }
  }

  async function discard(draft: NotesDraft) {
    await discardDraft(draft.id)
    recovery.value = recovery.value.filter(item => item.id !== draft.id)
  }

  async function keepCopy() {
    const original = edit
    if (!original) return
    const title = titleWithSuffix(workspace.current.value?.title ?? original.draft.title, t('notes.copySuffix'))
    await protect(original)
    const markdown = original.draft.markdown
    await workspace.create('document', title, workspace.destination.value, markdown)
    if (original.draft.markdown !== markdown) return
    original.dirty = false
    await ordered(() => discardDraft(original.draft.id))
  }

  function persistBeforeLeave() {
    if (edit?.dirty) void protect(edit).catch(() => {})
  }

  watch(() => [workspace.current.value?.id, workspace.current.value?.hash], () => { void open() }, { immediate: true })
  async function flushDraft() {
    clearTimeout(draftTimer)
    clearTimeout(saveTimer)
    if (edit?.dirty) await protect(edit)
    await workspace.waitForEditorWrites()
  }
  workspace.storage?.beforeSwitch.add(flushDraft)
  window.addEventListener('pagehide', persistBeforeLeave)
  onBeforeUnmount(() => {
    workspace.storage?.beforeSwitch.delete(flushDraft)
    clearTimeout(draftTimer)
    clearTimeout(saveTimer)
    ++opening
    void save()
    window.removeEventListener('pagehide', persistBeforeLeave)
  })

  return { body, openedId, bodyOwner, bodyError, loadingBody, draftConflict, recovery, change, save, recover, discard, keepCopy }
}
