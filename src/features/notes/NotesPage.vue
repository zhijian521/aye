<script setup lang="ts">
import { activeLocale, t } from '../../localization'
import { ArchiveIcon, DownloadIcon, EyeIcon, FileTextIcon, FolderOpenIcon, PlusIcon, RefreshIcon, UploadIcon } from '../../ui/icons'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import type { NotesEntry } from '../../contracts/notes'
import { ActionMenu, Button, ConfirmDialog, Dialog, EmptyState, FileField, IconButton, InlineNotice, LoadingState,
  PageHeading, SelectField, SurfacePanel, TextField, ZhijianIcons, vTooltip } from '../../ui'
import { titleWithSuffix } from './note-title'
import NotesBreadcrumb from './NotesBreadcrumb.vue'
import NotesLibrary from './NotesLibrary.vue'
import NotesSyncDialog from './NotesSyncDialog.vue'
import { descendants, maxBackupBytes, maxBodyBytes } from './notes-data'
import { downloadNotesFile } from './notes-workspace'
import type { NotesWorkspace } from './notes-workspace'
import { discardDraft } from './notes-storage'
import type { NotesDraft } from './notes-storage'
import NotePasswordForm from './NotePasswordForm.vue'
import { defaultDuration, isEncrypted, type UnlockDuration } from './note-encryption'
import { useNoteEditor } from './use-note-editor'

const props = defineProps<{ workspace: NotesWorkspace; openExternal?: (url: string) => Promise<void> }>()
const syncOpen = defineModel<boolean>('syncOpen', { required: true })
const MarkdownDocument = defineAsyncComponent(() => import('../../shared/markdown/MarkdownDocument.vue'))
const MarkdownEditor = defineAsyncComponent(() => import('./MarkdownEditor.vue'))
const { current, selected, live, tree, loading, error, directoryOpen, destination, library, trash, sync } = props.workspace
const { status: syncStatus, message: syncMessage, conflict } = sync
const { protectionScope } = props.workspace
const { sealed, recovered, lock, unlock, changePassword, body, openedId, bodyOwner, bodyError, loadingBody, draftConflict, recovery, change, save, recover, discard, keepCopy } = useNoteEditor(props.workspace)
const pane = useTemplateRef<HTMLElement>('pane')
const editor = useTemplateRef('editor')
const compact = ref(true)
const layoutReady = ref(false)
const drawerOpen = ref(false)
const directoryId = useId()
const directoryVisible = computed(() => compact.value ? drawerOpen.value : directoryOpen.value)
const directoryToggleLabel = computed(() => directoryVisible.value ? t('notes.hideDirectory') : t('notes.showDirectory'))
const reading = ref(false)
const sourceMode = ref(false)
const trashOpen = ref(false)
const draftsOpen = ref(false)
const looseDrafts = ref<NotesDraft[]>([])
const wantsFocus = ref(false)
const busy = ref(false)
const notice = ref('')
const actionError = ref('')
const action = ref<'folder' | 'rename' | 'move' | 'import' | 'restore'>()
const target = ref<NotesEntry>()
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
  } finally { busy.value = false }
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
const currentDocument = computed(() => !loading.value && !error.value && current.value?.kind === 'document' ? current.value : undefined)
const ownsBodyState = computed(() => currentDocument.value?.id === bodyOwner.value)
const pendingBody = computed(() => !!currentDocument.value && (!ownsBodyState.value || loadingBody.value))
const showBodyLoading = ref(false)
watch(() => pendingBody.value ? currentDocument.value?.id : undefined, (id, _, onCleanup) => {
  showBodyLoading.value = false
  if (!id) return
  const timer = setTimeout(() => { showBodyLoading.value = true }, 150)
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })
const activeFolder = computed(() => current.value?.kind === 'folder' ? current.value : undefined)
const folderChildren = computed(() => live.value.filter(item => item.parentId === destination.value)
  .sort((a, b) => a.kind === b.kind ? a.title.localeCompare(b.title, 'zh-CN') : a.kind === 'folder' ? -1 : 1))
