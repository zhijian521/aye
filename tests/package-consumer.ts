import { h } from 'vue'
import { AppShell, Button, Checkbox, DocumentTree, IconRail, MetricCard, SelectField, ShortcutCard, SidebarToggle, SurfacePanel, Switch, Tabs, TextField, ZhijianIcons, type DocumentNode, type SelectOption, type ShortcutItem } from 'zhijian-ui'
import 'zhijian-ui/style.css'

const nodes: DocumentNode[] = [{ id: 'demo', label: 'Example' }]

const choices: readonly SelectOption[] = [{ value: 'compact', label: '紧凑' }]

const shortcuts: readonly ShortcutItem[] = [{ id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon, description: '打开首页' }]

export function resetSidebar(shell: InstanceType<typeof AppShell>) {
  shell.scrollSidebarToTop()
}

export const examples = [
  h(ShortcutCard, { items: shortcuts, onSelect: (id: string) => id }),
  h(SurfacePanel, { corners: 'all' }),
  h(Button, { variant: 'primary', size: 'sm', type: 'submit', loading: true }),
  h(Switch, { modelValue: true, label: '自动刷新' }),
  h(Checkbox, { modelValue: false, label: '包含归档', disabled: true }),
  h(SelectField, { modelValue: 'compact', options: choices, label: '显示密度' }),
  h(TextField, { modelValue: '', type: 'email', label: '邮箱', error: '请输入邮箱' }),
  h(AppShell, { headerPlacement: 'content', sidebarOpen: false, keepSidebarMounted: true }, {
    header: () => h(SidebarToggle, { expanded: false, expandLabel: '显示导航', onToggle: () => {} }),
    sidebar: () => h('nav', 'Navigation'),
  }),
  h(Tabs, { items: [{ id: 'workflows', label: 'Workflows' }], modelValue: 'workflows', focusPanel: false }),
  h(MetricCard, { label: 'Executions', value: 340, change: '204%' }),
  h(DocumentTree, { nodes, modelValue: 'demo' }),
  h(IconRail, {
    items: [{ id: 'home', label: '工作台', icon: ZhijianIcons.HomeIcon }],
    modelValue: 'home', currentKind: 'location', onSelect: (id: string) => id,
  }),
]
