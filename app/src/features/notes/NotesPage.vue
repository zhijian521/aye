<script setup lang="ts">
import { activeLocale, t } from '../../localization'
import { EyeIcon, FileTextIcon, FolderOpenIcon, PlusIcon } from '../../ui/icons'
import {
    computed,
    defineAsyncComponent,
    nextTick,
    onBeforeUnmount,
    onMounted,
    ref,
    useId,
    useTemplateRef,
    watch,
} from 'vue'
import type { NotesEntry } from '../../contracts/notes'
import {
    Button,
    ConfirmDialog,
    Dialog,
    EmptyState,
    FileField,
    IconButton,
    InlineNotice,
    LoadingState,
    PageHeading,
    SelectField,
    SurfacePanel,
    TextField,
    ZhijianIcons,
    vTooltip,
} from '../../ui'
import { titleWithSuffix } from './note-title'
import NotesBreadcrumb from './NotesBreadcrumb.vue'
import NotesLibrary from './NotesLibrary.vue'
import NotesSyncDialog from './NotesSyncDialog.vue'
import { compareNotes, descendants, maxBackupBytes, maxBodyBytes } from './notes-data'
import { downloadNotesFile } from './notes-workspace'
import type { NotesWorkspace } from './notes-workspace'
import { discardDraft, readBody } from './notes-storage'
import type { NotesDraft } from './notes-storage'
import NotePasswordForm from './NotePasswordForm.vue'
import { defaultDuration, isEncrypted, type UnlockDuration } from './note-encryption'
import { useNoteEditor } from './use-note-editor'

const emit = defineEmits<{ createPlan: [noteId: string] }>()
const props = defineProps<{ workspace: NotesWorkspace; openExternal?: (url: string) => Promise<void> }>()
const syncOpen = defineModel<boolean>('syncOpen', { required: true })
const MarkdownDocument = defineAsyncComponent(() => import('../../shared/markdown/MarkdownDocument.vue'))
const MarkdownEditor = defineAsyncComponent(() => import('./MarkdownEditor.vue'))
const { current, selected, live, tree, loading, error, directoryOpen, destination, library, trash, sync } =
    props.workspace
const { status: syncStatus, message: syncMessage, conflict } = sync
const { protectionScope } = props.workspace
const {
    sealed,
    recovered,
    lock,
    unlock,
    changePassword,
    body,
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
} = useNoteEditor(props.workspace)
const pane = useTemplateRef<HTMLElement>('pane')
const editor = useTemplateRef('editor')
const compact = ref(true)
const resizing = ref(false)
const panelWidth = ref(0)
const maxWidth = computed(() => Math.max(208, Math.min(440, Math.floor(panelWidth.value * 0.46))))
const { width } = props.workspace
const directoryWidth = computed(() =>
    Math.min(maxWidth.value, width.value ?? Math.max(208, Math.min(256, Math.round(panelWidth.value * 0.26)))),
)
function resizeDirectory(event: PointerEvent) {
    if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    resizing.value = true
}
function adjustWidth(event: PointerEvent) {
    if (!resizing.value || !pane.value) return
    width.value = Math.max(
        208,
        Math.min(maxWidth.value, Math.round(pane.value.getBoundingClientRect().right - event.clientX - 8)),
    )
}
function resizeKey(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Enter') width.value = undefined
    else if (event.key === 'Home') width.value = 208
    else if (event.key === 'End') width.value = maxWidth.value
    else
        width.value = Math.min(
            maxWidth.value,
            Math.max(208, directoryWidth.value + (event.key === 'ArrowLeft' ? 16 : -16)),
        )
}
const layoutReady = ref(false)
const drawerOpen = ref(false)
const directoryId = useId()
const actionFormId = useId()
const directoryVisible = computed(() => (compact.value ? drawerOpen.value : directoryOpen.value))
const directoryToggleLabel = computed(() =>
    directoryVisible.value ? t('notes.hideDirectory') : t('notes.showDirectory'),
)
const reading = ref(false)
const preview = useTemplateRef<HTMLElement>('preview')
const sourceMode = ref(false)
const trashOpen = ref(false)
const draftsOpen = ref(false)
const looseDrafts = ref<NotesDraft[]>([])
const wantsFocus = ref(false)
const busy = ref(false)
const notice = ref('')
const actionError = ref('')
const action = ref<'folder' | 'move' | 'import' | 'restore'>()
const target = ref<NotesEntry>()
const importParent = ref<string | null>(null)
const value = ref('')
const file = ref<File | null>(null)
const deleting = ref<{ item: NotesEntry; permanent: boolean }>()
const documentReady = computed(() => current.value?.kind === 'document' && openedId.value === current.value.id)
const passwordDialog = ref<'set' | 'change' | 'remove'>()
const exportOpen = ref(false)
const passwordTitles = { set: 'notes.encrypt', change: 'notes.changePassword', remove: 'notes.removePassword' } as const
watch([selected, openedId], () => {
    passwordDialog.value = undefined
    exportOpen.value = false
})
async function applyPassword(current: string, password: string | null, duration: UnlockDuration) {
    busy.value = true
    try {
        await changePassword(current, password, duration)
        passwordDialog.value = undefined
    } finally {
        busy.value = false
    }
}
async function unlockNote(current: string, _password: string | null, duration: UnlockDuration, forgot?: boolean) {
    await unlock(current, duration, forgot)
    if (forgot && recovered.value) {
        await nextTick()
        if (recovered.value) passwordDialog.value = 'change'
        return
    }
    resumeEditing()
}
const path = computed(() => props.workspace.paths(current.value?.parentId ?? null))
const currentDocument = computed(() =>
    !loading.value && !error.value && current.value?.kind === 'document' ? current.value : undefined,
)
const ownsBodyState = computed(() => currentDocument.value?.id === bodyOwner.value)
const pendingBody = computed(() => !!currentDocument.value && (!ownsBodyState.value || loadingBody.value))
const showBodyLoading = ref(false)
watch(
    () => (pendingBody.value ? currentDocument.value?.id : undefined),
    (id, _, onCleanup) => {
        showBodyLoading.value = false
        if (!id) return
        const timer = setTimeout(() => {
            showBodyLoading.value = true
        }, 150)
        onCleanup(() => clearTimeout(timer))
    },
    { immediate: true },
)
const activeFolder = computed(() => (current.value?.kind === 'folder' ? current.value : undefined))
const folderChildren = computed(() =>
    live.value.filter((item) => item.parentId === destination.value).sort(compareNotes),
)
const folderChoices = computed(() => {
    const item = target.value
    const excluded = new Set(
        item ? [item.id, ...descendants(library.value.entries, item.id).map((child) => child.id)] : [],
    )
    return [
        { value: '', label: t('notes.root') },
        ...live.value
            .filter((node) => node.kind === 'folder' && !excluded.has(node.id))
            .map((node) => ({
                value: node.id,
                label: props.workspace
                    .paths(node.id)
                    .map((parent) => parent.title)
                    .join(' / '),
            }))
            .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN')),
    ]
})
const actionTitleKeys = {
    folder: 'notes.newFolder',
    move: 'notes.moveToFolder',
    import: 'notes.importMarkdown',
    restore: 'notes.restoreBackup',
} as const
const previewTooLarge = computed(() => reading.value && new TextEncoder().encode(body.value).length > maxBodyBytes)
const taskLabels = computed(() => ({ done: t('notes.taskDone'), open: t('notes.taskOpen') }))
const deleteDescription = computed(() => {
    if (!deleting.value) return ''
    const { item, permanent } = deleting.value
    const count = descendants(library.value.entries, item.id).length
    return count
        ? t(permanent ? 'notes.permanentWithItems' : 'notes.trashWithItems', { title: item.title, count }, count)
        : t(permanent ? 'notes.permanentDescription' : 'notes.trashDescription', { title: item.title })
})
let resize: ResizeObserver | undefined
let layoutReadyFrame: number | undefined

