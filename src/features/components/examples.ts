import type { ActivityMark, DocumentNode, DotDistributionPoint } from '../../ui'

// Catalog fixtures stay local to the component gallery, never the workspace.
export const sampleDocuments: readonly DocumentNode[] = [
  { id: 'workspace', label: '个人资料', children: [
    { id: 'notes', label: '笔记', kind: 'folder', count: 2, children: [
      { id: 'reading', label: '读书笔记', kind: 'document' },
      { id: 'ideas', label: '灵感随记', kind: 'document' },
    ] },
    { id: 'references', label: '参考素材', kind: 'document' },
    { id: 'archive', label: '已归档', kind: 'folder' },
  ] },
]

const actualRuns = [1, 2, 1, 1, 1, 9, 6, 2, 1, 1, 2, 3, 2, 2, 3, 4, 5, 7, 9, 12, 14, 11, 8, 0]
const plannedRuns: Record<number, number> = { 22: 4, 23: 9, 24: 1, 26: 1, 27: 3, 28: 1, 30: 1, 32: 1, 34: 4, 35: 1, 36: 5, 37: 1, 39: 1, 41: 1, 42: 1, 44: 3, 45: 1, 47: 1 }
export const sampleCurrentTime = '11:02'
export const sampleEventId = '19'
export const sampleDotPoints: readonly DotDistributionPoint[] = Array.from({ length: 49 }, (_, index) => {
  const hour = String(Math.floor(index / 2)).padStart(2, '0')
  return {
    id: String(index), label: `${hour}:${index % 2 ? '30' : '00'}`, tickLabel: index % 6 === 0 ? hour : '',
    actual: index === 8 ? null : actualRuns[index] ?? 0, planned: plannedRuns[index] ?? 0,
    current: index === 22, event: String(index) === sampleEventId ? '有 1 次需要复查' : undefined,
  }
})

export function sampleActivity(runs: string): ActivityMark[] {
  return Array.from(runs, (run, index) => ({
    id: String(index),
    label: run === '1' ? '正常' : run === '0' ? '异常' : '缺失',
    state: run === '1' ? 'normal' : run === '0' ? 'issue' : 'missing',
  }))
}
