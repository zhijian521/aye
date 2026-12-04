import { h } from 'vue'
import { DocumentTree, IconRail, MetricCard, ZhijianIcons, type DocumentNode } from 'zhijian-ui'
import 'zhijian-ui/style.css'

const nodes: DocumentNode[] = [{ id: 'demo', label: 'Example' }]

export const examples = [
  h(MetricCard, { label: 'Executions', value: 340, change: '204%' }),
  h(DocumentTree, { nodes, modelValue: 'demo' }),
  h(IconRail, {
    items: [{ id: 'home', label: '工作台', icon: ZhijianIcons.HomeIcon }],
    modelValue: 'home', currentKind: 'location', onSelect: (id: string) => id,
  }),
]
