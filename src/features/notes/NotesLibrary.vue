<script setup lang="ts">
import { computed } from 'vue'
import { documentTreeToggleLabel, t } from '../../localization'
import { FileTextIcon, FolderIcon, SearchIcon } from '../../ui/icons'
import { DocumentTree, IconButton, LoadingState, SearchField, ZhijianIcons } from '../../ui'
import type { NotesWorkspace } from './notes-workspace'

const props = defineProps<{ workspace: NotesWorkspace; inDrawer?: boolean }>()
const emit = defineEmits<{ navigate: []; create: [kind: 'document' | 'folder'] }>()
const { selected, expanded, tree, query, loading, error, current, live } = props.workspace
const search = computed(() => query.value.trim().toLocaleLowerCase())
const matches = computed(() => search.value ? live.value.filter(item => item.title.toLocaleLowerCase().includes(search.value))
  .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')) : [])

function select(id: string) {
  const item = props.workspace.byId.value.get(id)
  if (item && query.value) props.workspace.show(item)
  else selected.value = id
  emit('navigate')
}
</script>

<template>
  <section class="notes-library" :aria-label="t('notes.library')">
    <header class="library-header">
      <div class="library-heading">
        <h2 v-if="!inDrawer">{{ t('notes.directory') }}</h2>
        <div class="library-actions">
          <IconButton v-if="current" :icon="ZhijianIcons.HomeIcon" :label="t('notes.root')" :title="t('notes.root')" size="sm" @click="select('')" />
          <IconButton :icon="ZhijianIcons.FilePlusIcon" :label="t('notes.newDoc')" :title="t('notes.newDoc')" size="sm" :disabled="loading || !!error"
            @click="emit('create', 'document')" />
          <IconButton :icon="ZhijianIcons.FolderPlusIcon" :label="t('notes.newFolder')" :title="t('notes.newFolder')" size="sm" :disabled="loading || !!error"
            @click="emit('create', 'folder')" />
        </div>
      </div>
      <SearchField v-model="query" :label="t('notes.searchTitle')" :placeholder="t('notes.searchPlaceholder')" :maxlength="80" />
    </header>
    <div class="library-entries">
      <LoadingState v-if="loading" :label="t('notes.loadingLibrary')" />
      <p v-else-if="error" class="tree-empty">{{ error }}</p>
      <template v-else-if="search">
        <ul v-if="matches.length" class="search-results">
          <li v-for="item in matches" :key="item.id">
            <button type="button" @click="select(item.id)">
              <component :is="item.kind === 'folder' ? FolderIcon : FileTextIcon" class="zj-icon search-result-icon" aria-hidden="true" />
              <span class="search-result-copy">
                <span>{{ item.title }}</span>
                <small>{{ workspace.paths(item.parentId).map(parent => parent.title).join(' / ') || t('notes.root') }}</small>
              </span>
            </button>
          </li>
        </ul>
        <p v-else class="tree-empty" role="status"><SearchIcon class="zj-icon" aria-hidden="true" />{{ t('notes.noMatchingTitles') }}</p>
      </template>
      <DocumentTree v-else class="library-tree" :model-value="selected" v-model:expanded="expanded" :nodes="tree" :toggle-label="documentTreeToggleLabel"
        :label="t('notes.tree')" :empty-text="t('notes.emptyDirectory')" :no-matches-text="t('notes.noMatchingTitles')" @update:model-value="select" />
    </div>
  </section>
</template>

<style scoped>
.notes-library { display: grid; grid-template-rows: auto minmax(0, 1fr); block-size: 100%; min-inline-size: 0; }
.library-header { display: grid; gap: 8px; padding: 11px 12px 12px; border-block-end: 1px solid var(--zj-border); }
.library-heading, .library-actions { display: flex; align-items: center; gap: 2px; }
.library-heading { justify-content: space-between; }
.library-actions { margin-inline-start: auto; }
.library-heading h2 { margin: 0; font-size: var(--zj-text-body, 14px); }
.library-header :deep(.search-field) { height: 32px; --zj-inset-shadow: none; --zj-search-inset: var(--zj-search-quiet); }
.library-entries { min-block-size: 0; overflow: auto; overscroll-behavior: contain; padding: 8px 10px; }
.library-tree { border: 0; padding: 0; }
.search-results { display: grid; gap: 2px; padding: 0; margin: 0; list-style: none; }
.search-results button {
  display: grid;
  grid-template-columns: 15px minmax(0, 1fr);
  align-items: start;
  gap: 2px 8px;
  inline-size: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: start;
}
.search-results button:hover { background: var(--zj-control-track); }
.search-result-icon { margin-block-start: 2px; color: var(--zj-muted); inline-size: 15px; block-size: 15px; }
.search-result-copy, .search-result-copy > span { min-inline-size: 0; overflow-wrap: anywhere; }
.search-result-copy { display: grid; }
.search-results small, .tree-empty { color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
.search-results small { min-inline-size: 0; line-height: 1.4; }
.tree-empty { display: flex; align-items: center; gap: 6px; margin: 0; padding: 7px; }
</style>
