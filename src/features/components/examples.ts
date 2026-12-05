import type { ActivityMark, BarChartPoint, DocumentNode, DotDistributionPoint } from '../../ui'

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

export const sampleDotPoints: readonly DotDistributionPoint[] = [1, 0, 2, 4, 6, 9, 8, 4, 2, 0, 0, 0].map((actual, index) => ({
  id: String(index), label: `${String(index * 2).padStart(2, '0')}:00`,
  tickLabel: String(index * 2).padStart(2, '0'), actual: index === 2 ? null : actual,
  planned: index >= 9 ? [3, 5, 2][index - 9] : 0, current: index === 8, event: index === 6 ? '有 1 次需要复查' : undefined,
}))

export const sampleBarPoints: readonly BarChartPoint[] = [
  { id: 'm1', label: '周一', value: 8 },
  { id: 'm2', label: '周二', value: -4 },
  { id: 'm3', label: '周三', value: 0 },
  { id: 'm4', label: '周四', value: null },
  { id: 'm5', label: '周五', value: 11 },
  { id: 'm6', label: '周六', value: 6 },
  { id: 'm7', label: '周日', value: -6 },
]

export function sampleActivity(runs: string): ActivityMark[] {
  return Array.from(runs, (run, index) => ({
    id: String(index),
    label: run === '1' ? '正常' : run === '0' ? '异常' : '缺失',
    state: run === '1' ? 'normal' : run === '0' ? 'issue' : 'missing',
  }))
}