watch(conflict, (value) => {
    if (value) syncOpen.value = true
})
onMounted(() => {
    if (conflict.value) syncOpen.value = true
    if (!pane.value) return
    compact.value = pane.value.getBoundingClientRect().width < 700
    let initialLayoutObserved = false
    resize = new ResizeObserver(([entry]) => {
        panelWidth.value = entry.contentRect.width
        compact.value = entry.contentRect.width < 700
        if (!compact.value && drawerOpen.value) {
            directoryOpen.value = true
            drawerOpen.value = false
        }
        if (!initialLayoutObserved) {
            initialLayoutObserved = true
            void nextTick(() => {
                if (!pane.value || layoutReady.value) return
                pane.value.getBoundingClientRect()
                layoutReadyFrame = requestAnimationFrame(() => {
                    layoutReady.value = true
                })
            })
        }
    })
    resize.observe(pane.value)
})
onBeforeUnmount(() => {
    resize?.disconnect()
    if (layoutReadyFrame !== undefined) cancelAnimationFrame(layoutReadyFrame)
    syncOpen.value = false
})

watch([openedId, editor, reading, wantsFocus], async () => {
    if (!wantsFocus.value || !editor.value || !documentReady.value || reading.value) return
    await nextTick()
    // 编辑器分块加载期间，用户可能已经转到目录、菜单或快速输入。
    if (wantsFocus.value) editor.value?.focus()
    wantsFocus.value = false
})

function errorText(cause: unknown) {
    return cause instanceof Error ? cause.message : t('todos.operationFailed')
}

async function perform(run: () => Promise<void>, inDialog = false) {
    if (busy.value) return
    busy.value = true
    if (inDialog) actionError.value = ''
    else notice.value = ''
    try {
        await run()
    } catch (cause) {
        if (inDialog) actionError.value = errorText(cause)
        else notice.value = errorText(cause)
    } finally {
        busy.value = false
    }
}

function untitled() {
    const titles = new Set(folderChildren.value.map((item) => item.title))
    let title = t('notes.untitled')
    for (let index = 2; titles.has(title); index++) title = t('notes.untitledNumber', { number: index })
    return title
}

async function createDocument() {
    if (documentReady.value && !(await save())) return
    await props.workspace.create('document', untitled(), destination.value)
    reading.value = false
    wantsFocus.value = true
}

function navigated(created?: boolean) {
    drawerOpen.value = false
    if (created) resumeEditing()
}

