import { titleWithSuffix } from './note-title'
import { t } from '../../localization'
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
    checkEncryptedSize,
    decryptBody,
    encryptBody,
    isEncrypted,
    protection,
    setPassword,
    unlockBody,
} from './note-encryption'
import type { NoteKey, UnlockDuration } from './note-encryption'
import { attempt, deviceStatus, scheduleDeviceRecovery } from './note-protection'
import { bodyHash } from './notes-data'
import { discardDraft, DraftConflict, forkRecoveredDraft, saveDraftContent, writeDraft } from './notes-storage'
import type { NotesDraft } from './notes-storage'
import type { NoteEditorPosition, NotesWorkspace } from './notes-workspace'

interface EditState {
    draft: NotesDraft
    dirty: boolean
    access?: NoteKey
}

export function useNoteEditor(workspace: NotesWorkspace, capture: () => NoteEditorPosition | undefined) {
    const sealed = ref('')
    const recovered = ref(false)
    const keys = workspace.access
    const body = ref('')
    const editorPosition = shallowRef<NoteEditorPosition>()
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
    const ordered = <T>(write: () => Promise<T>) =>
        workspace.queueEditorWrite(() => {
            checkSpace()
            return write()
        })

    async function stored(state: EditState, draft = { ...state.draft }) {
        if (state.access) draft.markdown = await encryptBody(draft.markdown, state.access)
        checkSpace()
        return draft
    }

    async function persistDraft(state: EditState, draft?: NotesDraft) {
        // 加密在暂存前完成。即使切页期间写入失败，也只在原空间保留这一版。
        const snapshot = await stored(state, draft)
        try {
            await writeDraft(snapshot)
        } catch (error) {
            checkSpace()
            if (!(error instanceof DraftConflict)) workspace.volatileDrafts.set(snapshot.id, snapshot)
            throw error
        }
        checkSpace()
        workspace.volatileDrafts.delete(snapshot.id)
        return snapshot
    }

    function protect(state: EditState) {
        if (!state.dirty) return Promise.resolve()
        return ordered(() => persistDraft(state)).catch((error) => {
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
                const snapshot = await persistDraft(state, { ...saved })
                if (state.access) checkEncryptedSize(snapshot.markdown)
                const hash = await bodyHash(snapshot.markdown)
                checkSpace()
                const library = await saveDraftContent(snapshot, hash)
                checkSpace()
                if (edit === state && state.access) sealed.value = snapshot.markdown
                state.draft.baseHash = hash
                state.dirty = state.draft.markdown !== saved.markdown
                workspace.committed(library)
                if (state.dirty) await persistDraft(state)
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
        draftTimer = setTimeout(() => {
            void protect(state).catch(() => {})
        }, 120)
        clearTimeout(saveTimer)
        saveTimer = setTimeout(() => {
            void save(state)
        }, 850)
    }

    function start(draft: NotesDraft, access?: NoteKey) {
        const last = workspace.editorPosition.value
        workspace.editorPosition.value = undefined
        if (!access && last?.id === draft.documentId && last.hash === draft.baseHash)
            editorPosition.value = last.position
        edit = { draft, dirty: false, access }
        body.value = draft.markdown
        openedId.value = draft.documentId
    }

    function resetEditor() {
        edit = undefined
        editorPosition.value = undefined
        body.value = ''
        sealed.value = ''
        recovered.value = false
        bodyError.value = ''
        recovery.value = []
        openedId.value = ''
        loadingBody.value = false
        draftConflict.value = false
    }

    function lock() {
        const state = edit
        if (!state?.access) return
        ++opening
        resetEditor()
        keys.lock(state.draft.documentId)
        // Remove the editor immediately, even if storage is slow or the device just woke.
        void save(state)
        void open()
    }

    watch(
        () => openedId.value && keys.get(openedId.value),
        () => {
            if (edit?.access && keys.get(edit.draft.documentId) !== edit.access) lock()
        },
    )

    async function open() {
        const request = ++opening
        // 刚返回页面时，上一实例的保存可能仍在写入本机。
        if (!edit) await workspace.waitForEditorWrites()
        if (request !== opening) return
        const next = workspace.current.value
        const previous = edit
        if (
            previous &&
            next?.id === previous.draft.documentId &&
            (previous.dirty || next.hash === previous.draft.baseHash)
        )
            return
        clearTimeout(draftTimer)
        clearTimeout(saveTimer)
        if (previous?.dirty) {
            const persisted = await protect(previous).then(
                () => true,
                () => false,
            )
            if (!persisted) {
                if (request === opening && workspace.selected.value !== previous.draft.documentId)
                    workspace.selected.value = previous.draft.documentId
                return
            }
            void save(previous)
        }
        if (request !== opening) return
        if (previous?.access && previous.draft.documentId !== next?.id) keys.leave(previous.draft.documentId)
        resetEditor()
        bodyOwner.value = next?.kind === 'document' ? next.id : ''
        if (next?.kind !== 'document') return
        loadingBody.value = true
        try {
            const { markdown, drafts } = await workspace.openDocument(next.id, next.hash)
            if (request !== opening) return
            const draft = {
                id: crypto.randomUUID(),
                documentId: next.id,
                title: next.title,
                markdown,
                baseHash: next.hash,
                updatedAt: Date.now(),
            }
            if (isEncrypted(markdown)) {
                sealed.value = markdown
                const access = keys.get(next.id)
                if (!access) return
                try {
                    draft.markdown = await decryptBody(markdown, access)
                    if (request !== opening || keys.get(next.id) !== access) return
                    start(draft, access)
                } catch {
                    if (request === opening) keys.lock(next.id)
                    return
                }
            } else {
                keys.lock(next.id)
                start(draft)
            }
            recovery.value = drafts.filter((item) => item.markdown !== markdown)
        } catch (error) {
            if (request === opening) bodyError.value = message(error)
        } finally {
            if (request === opening) loadingBody.value = false
        }
    }

    async function unlock(password: string, duration: UnlockDuration, forgot = false) {
        const entry = workspace.current.value
        const request = opening
        const session = workspace.sync.session.value
        const scope = workspace.protectionScope.value
        const snapshot = sealed.value
        if (entry?.kind !== 'document' || !snapshot || edit) return
        const info = protection(snapshot)
        function checkActive() {
            checkSpace()
            if (
                request !== opening ||
                edit ||
                workspace.sync.session.value !== session ||
                workspace.protectionScope.value !== scope ||
                workspace.current.value?.hash !== entry?.hash
            )
                throw new Error(t('notes.catalogChanged'))
        }
        const result = await attempt(info.id, async () => {
            checkActive()
            if (!forgot) return unlockBody(snapshot, password)
            if (scope.kind === 'account' && info.kind === 'account') return unlockBody(snapshot, password, scope.api)
            if (scope.kind === 'device' && info.kind === 'device') return unlockBody(snapshot, '', 'device')
            throw new Error(t('notes.originalAccount'))
        })
        const drafts = await workspace.drafts(entry.id)
        checkActive()
        if (!forgot && info.kind === 'device' && (await deviceStatus(info.ticket)))
            await scheduleDeviceRecovery(info.ticket, false)
        checkActive()
        const { access, markdown } = result
        keys.allow(entry.id, access, forgot ? 'once' : duration)
        recovered.value = forgot
        start(
            {
                id: crypto.randomUUID(),
                documentId: entry.id,
                title: entry.title,
                markdown,
                baseHash: entry.hash,
                updatedAt: Date.now(),
            },
            access,
        )
        recovery.value = drafts.filter((item) => item.markdown !== snapshot)
    }

    async function changePassword(currentPassword: string, password: string | null, duration: UnlockDuration) {
        const state = edit
        if (!state) throw new Error(t('notes.catalogChanged'))
        const scope = workspace.protectionScope.value
        const info = protection(sealed.value)
        if (password !== null && (scope.kind === 'signedOut' || (info.kind === 'account' && !scope.api)))
            throw new Error(t('notes.originalAccount'))
        clearTimeout(saveTimer)
        clearTimeout(draftTimer)
        try {
            await ordered(async () => {
                if (state !== edit) throw new Error(t('notes.catalogChanged'))
                if (
                    [...workspace.volatileDrafts.values()].some(
                        (item) => item.documentId === state.draft.documentId && item.id !== state.draft.id,
                    )
                )
                    throw new Error(t('notes.pendingDrafts'))
                const draft = { ...state.draft }
                const original = draft.markdown
                if (state.access && !recovered.value)
                    await attempt(info.id, () => unlockBody(sealed.value, currentPassword))
                if (scope !== workspace.protectionScope.value || state !== edit)
                    throw new Error(t('notes.catalogChanged'))
                if (password !== null) draft.markdown = await setPassword(original, password, duration, scope.api)
                const hash = await bodyHash(draft.markdown)
                checkSpace()
                const canCommit = () =>
                    scope === workspace.protectionScope.value &&
                    state === edit &&
                    original === state.draft.markdown &&
                    workspace.current.value?.id === draft.documentId
                if (!canCommit()) throw new Error(t('notes.catalogChanged'))
                const next = await saveDraftContent(draft, hash, true, canCommit)
                checkSpace()
                state.dirty = false
                workspace.volatileDrafts.delete(draft.id)
                if (edit === state) resetEditor()
                keys.lock(draft.documentId)
                workspace.committed(next)
            })
        } catch (error) {
            if (edit === state && state.dirty) void save(state)
            throw error
        }
    }

    async function recover(draft: NotesDraft) {
        if (recovering || edit?.draft.documentId !== draft.documentId) return
        const previous = edit
        const fork = { ...draft, id: crypto.randomUUID(), updatedAt: Date.now() }
        recovering = true
        try {
            if (isEncrypted(fork.markdown)) {
                if (!previous.access) throw new Error(t('notes.draftNeedsCopy'))
                try {
                    fork.markdown = await decryptBody(fork.markdown, previous.access)
                } catch {
                    throw new Error(t('notes.draftNeedsCopy'))
                }
            }
            if (edit !== previous) return
            await ordered(async () => forkRecoveredDraft(draft, await stored(previous, { ...fork })))
            workspace.volatileDrafts.delete(draft.id)
            for (;;) {
                if (edit !== previous) return
                const previousBody = previous.draft.markdown
                await protect(previous)
                if (previous.draft.markdown === previousBody) break
            }
            if (edit !== previous) return
            clearTimeout(draftTimer)
            clearTimeout(saveTimer)
            const oldDraft = previous.dirty ? await stored(previous) : undefined
            if (edit !== previous) return
            edit = { draft: fork, dirty: true, access: previous.access }
            body.value = fork.markdown
            draftConflict.value = fork.baseHash !== workspace.current.value?.hash
            bodyError.value = draftConflict.value ? t('notes.contentUpdated') : ''
            recovery.value = [
                ...(oldDraft ? [oldDraft] : []),
                ...recovery.value.filter((item) => item.id !== draft.id && item.id !== previous.draft.id),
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
        workspace.volatileDrafts.delete(draft.id)
        recovery.value = recovery.value.filter((item) => item.id !== draft.id)
    }

    async function keepCopy() {
        const original = edit
        if (!original) return
        const title = titleWithSuffix(workspace.current.value?.title ?? original.draft.title, t('notes.copySuffix'))
        await protect(original)
        const markdown = original.draft.markdown
        const copy = await stored(original)
        if (edit !== original) return
        await workspace.create('document', title, workspace.destination.value, copy.markdown)
        if (original.draft.markdown !== markdown) return
        original.dirty = false
        await ordered(() => discardDraft(original.draft.id))
        workspace.volatileDrafts.delete(original.draft.id)
    }

    function persistBeforeLeave() {
        if (edit?.dirty) void protect(edit).catch(() => {})
    }

    watch(
        [() => workspace.current.value?.id, () => workspace.current.value?.hash],
        () => {
            void open()
        },
        { immediate: true },
    )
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
        window.removeEventListener('pagehide', persistBeforeLeave)
        const state = edit
        if (state?.access) keys.leave(state.draft.documentId)
        const saving = save()
        if (!state || state.access) return
        const position = capture()
        if (!position) return
        const session = workspace.sync.session.value
        void saving.then((saved) => {
            if (
                !saved ||
                selectedSpace !== workspace.storage?.current.value ||
                session !== workspace.sync.session.value ||
                workspace.selected.value !== state.draft.documentId
            )
                return
            // 切页时最后一次写入可能还未结束，只关联落盘后的版本。
            workspace.editorPosition.value = { id: state.draft.documentId, hash: state.draft.baseHash, position }
        })
    })

    return {
        sealed,
        recovered,
        lock,
        unlock,
        changePassword,
        body,
        editorPosition,
        openedId,
        bodyOwner,
        bodyError,
        loadingBody,
        draftConflict,
        recovery,
        change,
        save,
        recover,
        discard,
        keepCopy,
    }
}
