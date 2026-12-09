<script setup lang="ts">
import { defineAsyncComponent, nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue'

import { bookmarkTitleLimit, bookmarkUrl, bookmarkUrlLimit } from '../../contracts/bookmarks'
import type { Bookmark, BookmarkChange } from '../../contracts/bookmarks'
import { Button, Dialog, EmptyState, FileField, IconButton, InlineNotice, LoadingState, SurfacePanel, TextField, ZhijianIcons } from '../../ui'
import { GripIcon, PencilIcon, TrashIcon } from '../../ui/icons'
import BookmarkSiteIcon from './BookmarkSiteIcon.vue'
import { readBookmarkExport } from './bookmark-import'

const BookmarkList = defineAsyncComponent(() => import('./BookmarkList.vue'))
const props = defineProps<{
  bookmarks: readonly Bookmark[]
  loading: boolean
  syncing: boolean
  syncError: string
  edit: (change: BookmarkChange) => Promise<void>
  importList: (bookmarks: Bookmark[]) => Promise<number>
  retry: () => Promise<void>
  loadBookmarkIcon: (host: string) => Promise<string | undefined>
}>()
const addButton = useTemplateRef<InstanceType<typeof Button>>('addButton')
const formTitles = { add: '添加书签', edit: '编辑书签', import: '导入 HTML 书签' }
const file = ref<File | null>(null)
const mode = ref<'add' | 'edit' | 'import'>()
const editingId = ref('')
const title = ref('')
const address = ref('')
const busy = ref(false)
const error = ref('')
const result = ref('')
let active = true
onBeforeUnmount(() => { active = false })

function showForm(kind: 'add' | 'edit' | 'import', bookmark?: Bookmark) {
  mode.value = kind
  editingId.value = bookmark?.id ?? ''
  title.value = bookmark?.title ?? ''
  address.value = bookmark?.url ?? ''
  file.value = null
  error.value = ''
  result.value = ''
}

function closeForm() {
  mode.value = undefined
  error.value = ''
}

async function run(action: () => Promise<void>) {
  if (busy.value) return
  error.value = ''
  result.value = ''
  busy.value = true
  try { await action() }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '书签操作失败，请重试。' }
  finally { busy.value = false }
}

function submit() {
  return run(async () => {
    if (mode.value === 'import') {
      if (!file.value) return
      const { bookmarks, skipped } = await readBookmarkExport(file.value)
      if (!active) return
      const added = await props.importList(bookmarks)
      const duplicates = bookmarks.length - added
      result.value = [`已导入 ${added} 条书签`, duplicates ? `已跳过 ${duplicates} 条重复书签` : '',
        skipped ? `已跳过 ${skipped} 条不支持的书签` : ''].filter(Boolean).join('，') + '。'
    } else {
      const name = title.value.trim()
      const url = bookmarkUrl(address.value)
      if (!name || !url) throw new Error(!name ? '请填写书签名称。' : '请输入有效的 HTTP 或 HTTPS 网址。')
      if (mode.value === 'add') await props.edit({ type: 'add', bookmark: { id: crypto.randomUUID(), title: name, url } })
      else await props.edit({ type: 'edit', id: editingId.value, title: name, url })
    }
    closeForm()
  })
}

function remove(id: string, event: MouseEvent) {
  const focused = document.activeElement === event.currentTarget
  return run(async () => {
    await props.edit({ type: 'remove', id })
    await nextTick()
    if (focused && document.activeElement === document.body) addButton.value?.$el.focus()
  })
}

function move(id: string, beforeId: string | null) {
  return run(() => props.edit({ type: 'move', id, beforeId }))
}
</script>