async function jump(line: number, index: number) {
    drawerOpen.value = false
    await nextTick()
    if (!documentReady.value) return
    if (!reading.value) editor.value?.jump(line)
    else pane.value?.querySelectorAll('.note-reading :is(h1,h2,h3,h4,h5,h6)')[index]?.scrollIntoView({ block: 'start' })
}

const requestedPassword = ref<{ id: string; action: 'set' | 'change' | 'remove' }>()
watch(
    [selected, documentReady, requestedPassword, bodyError],
    () => {
        const request = requestedPassword.value
        if (!request) return
        if (request.id !== selected.value || bodyError.value) requestedPassword.value = undefined
        else if (documentReady.value) {
            requestedPassword.value = undefined
            if ((request.action === 'set') === !sealed.value) passwordDialog.value = request.action
        }
    },
    { flush: 'post' },
)

function libraryAction(id: string) {
    if (id !== 'backup') drawerOpen.value = false
    if (id === 'importRoot') {
        showAction('import')
        importParent.value = null
    } else if (id === 'import' || id === 'restore') showAction(id)
    else if (id === 'trash') {
        actionError.value = ''
        trashOpen.value = true
    } else if (id === 'backup')
        void perform(async () => {
            if (documentReady.value && !(await save())) throw new Error(t('notes.saveOrExportFirst'))
            await props.workspace.exportBackup()
        })
    else if (id === 'drafts')
        void perform(async () => {
            looseDrafts.value = await props.workspace.drafts()
            draftsOpen.value = true
        })
    else if (id === 'sync') {
        if (conflict.value) syncOpen.value = true
        else if (syncStatus.value !== 'syncing') void sync.sync()
    }
}

function treeAction(id: string, item?: NotesEntry) {
    if (busy.value) return
    if (!item) return libraryAction(id)
    if (id === 'plan' && item.kind === 'document') {
        void perform(async () => {
            if (documentReady.value && !(await save())) throw new Error(t('notes.saveOrExportFirst'))
            if (live.value.some((entry) => entry.id === item.id)) emit('createPlan', item.id)
        })
    } else if (id === 'move') showAction('move', item)
    else if (id === 'delete') {
        actionError.value = ''
        deleting.value = { item, permanent: false }
    } else if (id === 'set' || id === 'change' || id === 'remove') {
        drawerOpen.value = false
        props.workspace.show(item)
        requestedPassword.value = { id: item.id, action: id }
    } else if (item.kind === 'document' && (id === 'copy' || id === 'export')) {
        if (id === 'export' && item.id === selected.value) {
            exportCurrent()
            return
        }
        void perform(async () => {
            const space = props.workspace.storage?.current.value
            const markdown =
                item.id === selected.value && documentReady.value && !sealed.value
                    ? body.value
                    : await readBody(item.hash)
            const latest = live.value.find((entry) => entry.id === item.id)
            if (
                space !== props.workspace.storage?.current.value ||
                !latest ||
                latest.hash !== item.hash ||
                isEncrypted(markdown)
            )
                throw new Error(t('notes.catalogChanged'))
            if (id === 'export') {
                exportMarkdown(markdown, latest.title)
                return
            }
            const names = new Set(
                live.value.filter((entry) => entry.parentId === latest.parentId).map((entry) => entry.title),
            )
            const suffix = t('notes.copySuffix')
            let title = titleWithSuffix(latest.title, suffix)
            for (let i = 2; names.has(title); i++) title = titleWithSuffix(latest.title, suffix + ' ' + i)
            await props.workspace.create('document', title, latest.parentId, markdown, false)
        })
    }
}

function toggleDirectory() {
    if (compact.value) drawerOpen.value = !drawerOpen.value
    else directoryOpen.value = !directoryOpen.value
}

function navigatePath(id: string) {
    const folder = path.value.find((item) => item.id === id)
    if (folder) props.workspace.show(folder)
    else selected.value = ''
}

async function startReading() {
    reading.value = true
    await nextTick()
    preview.value?.focus({ preventScroll: true })
}

function resumeEditing() {
    wantsFocus.value = true
    reading.value = false
}

async function recoverAndEdit(draft: NotesDraft) {
    // 正文替换完成后再回到编辑区，避免焦点落在旧内容上。
    await recover(draft)
    resumeEditing()
}

function showAction(kind: NonNullable<typeof action.value>, item = current.value) {
    target.value = item
    importParent.value = destination.value
    value.value = kind === 'move' ? (target.value?.parentId ?? '') : ''
    file.value = null
    actionError.value = ''
    action.value = kind
}

async function submitAction() {
    await perform(async () => {
        const item = target.value
        if (action.value === 'folder') await props.workspace.create('folder', value.value, destination.value)
        if (action.value === 'move' && item) {
            const latest = props.workspace.byId.value.get(item.id)
            if (!latest || latest.parentId !== item.parentId) throw new Error(t('notes.movedElsewhere'))
            await props.workspace.change(latest, { parentId: value.value || null })
            if (value.value) {
                const parent = props.workspace.byId.value.get(value.value)
                if (parent)
                    props.workspace.expanded.value = [
                        ...new Set([
                            ...props.workspace.expanded.value,
                            ...props.workspace.paths(parent.id).map((folder) => folder.id),
                        ]),
                    ]
            }
        }
        if (action.value === 'import') {
            const source = file.value
            if (!source || !/\.(md|markdown)$/i.test(source.name)) throw new Error(t('notes.chooseMarkdown'))
            if (source.size > maxBodyBytes) throw new Error(t('notes.markdownTooLarge'))
            const markdown = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
                await source.arrayBuffer(),
            )
            const title =
                source.name
                    .replace(/\.(md|markdown)$/i, '')
                    .trim()
                    .slice(0, 80) || t('notes.untitled')
            await props.workspace.create('document', title, importParent.value, markdown)
            drawerOpen.value = false
            reading.value = false
        }
        if (action.value === 'restore') {
            const source = file.value
            if (!source) throw new Error(t('notes.chooseBackup'))
            if (source.size > maxBackupBytes) throw new Error(t('notes.backupTooLarge'))
            if (documentReady.value && !(await save())) throw new Error(t('notes.saveOrExportFirst'))
            await props.workspace.restoreBackup(source)
            selected.value = ''
        }
        action.value = undefined
    }, true)
}

