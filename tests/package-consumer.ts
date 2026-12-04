import { h } from 'vue'
import { DocumentTree, MetricCard, type DocumentNode } from 'reagle-ui'
import 'reagle-ui/style.css'

const nodes: DocumentNode[] = [{ id: 'demo', label: 'Example' }]

export const examples = [
  h(MetricCard, { label: 'Executions', value: 340, change: '204%' }),
  h(DocumentTree, { nodes, modelValue: 'demo' }),
]