<template>
  <SurfacePanel as="section" class="bookmark-settings" aria-labelledby="bookmark-settings-title" tabindex="-1">
    <header class="list-heading">
      <span class="list-mark"><ZhijianIcons.LibraryIcon aria-hidden="true" /></span>
      <div class="list-copy">
        <h2 id="bookmark-settings-title">书签</h2>
        <p v-if="syncing" role="status">正在同步</p>
        <p v-else>{{ bookmarks.length }} 条书签</p>
      </div>
      <div class="list-actions">
        <Button ref="addButton" size="sm" variant="primary" :aria-disabled="loading || busy" @click="!loading && !busy && showForm('add')">添加书签</Button>
        <Button size="sm" :aria-disabled="loading || busy" @click="!loading && !busy && showForm('import')">导入 HTML</Button>
      </div>
    </header>
    <InlineNotice v-if="result" tone="success" role="status">{{ result }}</InlineNotice>
    <InlineNotice v-if="error && !mode" tone="warning" role="status">{{ error }}</InlineNotice>
    <InlineNotice v-if="syncError" tone="warning" role="status">
      {{ syncError }}
      <template #actions><Button size="sm" @click="retry">重试</Button></template>
    </InlineNotice>
    <LoadingState v-if="loading" label="正在读取书签…" :rows="1" />
    <BookmarkList v-else-if="bookmarks.length" :bookmarks="bookmarks" :disabled="busy || !!mode" :move="move">
      <template #default="{ bookmark }">
          <div class="bookmark-row">
            <IconButton class="bookmark-mark sort-bookmark" size="sm" data-bookmark-handle :icon="GripIcon"
              :label="`排序：${bookmark.title}`" :aria-disabled="busy || !!mode || bookmarks.length < 2" />
            <span class="bookmark-mark"><BookmarkSiteIcon :url="bookmark.url" :load="loadBookmarkIcon" /></span>
            <div class="bookmark-copy">
              <span :title="bookmark.title">{{ bookmark.title }}</span>
              <span class="bookmark-address" :title="bookmark.url">{{ bookmark.url }}</span>
            </div>
            <IconButton size="sm" :icon="PencilIcon" :label="`编辑书签：${bookmark.title}`"
              :aria-disabled="busy || !!mode" @click="!busy && !mode && showForm('edit', bookmark)" />
            <IconButton size="sm" :icon="TrashIcon" :label="`删除书签：${bookmark.title}`"
              :aria-disabled="busy || !!mode" @click="!mode && remove(bookmark.id, $event)" />
          </div>
      </template>
    </BookmarkList>
    <EmptyState v-else title="暂无书签" />
    <Dialog :open="!!mode" :title="mode ? formTitles[mode] : ''" :dismissible="!busy" size="sm" @update:open="!$event && closeForm()">
      <form v-if="mode" class="bookmark-form" novalidate @submit.prevent="submit">
        <FileField v-if="mode === 'import'" v-model="file" label="HTML 书签文件" accept=".html,.htm,text/html" :disabled="busy" autofocus />
        <template v-else>
          <TextField v-model="title" label="书签名称" :maxlength="bookmarkTitleLimit" required autofocus />
          <TextField v-model="address" label="书签网址" type="url" :maxlength="bookmarkUrlLimit" placeholder="https://…" required />
        </template>
        <InlineNotice v-if="error" tone="warning" role="alert">{{ error }}</InlineNotice>
        <div class="form-actions">
          <Button size="sm" :aria-disabled="busy" @click="!busy && closeForm()">取消</Button>
          <Button type="submit" size="sm" variant="primary" :disabled="mode === 'import' && !file" :loading="busy">{{ mode === 'import' ? '导入书签' : '保存' }}</Button>
        </div>
      </form>
    </Dialog>
  </SurfacePanel>
</template>

<style scoped>
.bookmark-settings { display: flex; flex-direction: column; gap: 12px; block-size: 24rem; }
.bookmark-settings > :not(.bookmark-list) { flex-shrink: 0; }
.bookmark-form { display: grid; gap: 12px; }
.list-heading, .list-actions, .form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.form-actions { justify-content: flex-end; }
.list-heading { gap: 10px; }
.list-mark {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 38px;
  block-size: 38px;
  border-radius: 10px;
  background: var(--zj-search-inset, #191a1a0d);
  box-shadow: inset 0 1px 2px #20252126, inset 0 -1px #ffffff24;
}
.list-mark svg { inline-size: 21px; block-size: 21px; }
.list-copy { flex: 1; min-inline-size: 5rem; }
.list-copy h2 { margin: 0; font-size: 16px; font-weight: 400; }
.list-copy p { margin: 2px 0 0; color: var(--zj-ui-muted); font-size: 12px; }
.bookmark-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
  min-block-size: 42px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--zj-control-track);
}
.bookmark-row:is(:hover, :focus-within) { background: var(--zj-button-secondary-surface); }
.bookmark-mark { display: grid; flex: none; place-items: center; inline-size: 28px; block-size: 28px; border-radius: 8px; background: var(--zj-control-track); box-shadow: var(--zj-inset-shadow); }
.bookmark-mark :deep(.site-icon) { inline-size: 100%; block-size: 100%; }
.bookmark-mark :deep(img), .bookmark-mark :deep(svg) { inline-size: 16px; block-size: 16px; }
.sort-bookmark { cursor: grab; touch-action: none; }
.bookmark-copy { display: grid; flex: 1; gap: 2px; min-inline-size: 0; }
.bookmark-copy span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bookmark-address { color: var(--zj-ui-muted); font-size: 12px; }
</style>