function exportMarkdown(markdown = body.value, title = current.value?.title ?? t('notes.untitled')) {
    const safeName = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '')
    downloadNotesFile((safeName || t('notes.untitled')) + '.md', markdown, 'text/markdown;charset=utf-8')
}

function exportCurrent() {
    if (!documentReady.value) return
    if (sealed.value) {
        drawerOpen.value = false
        exportOpen.value = true
    } else exportMarkdown()
}

async function remove() {
    const removal = deleting.value
    if (!removal) return
    await perform(async () => {
        const removingCurrent = props.workspace.paths(selected.value).some((entry) => entry.id === removal.item.id)
        if (removingCurrent && documentReady.value && !(await save())) throw new Error(t('notes.saveOrExportFirst'))
        const item = props.workspace.byId.value.get(removal.item.id)
        if (!item) throw new Error(t('notes.nodeGone'))
        if (removal.permanent) {
            if (item.deletedAt === null) throw new Error(t('notes.nodeRestored'))
            await props.workspace.removeForever(item)
        } else {
            await props.workspace.change(item, { deletedAt: Date.now() })
            if (removingCurrent && !current.value) selected.value = item.parentId ?? ''
        }
        deleting.value = undefined
    }, true)
}

async function recoverCopy(draft: NotesDraft) {
    await perform(async () => {
        await props.workspace.create(
            'document',
            titleWithSuffix(draft.title, t('notes.draftSuffix')),
            destination.value,
            draft.markdown,
        )
        await discardDraft(draft.id)
        props.workspace.volatileDrafts.delete(draft.id)
        looseDrafts.value = looseDrafts.value.filter((item) => item.id !== draft.id)
        draftsOpen.value = false
    })
}

function keyboard(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void save()
    }
}

async function openLink(url: string) {
    const openExternal = props.openExternal
    if (openExternal) await perform(() => openExternal(url))
}

function confirmExport() {
    exportMarkdown()
    exportOpen.value = false
}

function askPermanentDelete(item: (typeof trash.value)[number]) {
    actionError.value = ''
    deleting.value = { item, permanent: true }
}
</script>

