<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import { bookmarkTitleLimit, bookmarkUrl, bookmarkUrlLimit } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import { t } from '../../localization'
import { Button, ConfirmDialog, Dialog, EmptyState, FileField, IconButton, InlineNotice, LoadingState, TextField, ZhijianIcons } from '../../ui'
import { PencilIcon, PlusIcon, TrashIcon } from '../../ui/icons'
import BookmarkSiteIcon from './BookmarkSiteIcon.vue'
import { readBookmarkExport } from './bookmark-import'

const BookmarkList = defineAsyncComponent(() => import('./BookmarkList.vue'))
const props = defineProps<{
  bookmarks: readonly Bookmark[]
  bookmarksLoading: boolean
  bookmarksError: string
  editBookmark: (change: BookmarkChange) => Promise<void>
  importBookmarks: (bookmarks: Bookmark[]) => Promise<number>
  loadBookmarkIcon: (host: string) => Promise<string | undefined>
  retryBookmarks: () => Promise<void>
  bookmarkConflicts: number
  resolveBookmarkConflicts: (mode: 'retry' | 'discard') => Promise<void>
  session: number
  importNoticeTarget: HTMLElement | null
  openLink: (url: string) => Promise<void>
}>()
const card = useTemplateRef<HTMLElement>('card')
const bookmarkError = ref('')
const deleteError = ref('')
const bookmarkSorting = ref(false)
const bookmarkFormMode = ref<'add' | 'edit' | 'import'>()
const bookmarkFormTitle = ref('')
const bookmarkFormUrl = ref('')
const bookmarkFile = ref<File | null>(null)
const bookmarkFormError = ref('')
const importSummary = ref<{ added: number; duplicates: number; skipped: number }>()
const bookmarkImportNotice = computed(() => {
  if (!importSummary.value) return ''
  const { added, duplicates, skipped } = importSummary.value
  return [t('home.importAdded', { count: added }, added), duplicates ? t('home.importDuplicates', { count: duplicates }, duplicates) : '',
    skipped ? t('home.importUnsupported', { count: skipped }, skipped) : ''].filter(Boolean).join(t('home.importSeparator')) + t('home.importEnd')
})
const bookmarkFormBusy = ref(false)
const bookmarkToDelete = ref<Bookmark>()
const deleteDialogOpen = ref(false)
const deleteBusy = ref(false)
const deletedBookmarkId = ref<string>()
const contextMenu = ref<{ bookmark: Bookmark; x: number; y: number }>()
const contextMenuElement = useTemplateRef<HTMLElement>('contextMenuElement')
let contextMenuOpener: HTMLElement | undefined
const bookmarkHoldDelay = 300
let bookmarkPointer: { tile: HTMLButtonElement; pointerId: number; x: number; y: number; startedAt: number; moved: boolean } | undefined
let bookmarkSessionGeneration = 0

function beginBookmarkPointer(event: PointerEvent) {
  const target = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-bookmark-handle]') : null
  if (!event.isPrimary || event.button !== 0 || !target || !card.value?.contains(target)) return
  bookmarkPointer = { tile: target, pointerId: event.pointerId, x: event.clientX, y: event.clientY, startedAt: event.timeStamp, moved: false }
}

function trackBookmarkPointer(event: PointerEvent) {
  const pointer = bookmarkPointer
  if (!pointer || pointer.pointerId !== event.pointerId) return
  if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 5) pointer.moved = true
}

function finishBookmarkPointer(event: PointerEvent) {
  const pointer = bookmarkPointer
  if (!pointer || pointer.pointerId !== event.pointerId) return
  bookmarkPointer = undefined
  const bounds = pointer.tile.getBoundingClientRect()
  const releasedInside = event.clientX >= bounds.left && event.clientX <= bounds.right
    && event.clientY >= bounds.top && event.clientY <= bounds.bottom
  const held = event.timeStamp - pointer.startedAt >= bookmarkHoldDelay
  if (!pointer.moved && !held && releasedInside) {
    void props.openLink(pointer.tile.dataset.bookmarkUrl ?? '')
  }
}

function cancelBookmarkPointer(event: PointerEvent) {
  if (bookmarkPointer?.pointerId === event.pointerId) bookmarkPointer = undefined
}

