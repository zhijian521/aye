import type { DocumentNode } from '../../ui'

// Catalog fixtures stay local to the component gallery, never the workspace.
export const sampleDocuments: readonly DocumentNode[] = [
  { id: 'workspace', label: '个人资料', count: 12, children: [
    { id: 'notes', label: '笔记', count: 2, children: [
      { id: 'reading', label: '读书笔记', count: 4 },
      { id: 'ideas', label: '灵感随记', count: 3 },
    ] },
    { id: 'references', label: '参考素材', count: 4 },
    { id: 'archive', label: '已归档', count: 5 },
  ] },
]