<template>
    <section
        ref="pane"
        class="notes-page"
        :aria-label="t('notes.workspace')"
        @pointerdown.capture="wantsFocus = false"
        @keydown.capture="wantsFocus = false"
        @keydown="keyboard"
    >
        <PageHeading class="notes-heading" :title="currentDocument?.title ?? t('notes.heading')">
            <template v-if="currentDocument" #description>
                <NotesBreadcrumb :folders="path" @navigate="navigatePath" />
            </template>
            <template #actions>
                <div class="document-actions" :class="{ 'is-placeholder': !currentDocument }" :inert="!currentDocument">
                    <IconButton
                        v-if="sealed && documentReady"
                        v-tooltip:bottom="t('notes.lock')"
                        :label="t('notes.lock')"
                        :icon="ZhijianIcons.ShieldCheckIcon"
                        size="sm"
                        variant="secondary"
                        @click="lock"
                    />
                    <Button
                        v-if="reading"
                        size="sm"
                        variant="secondary"
                        :disabled="!documentReady"
                        @click="resumeEditing"
                        >{{ t('notes.backToEdit') }}</Button
                    >
                    <IconButton
                        v-else
                        v-tooltip:bottom="t('notes.source')"
                        class="source-toggle"
                        :icon="ZhijianIcons.CodeIcon"
                        :label="t('notes.source')"
                        size="sm"
                        variant="secondary"
                        :disabled="!documentReady"
                        :aria-pressed="sourceMode"
                        @click="sourceMode = !sourceMode"
                    />
                    <IconButton
                        v-if="!reading"
                        v-tooltip:bottom="t('notes.readMode')"
                        :icon="EyeIcon"
                        :label="t('notes.readMode')"
                        size="sm"
                        variant="secondary"
                        :disabled="!documentReady"
                        @click="startReading"
                    />
                </div>
                <IconButton
                    v-tooltip:bottom="directoryToggleLabel"
                    class="directory-toggle"
                    :icon="ZhijianIcons.SidebarToggleIcon"
                    :label="directoryToggleLabel"
                    size="sm"
                    variant="secondary"
                    :aria-expanded="directoryVisible"
                    :aria-controls="directoryId"
                    :aria-haspopup="compact ? 'dialog' : undefined"
                    @click="toggleDirectory"
                />
            </template>
        </PageHeading>
        <InlineNotice v-if="notice || (syncMessage && syncStatus === 'offline')" tone="warning" role="status">{{
            notice || syncMessage
        }}</InlineNotice>
        <InlineNotice v-if="workspace.volatileDrafts.size" tone="warning" role="alert">{{
            t('notes.volatileDraft')
        }}</InlineNotice>
        <div
            class="notes-layout"
            :style="{ '--directory-width': directoryWidth + 'px' }"
            :class="{
                'is-wide': !compact,
                'has-directory': !compact && directoryOpen,
                'is-layout-ready': layoutReady && !resizing,
            }"
        >
            <div class="notes-content">
                <SurfacePanel
                    as="section"
                    variant="raised"
                    corners="all"
                    class="notes-surface"
                    :class="currentDocument ? 'writing-surface' : 'folder-page'"
                    :aria-label="currentDocument ? t('notes.documentContent') : t('notes.folderContent')"
                >
                    <LoadingState v-if="loading" class="notes-surface-status" :label="t('notes.loading')" />
                    <InlineNotice v-else-if="error" tone="warning" role="alert">
                        {{ error }}
                        <template #actions
                            ><Button size="sm" @click="workspace.refresh()">{{ t('common.reload') }}</Button></template
                        >
                    </InlineNotice>
                    <template v-else-if="currentDocument">
                        <div v-if="ownsBodyState && (bodyError || recovery.length)" class="note-body-notices">
                            <InlineNotice v-if="bodyError" tone="warning" role="alert">
                                {{ bodyError }}
                                <template #actions>
                                    <Button v-if="documentReady" size="sm" @click="save()">{{
                                        t('notes.retrySave')
                                    }}</Button>
                                    <Button
                                        v-if="documentReady && draftConflict"
                                        size="sm"
                                        @click="perform(keepCopy)"
                                        >{{ t('notes.keepCopy') }}</Button
                                    >
                                    <Button v-if="documentReady" size="sm" @click="exportCurrent()">{{
                                        t('notes.exportCurrent')
                                    }}</Button>
                                </template>
                            </InlineNotice>
                            <InlineNotice v-for="draft in recovery" :key="draft.id" tone="warning">
                                {{
                                    t('notes.recoverableDraft', {
                                        date: new Date(draft.updatedAt).toLocaleString(activeLocale),
                                    })
                                }}
                                <template #actions>
                                    <Button size="sm" @click="recoverAndEdit(draft)">{{
                                        t('notes.recoverDraft')
                                    }}</Button>
                                    <Button
                                        v-if="!isEncrypted(draft.markdown)"
                                        size="sm"
                                        variant="ghost"
                                        @click="exportMarkdown(draft.markdown, draft.title)"
                                        >{{ t('notes.exportDraft') }}</Button
                                    >
                                    <Button size="sm" variant="ghost" @click="perform(() => discard(draft))">{{
                                        t('notes.clearDraft')
                                    }}</Button>
                                </template>
                            </InlineNotice>
                        </div>
                        <p v-if="pendingBody && showBodyLoading" class="notes-surface-status" role="status">
                            {{ t('notes.loadingBody') }}
                        </p>
                        <div v-if="ownsBodyState && sealed && !documentReady && !pendingBody" class="locked-note">
                            <NotePasswordForm
                                :key="currentDocument.hash + protectionScope.kind"
                                mode="unlock"
                                :sealed="sealed"
                                :scope="protectionScope.kind"
                                :duration="defaultDuration(sealed)"
                                :apply="unlockNote"
                            />
                        </div>
                        <template v-if="documentReady">
                            <section v-show="!reading" class="write-panel" :aria-label="t('notes.editorRegion')">
                                <MarkdownEditor
                                    :key="openedId"
                                    ref="editor"
                                    :source="body"
                                    :source-mode="sourceMode"
                                    @change="change"
                                />
                            </section>
                            <section
                                v-if="reading"
                                ref="preview"
                                tabindex="-1"
                                class="preview-panel"
                                :aria-label="t('notes.readingRegion')"
                            >
                                <p v-if="previewTooLarge" class="empty-preview">{{ t('notes.bodyTooLarge') }}</p>
                                <MarkdownDocument
                                    v-else-if="body.trim()"
                                    class="note-reading"
                                    :source="body"
                                    :task-labels="taskLabels"
                                    :handle-links="!!openExternal"
                                    @open-link="openLink"
                                />
                                <p v-else class="empty-preview">{{ t('notes.emptyBody') }}</p>
                            </section>
                        </template>
                    </template>
                    <template v-else>
                        <header>
                            <div class="folder-title">
                                <component
                                    :is="activeFolder ? FolderOpenIcon : FileTextIcon"
                                    class="zj-icon"
                                    aria-hidden="true"
                                />
                                <h2>{{ activeFolder?.title ?? t('notes.root') }}</h2>
                            </div>
                            <Button
                                v-if="folderChildren.length"
                                size="sm"
                                variant="primary"
                                :disabled="busy"
                                @click="perform(createDocument)"
                            >
                                <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template
                                >{{ t('notes.newDoc') }}
                            </Button>
                        </header>
                        <ul v-if="folderChildren.length" class="folder-children">
                            <li v-for="item in folderChildren" :key="item.id">
                                <button type="button" @click="workspace.show(item)">
                                    <component
                                        :is="item.kind === 'folder' ? FolderOpenIcon : FileTextIcon"
                                        class="zj-icon"
                                        aria-hidden="true"
                                    />{{ item.title }}
                                </button>
                            </li>
                        </ul>
                        <EmptyState
                            v-else
                            class="folder-empty"
                            :title="tree.length ? t('notes.emptyFolder') : t('notes.emptyLibrary')"
                        >
                            <template #icon><ZhijianIcons.BookOpenIcon class="zj-icon" aria-hidden="true" /></template>
                            <template #actions>
                                <Button size="sm" variant="primary" :disabled="busy" @click="perform(createDocument)">
                                    <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template
                                    >{{ t('notes.newDoc') }}
                                </Button>
                                <Button size="sm" variant="ghost" :disabled="busy" @click="showAction('folder')">{{
                                    t('notes.newFolder')
                                }}</Button>
                            </template>
                        </EmptyState>
                    </template>
                </SurfacePanel>
            </div>
            <div v-if="!compact" class="notes-directory-track" :inert="!directoryOpen" :aria-hidden="!directoryOpen">
                <div
                    class="directory-resizer"
                    tabindex="0"
                    role="separator"
                    aria-orientation="vertical"
                    :aria-label="t('notes.resize')"
                    :aria-valuenow="directoryWidth"
                    :aria-valuemin="208"
                    :aria-valuemax="maxWidth"
                    @pointerdown="resizeDirectory"
                    @pointermove="adjustWidth"
                    @lostpointercapture="resizing = false"
                    @dblclick="width = undefined"
                    @keydown="resizeKey"
                />
                <SurfacePanel
                    :id="directoryId"
                    class="notes-directory"
                    role="complementary"
                    :aria-label="t('notes.directoryPanel')"
                >
                    <NotesLibrary
                        :workspace="workspace"
                        :busy="busy"
                        :source="documentReady ? body : undefined"
                        :locked="!!sealed && !documentReady"
                        @navigate="navigated"
                        @action="treeAction"
                        @jump="jump"
                    />
                </SurfacePanel>
            </div>
        </div>

        <Dialog
            :close-label="t('common.closeDialog')"
            v-if="compact"
            :id="directoryId"
            v-model:open="drawerOpen"
            :title="t('notes.directory')"
            size="sm"
            class="notes-directory-drawer"
        >
            <NotesLibrary
                :workspace="workspace"
                :busy="busy"
                :source="documentReady ? body : undefined"
                :locked="!!sealed && !documentReady"
                @navigate="navigated"
                @action="treeAction"
                @jump="jump"
            />
        </Dialog>
        <Dialog
            v-if="passwordDialog && documentReady"
            :open="true"
            :title="t(passwordTitles[passwordDialog])"
            size="sm"
            :close-label="t('common.closeDialog')"
            :dismissible="!busy"
            @update:open="
                (open) => {
                    if (!open) passwordDialog = undefined
                }
            "
        >
            <NotePasswordForm
                :mode="passwordDialog"
                :sealed="sealed"
                :scope="protectionScope.kind"
                :recovered="recovered"
                :duration="defaultDuration(sealed)"
                :apply="applyPassword"
                @cancel="passwordDialog = undefined"
            />
        </Dialog>
        <ConfirmDialog
            v-if="exportOpen && documentReady"
            v-model:open="exportOpen"
            :title="t('notes.exportMarkdown')"
            :description="t('notes.plainExport')"
            :confirm-label="t('common.export')"
            :cancel-label="t('common.cancel')"
            :close-label="t('common.closeDialog')"
            @confirm="confirmExport"
        />
        <Dialog
            :close-label="t('common.closeDialog')"
            v-if="action"
            :open="true"
            :title="t(actionTitleKeys[action])"
            size="sm"
            :dismissible="!busy"
            @update:open="
                (open) => {
                    if (!open) action = undefined
                }
            "
        >
            <form :id="actionFormId" class="notes-form" @submit.prevent="submitAction">
                <TextField
                    v-if="action === 'folder'"
                    v-model="value"
                    :label="t('notes.name')"
                    maxlength="80"
                    required
                    autofocus
                />
                <SelectField
                    v-else-if="action === 'move'"
                    v-model="value"
                    :label="t('notes.targetFolder')"
                    :options="folderChoices"
                />
                <template v-else>
                    <p v-if="action === 'restore'">{{ t('notes.restoreWarning') }}</p>
                    <FileField
                        v-model="file"
                        :label="t('common.chooseFile')"
                        :choose-label="t('common.chooseFile')"
                        :empty-label="t('common.noFile')"
                        :clear-label="t('common.clear')"
                        :clear-aria-label="t('common.clearField', { label: t('common.chooseFile') })"
                        :accept="action === 'import' ? '.md,.markdown' : '.json'"
                        :disabled="busy"
                    />
                </template>
                <InlineNotice v-if="actionError" tone="warning" role="alert">{{ actionError }}</InlineNotice>
            </form>
            <!-- 取消和确认在弹窗底部，与待办、习惯、闹钟弹窗一致。 -->
            <template #footer>
                <div class="notes-form-actions">
                    <Button :aria-disabled="busy" @click="action = undefined">{{ t('common.cancel') }}</Button>
                    <Button type="submit" variant="primary" :form="actionFormId" :disabled="busy">{{
                        action === 'restore' ? t('notes.replaceLibrary') : t('common.confirm')
                    }}</Button>
                </div>
            </template>
        </Dialog>
        <Dialog
            :close-label="t('common.closeDialog')"
            v-model:open="trashOpen"
            :title="t('notes.trashDialog')"
            :dismissible="!busy"
        >
            <ul v-if="trash.length" class="recovery-list">
                <li v-for="item in trash" :key="item.id">
                    <span>{{ item.title }}</span>
                    <Button size="sm" :disabled="busy" @click="perform(() => workspace.restore(item), true)">{{
                        t('common.restore')
                    }}</Button>
                    <Button size="sm" variant="ghost" :disabled="busy" @click="askPermanentDelete(item)">{{
                        t('notes.permanentDelete')
                    }}</Button>
                </li>
            </ul>
            <EmptyState v-else :title="t('notes.emptyTrash')" />
            <InlineNotice v-if="actionError && !deleting" tone="warning" role="alert">{{ actionError }}</InlineNotice>
        </Dialog>
        <ConfirmDialog
            :close-label="t('common.closeDialog')"
            :cancel-label="t('common.cancel')"
            v-if="deleting"
            :open="true"
            :title="deleting.permanent ? t('notes.permanentDelete') : t('notes.trashAction')"
            :description="deleteDescription"
            :confirm-label="deleting.permanent ? t('notes.permanentDelete') : t('notes.trashAction')"
            :error="actionError"
            :busy="busy"
            @update:open="
                (open) => {
                    if (!open) deleting = undefined
                }
            "
            @confirm="remove"
        />
        <Dialog
            :close-label="t('common.closeDialog')"
            v-model:open="draftsOpen"
            :title="t('notes.drafts')"
            :dismissible="!busy"
        >
            <ul v-if="looseDrafts.length" class="recovery-list">
                <li v-for="draft in looseDrafts" :key="draft.id">
                    <span>{{ draft.title }}{{ isEncrypted(draft.markdown) ? ' · ' + t('notes.encrypted') : '' }}</span>
                    <Button size="sm" :disabled="busy" @click="recoverCopy(draft)">{{ t('notes.restoreCopy') }}</Button>
                    <Button
                        v-if="!isEncrypted(draft.markdown)"
                        size="sm"
                        variant="ghost"
                        @click="exportMarkdown(draft.markdown, draft.title)"
                        >{{ t('common.export') }}</Button
                    >
                </li>
            </ul>
            <EmptyState v-else :title="t('notes.emptyDrafts')" />
        </Dialog>
        <NotesSyncDialog v-model:open="syncOpen" :workspace="workspace" />
    </section>
