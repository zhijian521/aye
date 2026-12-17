<script setup lang="ts">
import { computed } from 'vue'
import DocumentTreeBranch from './DocumentTreeBranch.vue'
import type { DocumentNode } from './types'

const selected = defineModel<string>({ default: '' })
const expanded = defineModel<readonly string[]>('expanded', { default: () => [] })
const props = withDefaults(defineProps<{
  nodes: readonly DocumentNode[]
  query?: string
  label?: string
  emptyText?: string
  noMatchesText?: string
  toggleLabel?: (label: string, expanded: boolean) => string
}>(), { label: 'Document folders', emptyText: 'No folders', noMatchesText: 'No matching folders' })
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
  if (!node.kind && node.children?.length) toggle(node)
}

function toggle(node: DocumentNode) {
  if (term.value) return
  expanded.value = visibleExpanded.value.has(node.id)
    ? expanded.value.filter((id) => id !== node.id)
    : [...expanded.value, node.id]
}
</script>

<template>
  <section class="document-tree" :aria-label="label">
    <DocumentTreeBranch v-if="visibleNodes.length" :nodes="visibleNodes" :selected="selected"
      :expanded="visibleExpanded" :filtering="!!term" :toggle-label="toggleLabel" @activate="activate" @toggle="toggle" />
    <p v-else class="empty-tree" role="status">{{ term ? noMatchesText : emptyText }}</p>
  </section>
</template>

<style scoped>
.document-tree {
  border: 1px solid var(--zj-border);
  border-top-color: var(--zj-border, #2426251c);
  border-radius: var(--zj-radius);
  padding: 6px 6px 0;
}
.empty-tree { margin: 5px 4px 11px; color: var(--zj-muted); font-size: var(--zj-text-caption, 12px); }
</style>