function activateBookmark(event: MouseEvent, url: string) {
  if (event.detail === 0) void props.openLink(url)
}

function showBookmarkForm(mode: 'add' | 'edit' | 'import', bookmark?: Bookmark) {
  contextMenu.value = undefined
  bookmarkFormMode.value = mode
  bookmarkFormTitle.value = bookmark?.title ?? ''
  bookmarkFormUrl.value = bookmark?.url ?? ''
  bookmarkFile.value = null
  bookmarkFormError.value = ''
  importSummary.value = undefined
}

async function submitBookmarkForm() {
  if (bookmarkFormBusy.value || !bookmarkFormMode.value) return
  const session = props.session
  const generation = bookmarkSessionGeneration
  const mode = bookmarkFormMode.value
  bookmarkFormBusy.value = true
  bookmarkFormError.value = ''
  try {
    if (mode === 'import') {
      if (!bookmarkFile.value) return
      const { bookmarks, skipped } = await readBookmarkExport(bookmarkFile.value)
      if (props.session !== session || bookmarkSessionGeneration !== generation) return
      const added = await props.importBookmarks(bookmarks)
      if (props.session !== session || bookmarkSessionGeneration !== generation) return
      const duplicates = bookmarks.length - added
      importSummary.value = { added, duplicates, skipped }
    } else {
      const title = bookmarkFormTitle.value.trim()
      const url = bookmarkUrl(bookmarkFormUrl.value)
      if (!title || !url) throw new Error(!title ? t('home.missingBookmarkTitle') : t('home.invalidUrl'))
      const change: BookmarkChange = mode === 'add'
        ? { type: 'add', bookmark: { id: crypto.randomUUID(), title, url } }
        : { type: 'edit', id: editingBookmark.value!.id, title, url }
      await props.editBookmark(change)
      if (props.session !== session || bookmarkSessionGeneration !== generation) return
    }
    bookmarkFormMode.value = undefined
  } catch (cause) {
    if (props.session === session && bookmarkSessionGeneration === generation) {
      bookmarkFormError.value = cause instanceof Error ? cause.message : t('home.bookmarkError')
    }
  } finally {
    if (bookmarkSessionGeneration === generation) bookmarkFormBusy.value = false
  }
}

const editingBookmark = ref<Bookmark>()
function editFromMenu(bookmark: Bookmark) {
  editingBookmark.value = bookmark
  closeBookmarkMenu(true)
  showBookmarkForm('edit', bookmark)
}

function requestBookmarkDelete(bookmark: Bookmark) {
  bookmarkToDelete.value = bookmark
  deleteError.value = ''
  closeBookmarkMenu(true)
  deleteDialogOpen.value = true
}

async function deleteBookmark() {
  if (!bookmarkToDelete.value || deleteBusy.value) return
  const generation = bookmarkSessionGeneration
  deleteBusy.value = true
  deleteError.value = ''
  try {
    const removedId = bookmarkToDelete.value.id
    await props.editBookmark({ type: 'remove', id: removedId })
    if (bookmarkSessionGeneration !== generation) return
    deletedBookmarkId.value = removedId
    deleteDialogOpen.value = false
    bookmarkToDelete.value = undefined
  } catch (cause) {
    if (bookmarkSessionGeneration === generation) deleteError.value = cause instanceof Error ? cause.message : t('home.bookmarkDeleteError')
  } finally {
    if (bookmarkSessionGeneration === generation) deleteBusy.value = false
  }
}

async function restoreBookmarkFocus() {
  const removedId = deletedBookmarkId.value
  if (!removedId) return
  deletedBookmarkId.value = undefined
  await nextTick()
  const element = card.value
  const remaining = element?.querySelector<HTMLElement>(`[data-bookmark-id]:not([data-bookmark-id="${CSS.escape(removedId)}"]) .bookmark-tile`)
    ?? element?.querySelector<HTMLElement>('.bookmark-tile')
    ?? element?.querySelector<HTMLElement>('.card-action')
  remaining?.focus({ preventScroll: true })
}