const menu = computed(() => [
  ...(current.value ? [{ id: 'rename', label: t('notes.rename'), icon: ZhijianIcons.PencilIcon }, { id: 'move', label: t('notes.move'), icon: FolderOpenIcon },
    ...(current.value.kind === 'document' ? [
      { id: 'read', label: reading.value ? t('notes.backToEdit') : t('notes.readMode'), icon: EyeIcon, disabled: !documentReady.value },
      ...(sealed.value ? [
        { id: 'change', label: t('notes.changePassword'), icon: ZhijianIcons.PencilIcon, disabled: !documentReady.value },
        { id: 'remove', label: t('notes.removePassword'), icon: ZhijianIcons.ShieldCheckIcon, disabled: !documentReady.value },
      ] : [{ id: 'set', label: t('notes.encrypt'), icon: ZhijianIcons.ShieldCheckIcon, disabled: !documentReady.value }]),
      { id: 'export', label: t('notes.exportMarkdown'), icon: DownloadIcon, disabled: !documentReady.value },
    ] : []),
    { id: 'delete', label: t('notes.trashAction'), icon: ArchiveIcon }] : []),
  { id: 'import', label: t('notes.importMarkdown'), icon: UploadIcon }, { id: 'backup', label: t('notes.backup'), icon: DownloadIcon },
  { id: 'restore', label: t('notes.restoreBackup'), icon: UploadIcon }, { id: 'trash', label: t('notes.trash'), icon: ArchiveIcon },
  { id: 'drafts', label: t('notes.drafts'), icon: FileTextIcon },
  ...(sync.session.value ? [{ id: 'sync', label: conflict.value ? t('notes.resolveSync') : t('notes.syncNow'), icon: RefreshIcon }] : []),
])
const folderChoices = computed(() => {
  const item = target.value
  const excluded = new Set(item ? [item.id, ...descendants(library.value.entries, item.id).map(child => child.id)] : [])
  return [{ value: '', label: t('notes.root') }, ...live.value.filter(node => node.kind === 'folder' && !excluded.has(node.id))
    .map(node => ({ value: node.id, label: props.workspace.paths(node.id).map(parent => parent.title).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))]
})
const actionTitleKeys = { folder: 'notes.newFolder', rename: 'notes.rename', move: 'notes.moveToFolder', import: 'notes.importMarkdown', restore: 'notes.restoreBackup' } as const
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

watch(conflict, value => { if (value) syncOpen.value = true })
onMounted(() => {
  if (conflict.value) syncOpen.value = true
  if (!pane.value) return
  compact.value = pane.value.getBoundingClientRect().width < 700
  let initialLayoutObserved = false
  resize = new ResizeObserver(([entry]) => {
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
        layoutReadyFrame = requestAnimationFrame(() => { layoutReady.value = true })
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
  editor.value?.focus()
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
  try { await run() }
  catch (cause) {
    if (inDialog) actionError.value = errorText(cause)
    else notice.value = errorText(cause)
  } finally { busy.value = false }
}

function untitled() {
  const titles = new Set(folderChildren.value.map(item => item.title))
  let title = t('notes.untitled')
  for (let index = 2; titles.has(title); index++) title = t('notes.untitledNumber', { number: index })
  return title
}

async function createDocument() {
  if (documentReady.value && !await save()) return
  await props.workspace.create('document', untitled(), destination.value)
  reading.value = false
  wantsFocus.value = true
}

async function createFromDirectory(kind: 'document' | 'folder') {
  if (drawerOpen.value) {
    drawerOpen.value = false
    await nextTick()
  }
  if (kind === 'folder') showAction('folder')
  else await perform(createDocument)
}

function toggleDirectory() {
  if (compact.value) drawerOpen.value = !drawerOpen.value
  else directoryOpen.value = !directoryOpen.value
}

function navigatePath(id: string) {
  const folder = path.value.find(item => item.id === id)
  if (folder) props.workspace.show(folder)
  else selected.value = ''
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

function showAction(kind: NonNullable<typeof action.value>) {
  target.value = current.value
  value.value = kind === 'rename' ? target.value?.title ?? '' : kind === 'move' ? target.value?.parentId ?? '' : ''
  file.value = null
  actionError.value = ''
  action.value = kind
}

async function submitAction() {
  await perform(async () => {
    const item = target.value
    if (action.value === 'folder') await props.workspace.create('folder', value.value, destination.value)
    if (action.value === 'rename' && item) {
      const latest = props.workspace.byId.value.get(item.id)
      if (!latest || latest.title !== item.title) throw new Error(t('notes.renamedElsewhere'))
      await props.workspace.change(latest, { title: value.value })
    }
    if (action.value === 'move' && item) {
      const latest = props.workspace.byId.value.get(item.id)
      if (!latest || latest.parentId !== item.parentId) throw new Error(t('notes.movedElsewhere'))
      await props.workspace.change(latest, { parentId: value.value || null })
      if (value.value) {
        const parent = props.workspace.byId.value.get(value.value)
        if (parent) props.workspace.expanded.value = [...new Set([...props.workspace.expanded.value, ...props.workspace.paths(parent.id).map(folder => folder.id)])]
      }
    }
    if (action.value === 'import') {
      const source = file.value
      if (!source || !/\.(md|markdown)$/i.test(source.name)) throw new Error(t('notes.chooseMarkdown'))
      if (source.size > maxBodyBytes) throw new Error(t('notes.markdownTooLarge'))
      const markdown = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await source.arrayBuffer())
      const title = source.name.replace(/\.(md|markdown)$/i, '').trim().slice(0, 80) || t('notes.untitled')
      await props.workspace.create('document', title, destination.value, markdown)
      reading.value = false
    }
    if (action.value === 'restore') {
      const source = file.value
      if (!source) throw new Error(t('notes.chooseBackup'))
      if (source.size > maxBackupBytes) throw new Error(t('notes.backupTooLarge'))
      if (documentReady.value && !await save()) throw new Error(t('notes.saveOrExportFirst'))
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

function selectMenu(id: string) {
  if (id === 'delete' && current.value) {
    actionError.value = ''
    deleting.value = { item: current.value, permanent: false }
  } else if (id === 'trash') trashOpen.value = true
  else if (id === 'read') {
    if (reading.value) resumeEditing()
    else reading.value = true
  }
  else if (id === 'export') {
    if (sealed.value) exportOpen.value = true
    else if (documentReady.value) exportMarkdown()
  }
  else if (id === 'set' || id === 'change' || id === 'remove') passwordDialog.value = id
  else if (id === 'backup') void perform(async () => {
    if (documentReady.value && !await save()) throw new Error(t('notes.saveOrExportFirst'))
    await props.workspace.exportBackup()
  })
  else if (id === 'drafts') void perform(async () => { looseDrafts.value = await props.workspace.drafts(); draftsOpen.value = true })
  else if (id === 'sync') {
    if (conflict.value) syncOpen.value = true
    else if (syncStatus.value !== 'syncing') void sync.sync()
  }
  else if (id === 'rename' || id === 'move' || id === 'import' || id === 'restore') showAction(id)
}

async function remove() {
  const removal = deleting.value
  if (!removal) return
  await perform(async () => {
    if (documentReady.value && !await save()) throw new Error(t('notes.saveOrExportFirst'))
    const item = props.workspace.byId.value.get(removal.item.id)
    if (!item) throw new Error(t('notes.nodeGone'))
    if (removal.permanent) {
      if (item.deletedAt === null) throw new Error(t('notes.nodeRestored'))
      await props.workspace.removeForever(item)
    } else {
      await props.workspace.change(item, { deletedAt: Date.now() })
      selected.value = item.parentId ?? ''
    }
    deleting.value = undefined
  }, true)
}

async function recoverCopy(draft: NotesDraft) {
  await perform(async () => {
    await props.workspace.create('document', titleWithSuffix(draft.title, t('notes.draftSuffix')), destination.value, draft.markdown)
    await discardDraft(draft.id)
    props.workspace.volatileDrafts.delete(draft.id)
    looseDrafts.value = looseDrafts.value.filter(item => item.id !== draft.id)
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
</script>

<template>
  <section ref="pane" class="notes-page" :aria-label="t('notes.workspace')" @keydown="keyboard">
    <PageHeading class="notes-heading" :title="currentDocument?.title ?? t('notes.heading')" :description="t('notes.description')">
      <template v-if="currentDocument" #description>
        <NotesBreadcrumb :folders="path" @navigate="navigatePath" />
      </template>
      <template #actions>
        <div class="document-actions" :class="{ 'is-placeholder': !currentDocument }" :inert="!currentDocument">
          <IconButton v-if="sealed && documentReady" v-tooltip:bottom="t('notes.lock')" :label="t('notes.lock')"
            :icon="ZhijianIcons.ShieldCheckIcon" size="sm" variant="secondary" @click="lock" />
          <Button v-if="reading" size="sm" variant="secondary" :disabled="!documentReady" @click="resumeEditing">{{ t('notes.backToEdit') }}</Button>
          <IconButton v-else v-tooltip:bottom="t('notes.source')" class="source-toggle" :icon="ZhijianIcons.CodeIcon" :label="t('notes.source')"
            size="sm" variant="secondary" :disabled="!documentReady" :aria-pressed="sourceMode" @click="sourceMode = !sourceMode" />
          <IconButton :icon="ZhijianIcons.PencilIcon" :label="t('notes.renameDoc')" size="sm" variant="secondary" @click="showAction('rename')" />
        </div>
        <ActionMenu :label="t('notes.actions')" :items="menu" :disabled="busy || loading" @select="selectMenu">
          <template #default="{ triggerAttrs, openMenu }">
            <IconButton v-bind="triggerAttrs" :icon="ZhijianIcons.MoreHorizontalIcon" :label="t('notes.actions')" size="sm"
              variant="secondary" :disabled="busy || loading" @click="openMenu" />
          </template>
        </ActionMenu>
        <IconButton v-tooltip:bottom="directoryToggleLabel" class="directory-toggle" :icon="ZhijianIcons.SidebarToggleIcon"
          :label="directoryToggleLabel" size="sm" variant="secondary" :aria-expanded="directoryVisible"
          :aria-controls="directoryId" :aria-haspopup="compact ? 'dialog' : undefined" @click="toggleDirectory" />
      </template>
    </PageHeading>
    <InlineNotice v-if="notice || (syncMessage && syncStatus === 'offline')" tone="warning" role="status">{{ notice || syncMessage }}</InlineNotice>
    <InlineNotice v-if="workspace.volatileDrafts.size" tone="warning" role="alert">{{ t('notes.volatileDraft') }}</InlineNotice>
    <div class="notes-layout" :class="{ 'is-wide': !compact, 'has-directory': !compact && directoryOpen, 'is-layout-ready': layoutReady }">
      <div class="notes-content">
        <SurfacePanel as="section" variant="raised" corners="all" class="notes-surface"
          :class="currentDocument ? 'writing-surface' : 'folder-page'"
          :aria-label="currentDocument ? t('notes.documentContent') : t('notes.folderContent')">
          <LoadingState v-if="loading" class="notes-surface-status" :label="t('notes.loading')" />
          <InlineNotice v-else-if="error" tone="warning" role="alert">
            {{ error }}
            <template #actions><Button size="sm" @click="workspace.refresh()">{{ t('common.reload') }}</Button></template>
          </InlineNotice>
          <template v-else-if="currentDocument">
            <div v-if="ownsBodyState && (bodyError || recovery.length)" class="note-body-notices">
              <InlineNotice v-if="bodyError" tone="warning" role="alert">
                {{ bodyError }}
                <template #actions>
                  <Button v-if="documentReady" size="sm" @click="save()">{{ t('notes.retrySave') }}</Button>
                  <Button v-if="documentReady && draftConflict" size="sm" @click="perform(keepCopy)">{{ t('notes.keepCopy') }}</Button>
                  <Button v-if="documentReady" size="sm" @click="selectMenu('export')">{{ t('notes.exportCurrent') }}</Button>
                </template>
              </InlineNotice>
              <InlineNotice v-for="draft in recovery" :key="draft.id" tone="warning">
                {{ t('notes.recoverableDraft', { date: new Date(draft.updatedAt).toLocaleString(activeLocale) }) }}
                <template #actions>
                  <Button size="sm" @click="recoverAndEdit(draft)">{{ t('notes.recoverDraft') }}</Button>
                  <Button v-if="!isEncrypted(draft.markdown)" size="sm" variant="ghost" @click="exportMarkdown(draft.markdown, draft.title)">{{ t('notes.exportDraft') }}</Button>
                  <Button size="sm" variant="ghost" @click="perform(() => discard(draft))">{{ t('notes.clearDraft') }}</Button>
                </template>
              </InlineNotice>
            </div>
            <p v-if="pendingBody && showBodyLoading" class="notes-surface-status" role="status">{{ t('notes.loadingBody') }}</p>
            <div v-if="ownsBodyState && sealed && !documentReady && !pendingBody" class="locked-note">
              <NotePasswordForm :key="currentDocument.hash + protectionScope.kind" mode="unlock" :sealed="sealed" :scope="protectionScope.kind" :duration="defaultDuration(sealed)" :apply="unlockNote" />
            </div>
            <template v-if="documentReady">
              <section v-show="!reading" class="write-panel" :aria-label="t('notes.editorRegion')">
                <MarkdownEditor :key="openedId" ref="editor" :source="body" :source-mode="sourceMode" @change="change" />
              </section>
              <section v-if="reading" class="preview-panel" :aria-label="t('notes.readingRegion')">
                <p v-if="previewTooLarge" class="empty-preview">{{ t('notes.bodyTooLarge') }}</p>
                <MarkdownDocument v-else-if="body.trim()" class="note-reading" :source="body" :task-labels="taskLabels"
                  :handle-links="!!openExternal" @open-link="openLink" />
                <p v-else class="empty-preview">{{ t('notes.emptyBody') }}</p>
              </section>
            </template>
          </template>
          <template v-else>
            <header>
              <div class="folder-title">
                <component :is="activeFolder ? FolderOpenIcon : FileTextIcon" class="zj-icon" aria-hidden="true" />
                <h2>{{ activeFolder?.title ?? t('notes.root') }}</h2>
              </div>
              <Button v-if="folderChildren.length" size="sm" variant="primary" :disabled="busy" @click="perform(createDocument)">
                <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>{{ t('notes.newDoc') }}
              </Button>
            </header>
            <ul v-if="folderChildren.length" class="folder-children">
              <li v-for="item in folderChildren" :key="item.id">
                <button type="button" @click="workspace.show(item)">
                  <component :is="item.kind === 'folder' ? FolderOpenIcon : FileTextIcon" class="zj-icon" aria-hidden="true" />{{ item.title }}
                </button>
              </li>
            </ul>
            <EmptyState v-else class="folder-empty" :title="tree.length ? t('notes.emptyFolder') : t('notes.emptyLibrary')">
              <template #icon><ZhijianIcons.BookOpenIcon class="zj-icon" aria-hidden="true" /></template>
              <template #actions>
                <Button size="sm" variant="primary" :disabled="busy" @click="perform(createDocument)">
                  <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>{{ t('notes.newDoc') }}
                </Button>
                <Button size="sm" variant="ghost" :disabled="busy" @click="showAction('folder')">{{ t('notes.newFolder') }}</Button>
              </template>
            </EmptyState>
          </template>
        </SurfacePanel>
      </div>
      <div v-if="!compact" class="notes-directory-track" :inert="!directoryOpen" :aria-hidden="!directoryOpen">
        <SurfacePanel :id="directoryId" class="notes-directory" role="complementary" :aria-label="t('notes.directoryPanel')">
          <NotesLibrary :workspace="workspace" @create="createFromDirectory" />
        </SurfacePanel>
      </div>
    </div>

    <Dialog :close-label="t('common.closeDialog')" v-if="compact" :id="directoryId" v-model:open="drawerOpen" :title="t('notes.directory')" size="sm" class="notes-directory-drawer">
      <NotesLibrary in-drawer :workspace="workspace" @navigate="drawerOpen = false" @create="createFromDirectory" />
    </Dialog>
    <Dialog v-if="passwordDialog && documentReady" :open="true" :title="t(passwordTitles[passwordDialog])" size="sm"
      :close-label="t('common.closeDialog')" :dismissible="!busy" @update:open="open => { if (!open) passwordDialog = undefined }">
      <NotePasswordForm :mode="passwordDialog" :sealed="sealed" :scope="protectionScope.kind" :recovered="recovered" :duration="defaultDuration(sealed)" :apply="applyPassword" @cancel="passwordDialog = undefined" />
    </Dialog>
    <ConfirmDialog v-if="exportOpen && documentReady" v-model:open="exportOpen" :title="t('notes.exportMarkdown')"
      :description="t('notes.plainExport')" :confirm-label="t('common.export')" :cancel-label="t('common.cancel')" :close-label="t('common.closeDialog')"
      @confirm="exportMarkdown(); exportOpen = false" />
    <Dialog :close-label="t('common.closeDialog')" v-if="action" :open="true" :title="t(actionTitleKeys[action])" size="sm" :dismissible="!busy"
      @update:open="open => { if (!open) action = undefined }">
      <form class="notes-form" @submit.prevent="submitAction">
        <TextField v-if="action === 'folder' || action === 'rename'" v-model="value" :label="t('notes.name')" maxlength="80" required autofocus />
        <SelectField v-else-if="action === 'move'" v-model="value" :label="t('notes.targetFolder')" :options="folderChoices" />
        <template v-else>
          <p v-if="action === 'restore'">{{ t('notes.restoreWarning') }}</p>
          <FileField v-model="file" :label="t('common.chooseFile')" :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')"
            :clear-label="t('common.clear')" :clear-aria-label="t('common.clearField', { label: t('common.chooseFile') })" :accept="action === 'import' ? '.md,.markdown' : '.json'" :disabled="busy" />
        </template>
        <InlineNotice v-if="actionError" tone="warning" role="alert">{{ actionError }}</InlineNotice>
        <div class="form-actions">
          <Button size="sm" :disabled="busy" @click="action = undefined">{{ t('common.cancel') }}</Button>
          <Button type="submit" size="sm" variant="primary" :disabled="busy">{{ action === 'restore' ? t('notes.replaceLibrary') : t('common.confirm') }}</Button>
        </div>
      </form>
    </Dialog>
    <Dialog :close-label="t('common.closeDialog')" v-model:open="trashOpen" :title="t('notes.trashDialog')" :dismissible="!busy">
      <ul v-if="trash.length" class="recovery-list">
        <li v-for="item in trash" :key="item.id">
          <span>{{ item.title }}</span>
          <Button size="sm" :disabled="busy" @click="perform(() => workspace.restore(item), true)">{{ t('common.restore') }}</Button>
          <Button size="sm" variant="ghost" :disabled="busy" @click="actionError = ''; deleting = { item, permanent: true }">{{ t('notes.permanentDelete') }}</Button>
        </li>
      </ul>
      <EmptyState v-else :title="t('notes.emptyTrash')" />
      <InlineNotice v-if="actionError && !deleting" tone="warning" role="alert">{{ actionError }}</InlineNotice>
    </Dialog>
    <ConfirmDialog :close-label="t('common.closeDialog')" :cancel-label="t('common.cancel')" v-if="deleting" :open="true" :title="deleting.permanent ? t('notes.permanentDelete') : t('notes.trashAction')" :description="deleteDescription"
      :confirm-label="deleting.permanent ? t('notes.permanentDelete') : t('notes.trashAction')" :error="actionError" :busy="busy"
      @update:open="open => { if (!open) deleting = undefined }" @confirm="remove" />
    <Dialog :close-label="t('common.closeDialog')" v-model:open="draftsOpen" :title="t('notes.drafts')" :dismissible="!busy">
      <ul v-if="looseDrafts.length" class="recovery-list">
        <li v-for="draft in looseDrafts" :key="draft.id">
          <span>{{ draft.title }}{{ isEncrypted(draft.markdown) ? ' · ' + t('notes.encrypted') : '' }}</span>
          <Button size="sm" :disabled="busy" @click="recoverCopy(draft)">{{ t('notes.restoreCopy') }}</Button>
          <Button v-if="!isEncrypted(draft.markdown)" size="sm" variant="ghost" @click="exportMarkdown(draft.markdown, draft.title)">{{ t('common.export') }}</Button>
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
  --directory-width: clamp(13rem, 26cqi, 16rem);
  --directory-gap: 16px;
  --notes-paper-rule: var(--zj-border);
  --notes-paper-inset: clamp(18px, 4cqi, 38px);
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  min-inline-size: 0;
  min-block-size: 0;
  container-type: inline-size;
}
.notes-heading { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; }
.notes-heading :deep(.heading-copy) { display: flex; align-items: center; gap: var(--zj-heading-gap, 8px); align-self: center; }
.notes-heading :deep(.heading-title) {
  min-inline-size: 0; max-inline-size: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.notes-heading :deep(.heading-description) { flex: 1; min-inline-size: 0; max-inline-size: none; margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.notes-heading :deep(.heading-actions), .document-actions { display: flex; flex-wrap: nowrap; gap: 8px; }
.document-actions.is-placeholder { visibility: hidden; }
@container (width < 35rem) {
  .notes-heading :deep(.heading-copy) { display: grid; grid-template-rows: 22.5px 18px; gap: 2px; }
  .notes-heading :deep(.heading-title) { max-inline-size: 100%; }
}
.folder-page header, .folder-title, .form-actions {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; min-inline-size: 0;
}
.folder-page header { justify-content: space-between; }
.source-toggle[aria-pressed='true'] { --zj-button-secondary-shadow: var(--zj-inset-shadow); }
.directory-toggle[aria-expanded='true'] :deep(.zj-icon) { scale: -1 1; }
.notes-layout {
  display: grid;
  flex: 1;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr) 0px;
  min-inline-size: 0;
  min-block-size: 8rem;
}
.notes-layout.has-directory { grid-template-columns: minmax(0, 1fr) calc(var(--directory-width) + var(--directory-gap)); }
.notes-content { display: flex; flex-direction: column; min-inline-size: 0; min-block-size: 0; }
.notes-directory-track {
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
.notes-directory-track[inert] { opacity: 0; }
.notes-directory-drawer.zj-dialog {
  inline-size: min(22rem, calc(100% - 24px));
  block-size: calc(100% - 24px);
  max-block-size: none;
  margin-block: 12px;
  margin-inline: auto 12px;
}
.notes-directory-drawer :deep(.zj-dialog-frame) { block-size: 100%; max-block-size: 100%; }
.notes-directory-drawer :deep(.zj-dialog-body) { flex: 1; padding: 0; overflow: hidden; }
.folder-title h2 { margin: 0; font-size: var(--zj-text-heading, 18px); overflow-wrap: anywhere; }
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
.note-body-notices { display: grid; gap: 8px; grid-row: 1; max-block-size: 8rem; overflow: auto; padding: 12px var(--notes-gutter); }
.notes-surface-status { align-self: start; margin: 0; color: var(--zj-ui-muted); }
.writing-surface .notes-surface-status { grid-row: 2; padding: var(--notes-paper-padding); font-size: var(--zj-text-caption, 12px); }
.locked-note { display: flex; grid-row: 2; overflow: auto; padding: 18px; }
.write-panel, .preview-panel { grid-row: 2; display: grid; min-inline-size: 0; min-block-size: 0; }
.write-panel { grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
.preview-panel { grid-template-columns: minmax(0, 1fr); overflow: auto; }
.note-reading { --md-padding: var(--notes-paper-padding); }
.empty-preview { margin: 16px; color: var(--zj-muted); font-size: var(--zj-text-control, 13px); }
.folder-page { --zj-panel-padding: 16px var(--notes-paper-inset); grid-template-rows: auto minmax(0, 1fr); overflow: auto; gap: 12px; }
.folder-page header { border-block-end: 1px solid var(--notes-paper-rule); padding-block-end: 12px; }
.folder-empty { align-self: center; justify-self: center; padding-block: 12px; }
.folder-empty :deep(.empty-icon) { margin-bottom: 12px; color: var(--zj-focus); }
.folder-empty :deep(.empty-title) { color: var(--zj-ink); font-size: var(--zj-text-section, 15px); }
.folder-children { align-content: start; }
.folder-children, .recovery-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.folder-children button { display: flex; align-items: center; gap: 8px; inline-size: 100%; background: transparent; border: 0; border-radius: 6px; padding: 7px; text-align: start; overflow-wrap: anywhere; }
.folder-children button:hover { background: var(--zj-control-track); }
.notes-form { display: grid; gap: 12px; }
.notes-form p { margin: 0; }
.form-actions { justify-content: flex-end; }
.recovery-list li { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; border-block-end: 1px solid var(--zj-border); padding-block: 5px; }
.recovery-list li span { flex: 1 1 8rem; min-width: 0; overflow-wrap: anywhere; }

@media (prefers-reduced-motion: no-preference) {
  .notes-layout.is-layout-ready.is-wide { transition: grid-template-columns var(--zj-motion-enter) var(--zj-motion-ease); }
  .notes-layout.is-layout-ready .notes-directory-track { transition: opacity var(--zj-motion-enter) var(--zj-motion-ease); }
  @supports (transition-behavior: allow-discrete) {
    .notes-directory-drawer {
      opacity: 0;
      translate: 24px 0;
      transition: opacity var(--zj-motion-enter) var(--zj-motion-ease), translate var(--zj-motion-enter) var(--zj-motion-ease),
        display var(--zj-motion-enter) allow-discrete, overlay var(--zj-motion-enter) allow-discrete;
    }
    .notes-directory-drawer:not([open]) { pointer-events: none; }
    .notes-directory-drawer[open] { opacity: 1; translate: 0; }
    @starting-style { .notes-directory-drawer[open] { opacity: 0; translate: 24px 0; } }
  }
}
</style>
