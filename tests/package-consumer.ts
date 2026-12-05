import { h, withDirectives } from 'vue'
import { AppShell, Button, Checkbox, Dialog, DocumentTree, IconRail, MetricCard, RailFlyout, SelectField, ShortcutCard, SidebarToggle, SurfacePanel, Switch, Tabs, TextField, vTooltip, ZhijianIcons, type DocumentNode, type RailFlyoutMenu, type SelectOption, type ShortcutItem } from 'zhijian-ui'
import 'zhijian-ui/style.css'

const nodes: DocumentNode[] = [{ id: 'demo', label: 'Example' }]

const choices: readonly SelectOption[] = [{ value: 'compact', label: '紧凑' }]

const shortcuts: readonly ShortcutItem[] = [{ id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon, description: '打开首页' }]

const flyout: RailFlyoutMenu = {
  title: '工作台', groups: [{ label: '工作区', items: [{ id: 'overview', label: '总览', icon: ZhijianIcons.HomeIcon }] }],
  selected: 'overview',
}

const tooltip: NonNullable<Parameters<NonNullable<typeof vTooltip.mounted>>[1]['arg']> = 'bottom'

type FlyoutTrigger = Parameters<NonNullable<InstanceType<typeof RailFlyout>['$slots']['default']>>[0]

export function resetSidebar(shell: InstanceType<typeof AppShell>) {
  shell.scrollSidebarToTop()
}

export const examples = [
  h(ShortcutCard, { items: shortcuts, onSelect: (id: string) => id }),
  h(Dialog, { open: false, title: '编辑账目', size: 'lg', dismissible: false, 'onUpdate:open': (open: boolean) => void open }),
  h(SurfacePanel, { corners: 'all' }),
  withDirectives(h('button', '完成'), [[vTooltip, '返回预览', tooltip]]),
  h(Button, { variant: 'primary', size: 'sm', type: 'submit', loading: true }),
  h(Switch, { modelValue: true, hideLabel: true, label: '自动刷新' }),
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
  h(RailFlyout, { menu: flyout, onSelect: (id: string) => id }, {
    default: ({ triggerAttrs, close }: FlyoutTrigger) => h('button', { ...triggerAttrs, onClick: close }, '工作台'),
  }),
  h(IconRail, {
    flyouts: { home: flyout }, settingsFlyout: flyout,
    onSubselect: (id: string, childId: string) => [id, childId],
    items: [{ id: 'home', label: '工作台', icon: ZhijianIcons.HomeIcon }],
    modelValue: 'home', currentKind: 'location', onSelect: (id: string) => id,
  }),
]