async function openBookmarkMenu(event: MouseEvent, bookmark: Bookmark, opener?: HTMLElement) {
  event.preventDefault()
  contextMenuOpener = opener ?? (event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined)
  const width = 156
  const height = 82
  contextMenu.value = {
    bookmark,
    x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
  }
  await nextTick()
  contextMenuElement.value?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
}

function handleBookmarkKeydown(event: KeyboardEvent, bookmark: Bookmark) {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  const opener = event.currentTarget as HTMLElement
  const bounds = opener.getBoundingClientRect()
  void openBookmarkMenu(new MouseEvent('contextmenu', { clientX: bounds.left + bounds.width / 2,
    clientY: bounds.top + bounds.height / 2, bubbles: true, cancelable: true }), bookmark, opener)
}

function closeBookmarkMenu(restoreFocus = false) {
  contextMenu.value = undefined
  if (restoreFocus && contextMenuOpener?.isConnected) contextMenuOpener.focus({ preventScroll: true })
  contextMenuOpener = undefined
}

function handleBookmarkMenuKeydown(event: KeyboardEvent) {
  const menu = contextMenuElement.value
  if (!menu) return
  const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  let target = -1
  if (event.key === 'ArrowDown') target = (current + 1) % items.length
  else if (event.key === 'ArrowUp') target = (current - 1 + items.length) % items.length
  else if (event.key === 'Home') target = 0
  else if (event.key === 'End') target = items.length - 1
  else if (event.key === 'Escape') {
    event.preventDefault()
    closeBookmarkMenu(true)
    return
  } else if (event.key === 'Tab') {
    closeBookmarkMenu(true)
    return
  }
  if (target >= 0) {
    event.preventDefault()
    items[target]?.focus()
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  if (contextMenu.value && !contextMenuElement.value?.contains(event.target as Node)) closeBookmarkMenu()
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && contextMenu.value) {
    event.preventDefault()
    closeBookmarkMenu(true)
  }
}

