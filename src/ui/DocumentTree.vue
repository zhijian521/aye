<script setup lang="ts">
import { computed } from 'vue'
import DocumentTreeBranch from './DocumentTreeBranch.vue'
import type { DocumentNode } from './types'

const selected = defineModel<string>({ default: '' })
const expanded = defineModel<readonly string[]>('expanded', { default: () => [] })
const props = defineProps<{ nodes: readonly DocumentNode[]; query?: string }>()
const term = computed(() => props.query?.trim().toLocaleLowerCase() ?? '')

function filterNodes(nodes: readonly DocumentNode[], query: string): DocumentNode[] {
  return nodes.flatMap((node) => {
    if (node.label.toLocaleLowerCase().includes(query)) return [node]
    const children = filterNodes(node.children ?? [], query)
    return children.length ? [{ ...node, children }] : []
  })
}

const visibleNodes = computed(() => term.value ? filterNodes(props.nodes, term.value) : props.nodes)

function openParents(nodes: readonly DocumentNode[], ids: Set<string>) {
  for (const node of nodes) {
    if (node.children?.length) {
      ids.add(node.id)
      openParents(node.children, ids)
    }
  }
  return ids
}

const visibleExpanded = computed(() => {
  const ids = new Set(expanded.value)
  return term.value ? openParents(visibleNodes.value, ids) : ids
})

function activate(node: DocumentNode) {
  selected.value = node.id
  if (node.children?.length && !term.value) {
    expanded.value = visibleExpanded.value.has(node.id)
      ? expanded.value.filter((id) => id !== node.id)
      : [...expanded.value, node.id]
  }
}
</script>

<template>
  <section class="document-tree" aria-label="Document folders">
    <DocumentTreeBranch v-if="visibleNodes.length" :nodes="visibleNodes" :selected="selected"
      :expanded="visibleExpanded" @activate="activate" />
    <p v-else class="empty-tree" role="status">{{ term ? 'No matching folders' : 'No folders' }}</p>
  </section>
</template>

<style scoped>
.document-tree {
  border: 1px solid var(--zj-border);
  border-top-color: #2426251c;
  border-radius: var(--zj-radius);
  padding: 6px 6px 0;
}
.empty-tree { margin: 5px 4px 11px; color: var(--zj-muted); font-size: 12px; }
</style>