</template>

<style src="./note-prose.css"></style>
<style scoped>
.notes-page {
    --directory-gap: 16px;
    --notes-paper-rule: var(--zj-border);
    --notes-paper-inset: clamp(18px, 4cqi, 38px);
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    min-block-size: 0;
    container-type: inline-size;
}
.notes-heading {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
}
.notes-heading :deep(.heading-copy) {
    display: flex;
    align-items: center;
    gap: var(--zj-heading-gap, 8px);
}
.notes-heading :deep(.heading-title) {
    min-inline-size: 0;
    max-inline-size: 60%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.notes-heading :deep(.heading-description) {
    flex: 1;
    min-inline-size: 0;
    max-inline-size: none;
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}
.notes-heading :deep(.heading-actions),
.document-actions {
    display: flex;
    flex-wrap: nowrap;
    gap: 8px;
}
.document-actions.is-placeholder {
    visibility: hidden;
}
@container (width < 35rem) {
    .notes-heading :deep(.heading-copy) {
        display: grid;
        grid-template-rows: 22.5px 18px;
        gap: 2px;
    }
    .notes-heading :deep(.heading-title) {
        max-inline-size: 100%;
    }
}
.folder-page header,
.folder-title,
.form-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-inline-size: 0;
}
.folder-page header {
    justify-content: space-between;
}
.source-toggle[aria-pressed='true'] {
    --zj-button-secondary-shadow: var(--zj-inset-shadow);
}
.directory-toggle[aria-expanded='true'] :deep(.zj-icon) {
    scale: -1 1;
}
.notes-layout {
    display: grid;
    flex: 1;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr) 0px;
    min-inline-size: 0;
    min-block-size: 8rem;
}
.notes-layout.has-directory {
    grid-template-columns: minmax(0, 1fr) calc(var(--directory-width) + var(--directory-gap));
}
.notes-content {
    display: flex;
    flex-direction: column;
    min-inline-size: 0;
    min-block-size: 0;
}
.directory-resizer {
    position: absolute;
    inset: 0 auto 0 0;
    width: var(--directory-gap);
    cursor: col-resize;
    touch-action: none;
    z-index: 1;
}
.directory-resizer:is(:hover, :focus-visible, :active)::after {
    content: '';
    position: absolute;
    inset: 8px 7px;
    background: var(--zj-focus);
    border-radius: 2px;
    opacity: 0.48;
}
.notes-directory-track {
    position: relative;
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    justify-items: end;
    min-inline-size: 0;
    overflow: clip;
    overflow-clip-margin: 16px;
}
.notes-directory {
    --zj-panel-padding: 0px;
    align-self: stretch;
    box-sizing: border-box;
    inline-size: var(--directory-width);
    max-block-size: 100%;
    overflow: hidden;
}
.notes-directory-track[inert] {
    opacity: 0;
}
.notes-directory-drawer.zj-dialog {
    inline-size: min(22rem, calc(100% - 24px));
    block-size: calc(100% - 24px);
    max-block-size: none;
    margin-block: 12px;
    margin-inline: auto 12px;
}
.notes-directory-drawer :deep(.zj-dialog-frame) {
    block-size: 100%;
    max-block-size: 100%;
}
.notes-directory-drawer :deep(.zj-dialog-body) {
    flex: 1;
    padding: 0;
    overflow: hidden;
}
.folder-title h2 {
    margin: 0;
    font-size: var(--zj-text-heading, 18px);
    overflow-wrap: anywhere;
}
.notes-surface {
    --zj-panel-padding: 0px;
    --zj-panel-radius: 11px;
    display: grid;
    flex: 1;
    min-block-size: 0;
}
.writing-surface {
    --notes-gutter: clamp(20px, 3.2cqi, 44px);
    --notes-paper-padding: clamp(20px, 3cqi, 38px) var(--notes-gutter) 3em;
    grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
    overflow: hidden;
}
.note-body-notices {
    display: grid;
    gap: 8px;
    grid-row: 1;
    max-block-size: 8rem;
    overflow: auto;
    padding: 12px var(--notes-gutter);
}
.notes-surface-status {
    align-self: start;
    margin: 0;
    color: var(--zj-ui-muted);
}
.writing-surface .notes-surface-status {
    grid-row: 2;
    padding: var(--notes-paper-padding);
    font-size: var(--zj-text-caption, 12px);
}
.locked-note {
    display: flex;
    grid-row: 2;
    overflow: auto;
    padding: 18px;
}
.write-panel,
.preview-panel {
    grid-row: 2;
    display: grid;
    min-inline-size: 0;
    min-block-size: 0;
}
.write-panel {
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
}
.preview-panel {
    grid-template-columns: minmax(0, 1fr);
    overflow: auto;
    outline-offset: -2px;
}
.note-reading {
    --md-padding: var(--notes-paper-padding);
}
.empty-preview {
    margin: 16px;
    color: var(--zj-muted);
    font-size: var(--zj-text-control, 13px);
}
.folder-page {
    --zj-panel-padding: 16px var(--notes-paper-inset);
    grid-template-rows: auto minmax(0, 1fr);
    overflow: auto;
    gap: 12px;
}
.folder-page header {
    border-block-end: 1px solid var(--notes-paper-rule);
    padding-block-end: 12px;
}
.folder-empty {
    align-self: center;
    justify-self: center;
    padding-block: 12px;
}
.folder-empty :deep(.empty-icon) {
    margin-bottom: 12px;
    color: var(--zj-focus);
}
.folder-empty :deep(.empty-title) {
    color: var(--zj-ink);
    font-size: var(--zj-text-section, 15px);
}
.folder-children {
    align-content: start;
}
.folder-children,
.recovery-list {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
}
.folder-children button {
    display: flex;
    align-items: center;
    gap: 8px;
    inline-size: 100%;
    background: transparent;
    border: 0;
    border-radius: 6px;
    padding: 7px;
    text-align: start;
    overflow-wrap: anywhere;
}
.folder-children button:hover {
    background: var(--zj-control-track);
}
.notes-form {
    display: grid;
    gap: 12px;
    /* 表单比弹窗标题和按钮多留一段左右边距，与待办、习惯、闹钟弹窗一致。 */
    padding-inline: var(--zj-dialog-form-inset, 24px);
}
.notes-form p {
    margin: 0;
}
.notes-form-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    flex-wrap: wrap;
}
.notes-form-actions :deep(button[aria-disabled='true']) {
    opacity: 0.5;
}
.form-actions {
    justify-content: flex-end;
}
.recovery-list li {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
    align-items: center;
    border-block-end: 1px solid var(--zj-border);
    padding-block: 5px;
}
.recovery-list li span {
    flex: 1 1 8rem;
    min-width: 0;
    overflow-wrap: anywhere;
}

@media (prefers-reduced-motion: no-preference) {
    .notes-layout.is-layout-ready.is-wide {
        transition: grid-template-columns var(--zj-motion-enter) var(--zj-motion-ease);
    }
    .notes-layout.is-layout-ready .notes-directory-track {
        transition: opacity var(--zj-motion-enter) var(--zj-motion-ease);
    }
    @supports (transition-behavior: allow-discrete) {
        .notes-directory-drawer {
            opacity: 0;
            translate: 24px 0;
            transition:
                opacity var(--zj-motion-enter) var(--zj-motion-ease),
                translate var(--zj-motion-enter) var(--zj-motion-ease),
                display var(--zj-motion-enter) allow-discrete,
                overlay var(--zj-motion-enter) allow-discrete;
        }
        .notes-directory-drawer:not([open]) {
            pointer-events: none;
        }
        .notes-directory-drawer[open] {
            opacity: 1;
            translate: 0;
        }
        @starting-style {
            .notes-directory-drawer[open] {
                opacity: 0;
                translate: 24px 0;
            }
        }
    }
}
</style>