async function reorderBookmark(id: string, beforeId: string | null) {
  if (bookmarkSorting.value) return
  const session = props.session
  bookmarkError.value = ''
  bookmarkSorting.value = true
  try { await props.editBookmark({ type: 'move', id, beforeId }) }
  catch (cause) {
    if (props.session === session) bookmarkError.value = cause instanceof Error ? cause.message : t('home.bookmarkSortError')
    throw cause
  } finally {
    if (props.session === session) bookmarkSorting.value = false
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
  document.addEventListener('keydown', onDocumentKeydown)
  window.addEventListener('pointerdown', beginBookmarkPointer, true)
  window.addEventListener('pointermove', trackBookmarkPointer, true)
  window.addEventListener('pointerup', finishBookmarkPointer, true)
  window.addEventListener('pointercancel', cancelBookmarkPointer, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.removeEventListener('keydown', onDocumentKeydown)
  window.removeEventListener('pointerdown', beginBookmarkPointer, true)
  window.removeEventListener('pointermove', trackBookmarkPointer, true)
  window.removeEventListener('pointerup', finishBookmarkPointer, true)
  window.removeEventListener('pointercancel', cancelBookmarkPointer, true)
})

watch(() => props.session, () => {
  bookmarkSessionGeneration++
  bookmarkPointer = undefined
  editingBookmark.value = undefined
  bookmarkError.value = ''
  deleteError.value = ''
  bookmarkSorting.value = false
  bookmarkFormMode.value = undefined
  bookmarkFormBusy.value = false
  bookmarkFormError.value = ''
  importSummary.value = undefined
  bookmarkFile.value = null
  bookmarkToDelete.value = undefined
  deleteDialogOpen.value = false
  deleteBusy.value = false
  deletedBookmarkId.value = undefined
  closeBookmarkMenu()
})
</script>

<template>
  <section ref="card" class="bookmark-card" aria-labelledby="bookmark-title">
    <header class="card-heading">
      <span class="section-mark"><ZhijianIcons.LibraryIcon /></span>
      <div class="card-copy">
        <h2 id="bookmark-title">{{ t('home.bookmarks') }}</h2>
      </div>
      <IconButton class="card-action" size="sm" :label="t('home.addBookmark')" :icon="PlusIcon"
        @click="showBookmarkForm('add')" />
    </header>
    <InlineNotice v-if="bookmarkConflicts" tone="warning" role="status">
      {{ bookmarksError }}{{ t('home.bookmarkConflicts', { count: bookmarkConflicts }, bookmarkConflicts) }}
      <template #actions>
        <Button size="sm" @click="resolveBookmarkConflicts('retry')">{{ t('home.retryBookmarks') }}</Button>
        <Button size="sm" @click="resolveBookmarkConflicts('discard')">{{ t('home.discardBookmarkChanges') }}</Button>
      </template>
    </InlineNotice>
    <InlineNotice v-else-if="bookmarksError" tone="warning" role="status">
      {{ bookmarksError }}
      <template #actions><Button size="sm" @click="retryBookmarks">{{ t('common.retry') }}</Button></template>
    </InlineNotice>
    <InlineNotice v-if="bookmarkError" tone="warning" role="status">{{ bookmarkError }}</InlineNotice>
    <LoadingState v-if="bookmarksLoading" :label="t('home.loadingBookmarks')" :rows="1" />
    <BookmarkList v-else-if="bookmarks.length" compact :bookmarks="bookmarks" :disabled="bookmarkSorting" :move="reorderBookmark">
      <template #default="{ bookmark }">
        <button class="bookmark-tile" type="button" :title="bookmark.title" data-bookmark-handle
          :data-bookmark-url="bookmark.url" :aria-description="t('home.bookmarkTileHint', { title: bookmark.title })"
          @click="activateBookmark($event, bookmark.url)"
          @contextmenu="openBookmarkMenu($event, bookmark)" @keydown="handleBookmarkKeydown($event, bookmark)">
          <BookmarkSiteIcon :url="bookmark.url" :title="bookmark.title" :load="loadBookmarkIcon" />
          <span>{{ bookmark.title }}</span>
        </button>
      </template>
    </BookmarkList>
    <EmptyState v-else class="card-empty" :title="t('home.noBookmarks')" />

    <Dialog :open="!!bookmarkFormMode" :close-label="t('common.closeDialog')" :title="t(bookmarkFormMode === 'edit' ? 'home.editBookmark' : bookmarkFormMode === 'import' ? 'home.importHtmlBookmarks' : 'home.addBookmark')"
      size="sm" :dismissible="!bookmarkFormBusy" @update:open="!$event && (bookmarkFormMode = undefined)">
      <form v-if="bookmarkFormMode" class="bookmark-editor" novalidate @submit.prevent="submitBookmarkForm">
        <FileField v-if="bookmarkFormMode === 'import'" v-model="bookmarkFile" :label="t('home.bookmarkFile')" accept=".html,.htm,text/html" :disabled="bookmarkFormBusy" autofocus
          :choose-label="t('common.chooseFile')" :empty-label="t('common.noFile')" :clear-label="t('common.clear')"
          :clear-aria-label="t('common.clearField', { label: t('home.bookmarkFile') })" />
        <template v-else>
          <TextField v-model="bookmarkFormTitle" :label="t('home.bookmarkTitle')" :maxlength="bookmarkTitleLimit" :disabled="bookmarkFormBusy" required autofocus />
          <TextField v-model="bookmarkFormUrl" :label="t('home.bookmarkUrl')" type="url" :maxlength="bookmarkUrlLimit" placeholder="https://…" :disabled="bookmarkFormBusy" required />
        </template>
        <InlineNotice v-if="bookmarkFormError" tone="warning" role="alert">{{ bookmarkFormError }}</InlineNotice>
        <div class="bookmark-form-actions">
          <Button v-if="bookmarkFormMode === 'add'" size="sm" variant="ghost" :disabled="bookmarkFormBusy" @click="showBookmarkForm('import')">{{ t('home.importHtml') }}</Button>
          <Button v-else-if="bookmarkFormMode === 'import'" size="sm" variant="ghost" :disabled="bookmarkFormBusy" @click="showBookmarkForm('add')">{{ t('home.backToAdd') }}</Button>
          <Button size="sm" :disabled="bookmarkFormBusy" @click="bookmarkFormMode = undefined">{{ t('common.cancel') }}</Button>
          <Button type="submit" size="sm" variant="primary" :disabled="bookmarkFormMode === 'import' && !bookmarkFile" :loading="bookmarkFormBusy">
            {{ t(bookmarkFormMode === 'import' ? 'home.importBookmarks' : 'common.save') }}
          </Button>
        </div>
      </form>
    </Dialog>
    <ConfirmDialog v-model:open="deleteDialogOpen" :close-label="t('common.closeDialog')" :cancel-label="t('common.cancel')" :title="t('home.deleteBookmark')" :description="t('home.deleteBookmarkHint')"
      :confirm-label="t('home.deleteBookmark')" :busy="deleteBusy" :error="deleteError" @confirm="deleteBookmark" @closed="restoreBookmarkFocus" />
    <Teleport to="body">
      <div v-if="contextMenu" ref="contextMenuElement" class="bookmark-context-menu zhijian-ui" role="menu" :aria-label="t('home.bookmarkActions')" @keydown="handleBookmarkMenuKeydown"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }">
        <button type="button" role="menuitem" @click="editFromMenu(contextMenu.bookmark)">
          <PencilIcon class="zj-icon" aria-hidden="true" /><span>{{ t('home.editBookmark') }}</span>
        </button>
        <button type="button" role="menuitem" @click="requestBookmarkDelete(contextMenu.bookmark)">
          <TrashIcon class="zj-icon" aria-hidden="true" /><span>{{ t('home.deleteBookmark') }}</span>
        </button>
      </div>
    </Teleport>
    <Teleport v-if="bookmarkImportNotice && importNoticeTarget" :to="importNoticeTarget">
      <InlineNotice class="bookmark-import-notice" tone="success" role="status">{{ bookmarkImportNotice }}</InlineNotice>
    </Teleport>
  </section>
