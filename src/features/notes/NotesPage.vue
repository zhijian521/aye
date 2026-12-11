<script setup lang="ts">
import { ArchiveIcon, DownloadIcon, EyeIcon, FileTextIcon, FolderOpenIcon, PlusIcon, RefreshIcon, UploadIcon } from '../../ui/icons'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import type { NotesEntry } from '../../contracts/notes'
import { ActionMenu, Button, ConfirmDialog, Dialog, EmptyState, FileField, IconButton, InlineNotice, LoadingState,
  PageHeading, SelectField, SurfacePanel, TextField, ZhijianIcons, vTooltip } from '../../ui'
import NotesBreadcrumb from './NotesBreadcrumb.vue'
import NotesLibrary from './NotesLibrary.vue'
import NotesSyncDialog from './NotesSyncDialog.vue'
import { descendants, maxBackupBytes, maxBodyBytes } from './notes-data'
import { downloadNotesFile } from './notes-workspace'
import type { NotesWorkspace } from './notes-workspace'
import { renderMarkdown } from './markdown'
import { discardDraft, readDrafts } from './notes-storage'
import type { NotesDraft } from './notes-storage'
import { useNoteEditor } from './use-note-editor'

const props = defineProps<{ workspace: NotesWorkspace; openExternal?: (url: string) => Promise<void> }>()
const syncOpen = defineModel<boolean>('syncOpen', { required: true })
const MarkdownEditor = defineAsyncComponent(() => import('./MarkdownEditor.vue'))
const { current, selected, live, tree, loading, error, directoryOpen, destination, library, trash, sync } = props.workspace
const { status: syncStatus, message: syncMessage, conflict } = sync
const { body, openedId, bodyOwner, bodyError, loadingBody, draftConflict, recovery, change, save, recover, discard, keepCopy } = useNoteEditor(props.workspace)
const pane = useTemplateRef<HTMLElement>('pane')
const editor = useTemplateRef('editor')
const compact = ref(true)
const layoutReady = ref(false)
const drawerOpen = ref(false)
const directoryId = useId()
const directoryVisible = computed(() => compact.value ? drawerOpen.value : directoryOpen.value)
const directoryToggleLabel = computed(() => directoryVisible.value ? '收起目录' : '展开目录')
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
  ...(current.value ? [{ id: 'rename', label: '重命名', icon: ZhijianIcons.PencilIcon }, { id: 'move', label: '移动到…', icon: FolderOpenIcon },
    ...(current.value.kind === 'document' ? [
      { id: 'read', label: reading.value ? '继续编辑' : '阅读模式', icon: EyeIcon, disabled: !documentReady.value },
      { id: 'export', label: '导出 Markdown', icon: DownloadIcon, disabled: !documentReady.value },
    ] : []),
    { id: 'delete', label: '移入回收站', icon: ArchiveIcon }] : []),
  { id: 'import', label: '导入 Markdown', icon: UploadIcon }, { id: 'backup', label: '导出整库备份', icon: DownloadIcon },
  { id: 'restore', label: '从备份恢复', icon: UploadIcon }, { id: 'trash', label: '回收站', icon: ArchiveIcon },
  { id: 'drafts', label: '本机草稿', icon: FileTextIcon },
  ...(sync.session.value ? [{ id: 'sync', label: conflict.value ? '处理同步冲突' : '立即同步笔记', icon: RefreshIcon }] : []),
])
const folderChoices = computed(() => {
  const item = target.value
  const excluded = new Set(item ? [item.id, ...descendants(library.value.entries, item.id).map(child => child.id)] : [])
  return [{ value: '', label: '根目录' }, ...live.value.filter(node => node.kind === 'folder' && !excluded.has(node.id))
    .map(node => ({ value: node.id, label: props.workspace.paths(node.id).map(parent => parent.title).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))]
})
const descriptions = { folder: '新建文件夹', rename: '重命名', move: '移动到文件夹', import: '导入 Markdown', restore: '从备份恢复' }
const previewTooLarge = computed(() => reading.value && new TextEncoder().encode(body.value).length > maxBodyBytes)
const rendered = computed(() => reading.value && !previewTooLarge.value ? renderMarkdown(body.value) : '')
const deleteDescription = computed(() => {
  if (!deleting.value) return ''
  const { item, permanent } = deleting.value
  const count = descendants(library.value.entries, item.id).length
  return `「${item.title}」${count ? `及其中的 ${count} 个文件夹或文档` : ''}${permanent ? '将永久删除。' : '将移入回收站，可稍后恢复。'}`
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
  return cause instanceof Error ? cause.message : '操作失败，请重试。'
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
  let title = '无标题'
  for (let index = 2; titles.has(title); index++) title = `无标题 ${index}`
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
      if (!latest || latest.title !== item.title) throw new Error('名称已在另一窗口修改，请重新打开。')
      await props.workspace.change(latest, { title: value.value })
    }
    if (action.value === 'move' && item) {
      const latest = props.workspace.byId.value.get(item.id)
      if (!latest || latest.parentId !== item.parentId) throw new Error('文件夹位置已修改，请重新打开。')
      await props.workspace.change(latest, { parentId: value.value || null })
      if (value.value) {
        const parent = props.workspace.byId.value.get(value.value)
        if (parent) props.workspace.expanded.value = [...new Set([...props.workspace.expanded.value, ...props.workspace.paths(parent.id).map(folder => folder.id)])]
      }
    }
    if (action.value === 'import') {
      const source = file.value
      if (!source || !/\.(md|markdown)$/i.test(source.name)) throw new Error('请选择 Markdown 文件。')
      if (source.size > maxBodyBytes) throw new Error('单篇 Markdown 超过 96 KiB。')
      const markdown = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await source.arrayBuffer())
      const title = source.name.replace(/\.(md|markdown)$/i, '').trim().slice(0, 80) || '无标题'
      await props.workspace.create('document', title, destination.value, markdown)
      reading.value = false
    }
    if (action.value === 'restore') {
      const source = file.value
      if (!source) throw new Error('请选择笔记备份文件。')
      if (source.size > maxBackupBytes) throw new Error('备份文件过大。')
      if (documentReady.value && !await save()) throw new Error('请先保存或导出当前草稿。')
      await props.workspace.restoreBackup(source)
      selected.value = ''
    }
    action.value = undefined
  }, true)
}

