<script setup lang="ts">
import { SearchIcon } from '../../ui/icons'
import { computed } from 'vue'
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
  <section class="notes-library" aria-label="笔记目录">
    <header class="library-header">
      <div class="library-heading">
        <h2 v-if="!inDrawer">文档目录</h2>
        <div class="library-actions">
          <IconButton v-if="current" :icon="ZhijianIcons.HomeIcon" label="根目录" title="根目录" size="sm" @click="select('')" />
          <IconButton :icon="ZhijianIcons.FilePlusIcon" label="新建文档" title="新建文档" size="sm" :disabled="loading || !!error"
            @click="emit('create', 'document')" />
          <IconButton :icon="ZhijianIcons.FolderPlusIcon" label="新建文件夹" title="新建文件夹" size="sm" :disabled="loading || !!error"
            @click="emit('create', 'folder')" />
        </div>
      </div>
      <SearchField v-model="query" label="搜索文档标题" placeholder="搜索标题" :maxlength="80" />
    </header>
    <div class="library-entries">
      <LoadingState v-if="loading" label="正在读取目录…" />
      <p v-else-if="error" class="tree-empty">{{ error }}</p>
      <template v-else-if="search">
        <ul v-if="matches.length" class="search-results">
          <li v-for="item in matches" :key="item.id">
            <button type="button" @click="select(item.id)">
              <span>{{ item.title }}</span>
              <small>{{ workspace.paths(item.parentId).map(parent => parent.title).join(' / ') || '根目录' }}</small>
            </button>
          </li>
        </ul>
        <p v-else class="tree-empty" role="status"><SearchIcon class="zj-icon" aria-hidden="true" />没有匹配的标题</p>
      </template>
      <DocumentTree v-else class="library-tree" :model-value="selected" v-model:expanded="expanded" :nodes="tree"
        label="文件夹和文档" empty-text="目录为空" no-matches-text="没有匹配的标题" @update:model-value="select" />
    </div>
  </section>
</template>

<style scoped>
.notes-library { display: grid; grid-template-rows: auto minmax(0, 1fr); block-size: 100%; min-inline-size: 0; }
.library-header { display: grid; gap: 8px; padding: 11px 12px 12px; border-block-end: 1px solid var(--zj-border); }
.library-heading, .library-actions { display: flex; align-items: center; gap: 2px; }
.library-heading { justify-content: space-between; }
.library-actions { margin-inline-start: auto; }
.library-heading h2 { margin: 0; font-size: 14px; }
.library-header :deep(.search-field) { height: 32px; --zj-inset-shadow: none; --zj-search-inset: var(--zj-search-quiet); }
.library-entries { min-block-size: 0; overflow: auto; overscroll-behavior: contain; padding: 8px 10px; }
.library-tree { border: 0; padding: 0; }
.search-results { display: grid; gap: 2px; padding: 0; margin: 0; list-style: none; }
.search-results button { display: grid; inline-size: 100%; padding: 6px 8px; border: 0; border-radius: 6px; background: transparent; text-align: start; overflow-wrap: anywhere; }
.search-results button:hover { background: var(--zj-control-track); }
.search-results small, .tree-empty { color: var(--zj-muted); font-size: 12px; }
.tree-empty { display: flex; align-items: center; gap: 6px; margin: 0; padding: 7px; }
</style>