</template>

<style scoped>
.bookmark-tile {
  display: grid;
  position: relative;
  grid-template-rows: var(--home-tile-size) auto;
  justify-items: center;
  align-content: center;
  gap: 7px;
  inline-size: 100%;
  block-size: 100%;
  padding: 3px 4px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: grab;
  touch-action: pan-y;
}
.bookmark-tile .site-icon {
  inline-size: var(--home-tile-size);
  block-size: var(--home-tile-size);
  border-radius: calc(var(--zj-radius) + 2px);
  background: color-mix(in srgb, var(--zj-select-menu) 20%, var(--home-highlight));
  box-shadow: var(--zj-button-secondary-shadow);
}
.bookmark-tile .site-icon :deep(img) { inline-size: 24px; block-size: 24px; }
.bookmark-tile:hover { background: var(--zj-control-track); }
.bookmark-tile:focus-visible { outline-offset: -2px; }
.bookmark-tile > span:last-child {
  max-inline-size: 100%;
  overflow: hidden;
  color: var(--zj-ui-muted);
  font-size: var(--zj-text-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bookmark-card { min-block-size: 0; }
.bookmark-card > :not(.bookmark-list) { flex-shrink: 0; }
.bookmark-editor { display: grid; gap: 12px; }
.bookmark-form-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; }
.bookmark-import-notice { margin-block-start: 4px; }
.bookmark-context-menu { position: fixed; z-index: 1000; display: grid; min-inline-size: 9.75rem; gap: 3px; padding: 5px; border: 1px solid var(--zj-border, #8d918e); border-radius: var(--zj-radius); color: var(--zj-ink); background: var(--zj-select-menu); box-shadow: var(--zj-popup-shadow); box-sizing: border-box; font-family: var(--zj-font, Nunito, "Microsoft YaHei", sans-serif); }
.bookmark-context-menu button { display: flex; align-items: center; gap: 8px; min-block-size: 30px; padding: 4px 8px; border: 0; border-radius: 6px; color: inherit; background: transparent; text-align: start; font: inherit; font-size: var(--zj-text-caption, 12px); cursor: pointer; }
.bookmark-context-menu button:hover, .bookmark-context-menu button:focus-visible { background: var(--zj-menu-hover); }
.bookmark-context-menu button .zj-icon { inline-size: 14px; block-size: 14px; }
@media (prefers-reduced-motion: reduce) { .bookmark-context-menu button { transition: none; } }
.card-empty { padding: 8px; }
</style>