function exportMarkdown(markdown = body.value, title = current.value?.title ?? '无标题') {
  const safeName = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '')
  downloadNotesFile((safeName || '无标题') + '.md', markdown, 'text/markdown;charset=utf-8')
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
  else if (id === 'export') exportMarkdown()
  else if (id === 'backup') void perform(async () => {
    if (documentReady.value && !await save()) throw new Error('请先保存或导出当前草稿。')
    await props.workspace.exportBackup()
  })
  else if (id === 'drafts') void perform(async () => { looseDrafts.value = await readDrafts(); draftsOpen.value = true })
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
    if (documentReady.value && !await save()) throw new Error('请先保存或导出当前草稿。')
    const item = props.workspace.byId.value.get(removal.item.id)
    if (!item) throw new Error('节点已删除，请重新读取目录。')
    if (removal.permanent) {
      if (item.deletedAt === null) throw new Error('节点已从回收站恢复。')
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
    await props.workspace.create('document', draft.title.slice(0, 74) + '（草稿）', destination.value, draft.markdown)
    await discardDraft(draft.id)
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

async function openLink(event: MouseEvent) {
  if (!props.openExternal || !(event.target instanceof Element)) return
  const link = event.target.closest('a')
  if (!link) return
  event.preventDefault()
  await perform(() => props.openExternal!(link.href))
}
</script>

<template>
  <section ref="pane" class="notes-page" aria-label="笔记工作区" @keydown="keyboard">
    <PageHeading class="notes-heading" :title="currentDocument?.title ?? '笔记文档'" description="新建、整理和编辑 Markdown 文档。">
      <template v-if="currentDocument" #description>
        <NotesBreadcrumb :folders="path" @navigate="navigatePath" />
      </template>
      <template #actions>
        <div class="document-actions" :class="{ 'is-placeholder': !currentDocument }" :inert="!currentDocument">
          <Button v-if="reading" size="sm" variant="secondary" :disabled="!documentReady" @click="resumeEditing">继续编辑</Button>
          <IconButton v-else v-tooltip:bottom="'源码'" class="source-toggle" :icon="ZhijianIcons.CodeIcon" label="源码"
            size="sm" variant="secondary" :aria-pressed="sourceMode" @click="sourceMode = !sourceMode" />
          <IconButton :icon="ZhijianIcons.PencilIcon" label="重命名文档" size="sm" variant="secondary" @click="showAction('rename')" />
        </div>
        <ActionMenu label="笔记操作" :items="menu" :disabled="busy || loading" @select="selectMenu">
          <template #default="{ triggerAttrs, openMenu }">
            <IconButton v-bind="triggerAttrs" :icon="ZhijianIcons.MoreHorizontalIcon" label="笔记操作" size="sm"
              variant="secondary" :disabled="busy || loading" @click="openMenu" />
          </template>
        </ActionMenu>
        <IconButton v-tooltip:bottom="directoryToggleLabel" class="directory-toggle" :icon="ZhijianIcons.SidebarToggleIcon"
          :label="directoryToggleLabel" size="sm" variant="secondary" :aria-expanded="directoryVisible"
          :aria-controls="directoryId" :aria-haspopup="compact ? 'dialog' : undefined" @click="toggleDirectory" />
      </template>
    </PageHeading>
    <InlineNotice v-if="notice || (syncMessage && syncStatus === 'offline')" tone="warning" role="status">{{ notice || syncMessage }}</InlineNotice>
    <div class="notes-layout" :class="{ 'is-wide': !compact, 'has-directory': !compact && directoryOpen, 'is-layout-ready': layoutReady }">
      <div class="notes-content">
        <SurfacePanel as="section" variant="raised" corners="all" class="notes-surface"
          :class="currentDocument ? 'writing-surface' : 'folder-page'"
          :aria-label="currentDocument ? '文档内容' : '文件夹内容'">
          <LoadingState v-if="loading" class="notes-surface-status" label="正在读取本机笔记…" />
          <InlineNotice v-else-if="error" tone="warning" role="alert">
            {{ error }}
            <template #actions><Button size="sm" @click="workspace.refresh()">重新读取</Button></template>
          </InlineNotice>
          <template v-else-if="currentDocument">
            <div v-if="ownsBodyState && (bodyError || recovery.length)" class="note-body-notices">
              <InlineNotice v-if="bodyError" tone="warning" role="alert">
                {{ bodyError }}
                <template #actions>
                  <Button v-if="documentReady" size="sm" @click="save()">重试保存</Button>
                  <Button v-if="documentReady && draftConflict" size="sm" @click="perform(keepCopy)">另存副本</Button>
                  <Button v-if="documentReady" size="sm" @click="exportMarkdown()">导出当前内容</Button>
                </template>
              </InlineNotice>
              <InlineNotice v-for="draft in recovery" :key="draft.id" tone="warning">
                发现可恢复的本机草稿 · {{ new Date(draft.updatedAt).toLocaleString('zh-CN') }}
                <template #actions>
                  <Button size="sm" @click="recoverAndEdit(draft)">恢复草稿</Button>
                  <Button size="sm" variant="ghost" @click="exportMarkdown(draft.markdown, draft.title)">导出草稿</Button>
                  <Button size="sm" variant="ghost" @click="perform(() => discard(draft))">清除此草稿</Button>
                </template>
              </InlineNotice>
            </div>
            <p v-if="pendingBody && showBodyLoading" class="notes-surface-status" role="status">正在读取正文…</p>
            <template v-if="documentReady">
              <section v-show="!reading" class="write-panel" aria-label="Markdown 编辑">
                <MarkdownEditor :key="openedId" ref="editor" :source="body" :source-mode="sourceMode" @change="change" />
              </section>
              <section v-if="reading" class="preview-panel" aria-label="Markdown 阅读">
                <p v-if="previewTooLarge" class="empty-preview">正文超过 96 KiB。可在编辑区继续整理或导出当前内容。</p>
                <article v-else-if="body.trim()" class="note-reading" @click="openLink" v-html="rendered" />
                <p v-else class="empty-preview">还没有正文</p>
              </section>
            </template>
          </template>
          <template v-else>
            <header>
              <div class="folder-title">
                <component :is="activeFolder ? FolderOpenIcon : FileTextIcon" class="zj-icon" aria-hidden="true" />
                <h2>{{ activeFolder?.title ?? '根目录' }}</h2>
              </div>
              <Button v-if="folderChildren.length" size="sm" variant="primary" :disabled="busy" @click="perform(createDocument)">
                <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>新建文档
              </Button>
            </header>
            <ul v-if="folderChildren.length" class="folder-children">
              <li v-for="item in folderChildren" :key="item.id">
                <button type="button" @click="workspace.show(item)">
                  <component :is="item.kind === 'folder' ? FolderOpenIcon : FileTextIcon" class="zj-icon" aria-hidden="true" />{{ item.title }}
                </button>
              </li>
            </ul>
            <EmptyState v-else class="folder-empty" :title="tree.length ? '此文件夹为空' : '还没有文档'">
              <template #icon><ZhijianIcons.BookOpenIcon class="zj-icon" aria-hidden="true" /></template>
              <template #actions>
                <Button size="sm" variant="primary" :disabled="busy" @click="perform(createDocument)">
                  <template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>新建文档
                </Button>
                <Button size="sm" variant="ghost" :disabled="busy" @click="showAction('folder')">新建文件夹</Button>
              </template>
            </EmptyState>
          </template>
        </SurfacePanel>
      </div>
      <div v-if="!compact" class="notes-directory-track" :inert="!directoryOpen" :aria-hidden="!directoryOpen">
        <SurfacePanel :id="directoryId" class="notes-directory" role="complementary" aria-label="文档目录面板">
          <NotesLibrary :workspace="workspace" @create="createFromDirectory" />
        </SurfacePanel>
      </div>
    </div>

    <Dialog v-if="compact" :id="directoryId" v-model:open="drawerOpen" title="文档目录" size="sm" class="notes-directory-drawer">
      <NotesLibrary in-drawer :workspace="workspace" @navigate="drawerOpen = false" @create="createFromDirectory" />
    </Dialog>
    <Dialog v-if="action" :open="true" :title="descriptions[action]" size="sm" :dismissible="!busy"
      @update:open="open => { if (!open) action = undefined }">
      <form class="notes-form" @submit.prevent="submitAction">
        <TextField v-if="action === 'folder' || action === 'rename'" v-model="value" label="名称" maxlength="80" required autofocus />
        <SelectField v-else-if="action === 'move'" v-model="value" label="目标文件夹" :options="folderChoices" />
        <template v-else>
          <p v-if="action === 'restore'">将替换本机目录和已保存正文。已连接账号时，该变更将参与下一次同步。建议先导出当前备份。</p>
          <FileField v-model="file" label="选择文件" :accept="action === 'import' ? '.md,.markdown' : '.json'" :disabled="busy" />
        </template>
        <InlineNotice v-if="actionError" tone="warning" role="alert">{{ actionError }}</InlineNotice>
        <div class="form-actions">
          <Button size="sm" :disabled="busy" @click="action = undefined">取消</Button>
          <Button type="submit" size="sm" variant="primary" :disabled="busy">{{ action === 'restore' ? '替换本机笔记' : '确认' }}</Button>
        </div>
      </form>
    </Dialog>
    <Dialog v-model:open="trashOpen" title="笔记回收站" :dismissible="!busy">
      <ul v-if="trash.length" class="recovery-list">
        <li v-for="item in trash" :key="item.id">
          <span>{{ item.title }}</span>
          <Button size="sm" :disabled="busy" @click="perform(() => workspace.restore(item), true)">恢复</Button>
          <Button size="sm" variant="ghost" :disabled="busy" @click="actionError = ''; deleting = { item, permanent: true }">永久删除</Button>
        </li>
      </ul>
      <EmptyState v-else title="回收站为空" />
      <InlineNotice v-if="actionError && !deleting" tone="warning" role="alert">{{ actionError }}</InlineNotice>
    </Dialog>
    <ConfirmDialog v-if="deleting" :open="true" :title="deleting.permanent ? '永久删除' : '移入回收站'" :description="deleteDescription"
      :confirm-label="deleting.permanent ? '永久删除' : '移入回收站'" :error="actionError" :busy="busy"
      @update:open="open => { if (!open) deleting = undefined }" @confirm="remove" />
    <Dialog v-model:open="draftsOpen" title="本机草稿" :dismissible="!busy">
      <ul v-if="looseDrafts.length" class="recovery-list">
        <li v-for="draft in looseDrafts" :key="draft.id">
          <span>{{ draft.title }}</span>
          <Button size="sm" :disabled="busy" @click="recoverCopy(draft)">恢复为副本</Button>
          <Button size="sm" variant="ghost" @click="exportMarkdown(draft.markdown, draft.title)">导出</Button>
        </li>
      </ul>
      <EmptyState v-else title="没有待恢复的草稿" />
    </Dialog>
    <NotesSyncDialog v-model:open="syncOpen" :workspace="workspace" />
  </section>
</template>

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
.folder-title h2 { margin: 0; font-size: 18px; overflow-wrap: anywhere; }
.notes-surface {
  --zj-panel-padding: 0px;
  --zj-panel-radius: 11px;
  display: grid;
  flex: 1;
  min-block-size: 0;
}
.writing-surface {
  --notes-paper-padding: 12px clamp(14px, 2cqi, 22px);
  grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
  overflow: hidden;
}
.note-body-notices { display: grid; gap: 8px; grid-row: 1; max-block-size: 8rem; overflow: auto; padding: var(--notes-paper-padding); }
.notes-surface-status { align-self: start; margin: 0; color: var(--zj-ui-muted); }
.writing-surface .notes-surface-status { grid-row: 2; padding: var(--notes-paper-padding); font-size: 12px; }
.write-panel, .preview-panel { grid-row: 2; display: grid; min-inline-size: 0; min-block-size: 0; }
.write-panel { grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
.preview-panel { overflow: auto; }
.note-reading { min-inline-size: 0; padding: var(--notes-paper-padding); font-size: 15px; line-height: 1.75; overflow-wrap: anywhere; }
.note-reading :deep(h1), .note-reading :deep(h2), .note-reading :deep(h3) { line-height: 1.35; margin-block: 1.15em .4em; }
.note-reading :deep(:first-child) { margin-block-start: 0; }
.note-reading :deep(strong) { text-decoration: underline; text-decoration-color: var(--zj-focus); text-underline-offset: 3px; }
.note-reading :deep(pre) { overflow: auto; padding: 10px; background: var(--zj-control-track); border-radius: 6px; }
.note-reading :deep(blockquote) { margin-inline: 0; padding-inline-start: 12px; border-inline-start: 3px solid var(--zj-border); }
.note-reading :deep(table) { display: block; border-collapse: collapse; overflow: auto; }
.note-reading :deep(td), .note-reading :deep(th) { padding: 4px 8px; border: 1px solid var(--zj-border); text-align: start; }
.note-reading :deep(a) { color: var(--zj-focus); text-underline-offset: 3px; }
.empty-preview { margin: 16px; color: var(--zj-muted); font-size: 13px; }
.folder-page { --zj-panel-padding: 16px var(--notes-paper-inset); grid-template-rows: auto minmax(0, 1fr); overflow: auto; gap: 12px; }
.folder-page header { border-block-end: 1px solid var(--notes-paper-rule); padding-block-end: 12px; }
.folder-empty { align-self: center; justify-self: center; padding-block: 12px; }
.folder-empty :deep(.empty-icon) { margin-bottom: 12px; color: var(--zj-focus); }
.folder-empty :deep(.empty-title) { color: var(--zj-ink); font-size: 15px; }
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
