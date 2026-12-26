import { h, withDirectives } from 'vue'
import {
    ActionMenu,
    AppShell,
    Button,
    Checkbox,
    Dialog,
    ContextMenu,
    DocumentTree,
    IconRail,
    Kbd,
    MetricBreakdown,
    MetricCard,
    PageHeading,
    RailFlyout,
    SegmentedControl,
    SelectField,
    ShortcutCard,
    SidebarToggle,
    StatusBadge,
    SurfacePanel,
    Switch,
    Tabs,
    TextField,
    Pagination,
    vTooltip,
    ZhijianIcons,
    type ActionMenuItem,
    type DocumentNode,
    type RailFlyoutMenu,
    type SegmentOption,
    type SelectOption,
    type ShortcutItem,
    type StatusTone,
} from 'zhijian-ui'
import {
    ConfirmDialog,
    DataTable,
    DateTimeField,
    Disclosure,
    FileField,
    ProgressIndicator,
    TextareaField,
    type DataTableColumn,
    type DataTableRow,
    ActivityStrip,
    TrendChart,
    type TrendPoint,
    DotDistributionChart,
    IconButton,
    IndicatorDot,
    InlineNotice,
    IsometricBarChart,
    MessageHost,
    QueueItem,
    SearchField,
    SectionHeader,
    SidebarNav,
    StatusRow,
    createMessageQueue,
    type MessageAction,
    type MessageOptions,
    type ActivityMark,
    type DotDistributionPoint,
    type MetricComparison,
} from 'zhijian-ui'
import 'zhijian-ui/style.css'

const nodes: DocumentNode[] = [
    { id: 'demo', label: 'Example' },
    { id: 'empty', label: '空文件夹', kind: 'folder' },
    { id: 'note', label: '笔记', kind: 'document' },
]

const segments: readonly SegmentOption[] = [{ value: 'chart', label: '图表', icon: ZhijianIcons.ActivityIcon }]
const statusTone: StatusTone = 'pending'

const choices: readonly SelectOption[] = [{ value: 'compact', label: '紧凑' }]

const shortcuts: readonly ShortcutItem[] = [
    { id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon, description: '打开首页' },
]

const flyout: RailFlyoutMenu = {
    title: '工作台',
    groups: [{ items: [{ id: 'overview', label: '总览', icon: ZhijianIcons.HomeIcon }] }],
    selected: 'overview',
    icon: ZhijianIcons.HomeIcon,
    closeLabel: '关闭菜单',
    pinOnClick: true,
    renderContent: ({ open, close }) => (open ? h('button', { onClick: close }, '总览') : null),
}

const tooltip: NonNullable<Parameters<NonNullable<typeof vTooltip.mounted>>[1]['arg']> = 'bottom'

type FlyoutTrigger = Parameters<NonNullable<InstanceType<typeof RailFlyout>['$slots']['default']>>[0]
type ActionMenuTrigger = Parameters<NonNullable<InstanceType<typeof ActionMenu>['$slots']['default']>>[0]
type PageHeadingDescription = NonNullable<InstanceType<typeof PageHeading>['$slots']['description']>
const pageHeadingDescription: PageHeadingDescription = () => [h('nav', '根目录')]
const sidebarItemChildren: NonNullable<InstanceType<typeof SidebarNav>['$slots']['item-children']> = ({ id }) => [
    h('ul', [h('li', id.toUpperCase())]),
]
const sidebarItemActions: NonNullable<InstanceType<typeof SidebarNav>['$slots']['item-actions']> = ({ id }) => [
    h('button', { type: 'button', 'aria-label': id.toUpperCase() }),
]

export function resetSidebar(shell: InstanceType<typeof AppShell>) {
    shell.scrollSidebarToTop()
}

export const examples = [
    h(DateTimeField, {
        label: 'Month',
        type: 'month',
        modelValue: '2026-12',
        pickerLocale: 'en-US',
        pickerLabel: 'Choose month',
        pickerLabels: { previousYear: 'Previous year', timeHeading: 'Choose a time', hour: 'Hour', confirm: 'Apply' },
    }),
    h(DateTimeField, { label: 'Time', type: 'time', modelValue: '07:30', presentation: 'large' }),
    h(TextareaField, { label: '备注', rows: 3, modelValue: '', error: '请填写说明' }),
    h(FileField, {
        label: '文件',
        accept: '.json',
        chooseLabel: 'Browse',
        emptyLabel: 'None',
        clearLabel: 'Remove',
        clearAriaLabel: 'Remove file',
        modelValue: null,
        'onUpdate:modelValue': (file: File | null) => void file,
    }),
    h(Disclosure, { summary: '查看说明', open: false }, () => '详细说明'),
    h(ConfirmDialog, {
        title: '确认清除',
        description: '只清除示例',
        closeLabel: '关闭确认弹窗',
        cancelLabel: '保留示例',
        open: true,
        busy: false,
        onConfirm: () => {},
    }),
    h(DataTable, {
        label: '明细',
        scrollLabel: 'Horizontally scrollable breakdown',
        columns: [{ key: 'net', label: '净额', numeric: true }] satisfies DataTableColumn[],
        rows: [{ id: 1, cells: { net: -8 } }] satisfies DataTableRow[],
    }),
    h(ProgressIndicator, { label: '总体进度', percent: null, missingLabel: '待补录', shape: 'ring' }),
    h(ShortcutCard, { items: shortcuts, onSelect: (id: string) => id }),
    h(Dialog, { open: false, title: '阅读', size: 'viewport', chrome: 'floating-close', closeLabel: '退出阅读' }),
    h(Dialog, {
        open: false,
        title: '编辑账目',
        size: 'lg',
        dismissible: false,
        'onUpdate:open': (open: boolean) => void open,
        onClosed: () => {},
    }),
    h(SurfacePanel, { corners: 'all', variant: 'quiet' }),
    h(PageHeading, { title: '文档' }, { description: pageHeadingDescription }),
    withDirectives(h('button', '完成'), [[vTooltip, '返回预览', tooltip]]),
    h(Button, { variant: 'primary', size: 'sm', type: 'submit', loading: true }),
    h(Button, { variant: 'outline', outlineStyle: 'dashed' }),
    h(SegmentedControl, {
        modelValue: 'chart',
        options: segments,
        label: '视图',
        variant: 'dark',
        presentation: 'icon',
        'onUpdate:modelValue': (value: string) => value,
    }),
    h(StatusBadge, { variant: 'raised', tone: statusTone, dot: true }, () => '待确认'),
    h(Kbd, null, () => 'Esc'),
    h(Switch, { modelValue: true, hideLabel: true, label: '自动刷新' }),
    h(Checkbox, { modelValue: false, label: '包含归档', disabled: true }),
    h(Checkbox, {
        modelValue: false,
        label: '包含已完成待办',
        size: 'sm',
        'onUpdate:modelValue': (value: boolean) => value,
    }),
    h(SelectField, { modelValue: 'compact', options: choices, label: '显示密度', truncate: true }),
    h(SearchField, { modelValue: '', label: '搜索记录', placeholder: '输入关键词', maxlength: 80 }),
    h(TextField, { modelValue: '', type: 'email', label: '邮箱', error: '请输入邮箱' }),
    h(TextField, { modelValue: '128.50', label: 'Unit price', presentation: 'large', inputmode: 'decimal', size: 12 }),
    h(TextField, { modelValue: '30', label: 'Minutes', size: 'lg' }),
    h(
        AppShell,
        { headerPlacement: 'content', sidebarOpen: false, keepSidebarMounted: true },
        {
            header: () => h(SidebarToggle, { expanded: false, expandLabel: '显示导航', onToggle: () => {} }),
            sidebar: () => h('nav', 'Navigation'),
        },
    ),
    h(Pagination, {
        label: '结果分页',
        modelValue: 2,
        pageCount: 8,
        'onUpdate:modelValue': (page: number) => {
            void page
        },
    }),
    h(Pagination, {
        label: '服务端分页',
        modelValue: 1,
        size: 'sm',
        hasNextPage: true,
        disabled: false,
        nextLabel: 'Next page',
        pageLabel: (page, total) => (total ? `${page}/${total}` : `Page ${page}`),
    }),
    h(Tabs, { items: [{ id: 'workflows', label: 'Workflows' }], modelValue: 'workflows', focusPanel: false }),
    h(Tabs, { items: [{ id: 'workflows', label: 'Workflows' }], modelValue: 'workflows', variant: 'compact' }),
    h(MetricBreakdown, { label: '经营指标', items: [{ id: 'net', label: '净收益', value: '-8 币' }] }),
    h(MetricCard, { label: 'Executions', value: 340, change: '204%' }),
    h(MetricCard, {
        label: '同步量',
        value: 12,
        unit: '项',
        variant: 'plain',
        comparison: { value: '-2 项', baseline: '较上一周期', direction: 'down' } satisfies MetricComparison,
    }),
    h(
        SectionHeader,
        { as: 'h3', title: '工作流', description: '近期任务' },
        { badge: () => h('span', '3'), actions: () => h(Button, null, () => '刷新') },
    ),
    h(InlineNotice, { tone: 'pending' }, () => '同步尚未完成'),
    h(MessageHost, { queue: createMessageQueue(), dismissLabel: (text: string) => `Dismiss: ${text}` }),
    h(MessageHost, {
        queue: createMessageQueue(),
        placement: 'top-end',
        icon: ZhijianIcons.AlarmClockIcon,
        onDismiss: (_id: number) => {},
    }),
    h(
        IconButton,
        { label: '通知，有未读', icon: ZhijianIcons.UpdatesIcon, onClick: (event: MouseEvent) => event },
        { indicator: () => h(IndicatorDot, { tone: 'warning' }) },
    ),
    h(
        QueueItem,
        {
            variant: 'glass',
            as: 'li',
            title: '同步',
            summary: '需要确认',
            reference: 'RQ-01',
            time: '12 分钟前',
            modelValue: true,
            'onUpdate:modelValue': (value: boolean) => value,
        },
        () => '等待确认',
    ),
    h(
        StatusRow,
        { as: 'li', title: '备份', status: '已完成', tone: 'success' },
        {
            activity: () =>
                h(ActivityStrip, {
                    label: '从旧至新',
                    items: [{ id: 'previous', label: '昨日缺失', state: 'missing' }] satisfies readonly ActivityMark[],
                }),
        },
    ),
    h(IsometricBarChart, {
        label: '立体运行分布',
        highlightedEventId: 'a',
        currentMarker: '当前',
        points: [
            { id: 'a', label: '08:00', actual: 1, planned: 3, current: true },
        ] satisfies readonly DotDistributionPoint[],
    }),
    h(TrendChart, {
        label: '趋势',
        lineLabel: '访问',
        barLabel: '下单',
        points: [{ id: 'm1', label: '周一', line: 19, bar: null }] satisfies readonly TrendPoint[],
    }),
    h(DotDistributionChart, {
        label: '运行分布',
        highlightedEventId: 'm1',
        currentMarker: '当前 11:02',
        points: [
            { id: 'm1', label: '周一', tickLabel: '一', actual: null, planned: 2, current: true },
        ] satisfies readonly DotDistributionPoint[],
    }),
    h(ContextMenu, { onChoose: (id: string, action: string) => id + action }),
    h(DocumentTree, {
        nodes,
        explorer: true,
        editingId: 'demo',
        editLabel: '名称',
        onCommit: (name: string) => name,
        modelValue: 'demo',
        expanded: [],
        toggleLabel: (label, expanded) => `${expanded ? 'Collapse' : 'Expand'} ${label}`,
        label: '目录',
        emptyText: '目录为空',
        noMatchesText: '无匹配结果',
    }),
    h(ZhijianIcons.WalletIcon, { class: 'zj-icon' }),
    h(ZhijianIcons.CloudCheckIcon, { class: 'zj-icon' }),
    h(IconButton, { label: '搜索', icon: ZhijianIcons.SearchIcon }),
    h(IconButton, { label: '在浏览器中打开', icon: ZhijianIcons.GlobeIcon }),
    h(IconButton, { label: '源码', icon: ZhijianIcons.CodeIcon }),
    h(IconButton, { label: '重命名', icon: ZhijianIcons.PencilIcon }),
    h(IconButton, { label: '更多操作', icon: ZhijianIcons.MoreHorizontalIcon }),
    h(IconButton, { label: '新增文档', icon: ZhijianIcons.FilePlusIcon }),
    h(IconButton, { label: '新增文件夹', icon: ZhijianIcons.FolderPlusIcon }),
    h(
        RailFlyout,
        { menu: flyout, onSelect: (id: string) => id },
        {
            default: ({ triggerAttrs, toggleMenu }: FlyoutTrigger) =>
                h('button', { ...triggerAttrs, onClick: toggleMenu }, '工作台'),
        },
    ),
    h(
        SidebarNav,
        {
            groups: flyout.groups,
            modelValue: 'overview',
            onPrepare: (id: string) => id,
            itemExpanded: (id) => (id === 'overview' ? true : undefined),
        },
        { 'item-actions': sidebarItemActions, 'item-children': sidebarItemChildren },
    ),
    h(
        ActionMenu,
        {
            label: '卡片操作',
            items: [{ id: 'edit', label: '编辑' }] satisfies readonly ActionMenuItem[],
            onSelect: (id: string) => id,
        },
        {
            default: ({ triggerAttrs, openMenu }: ActionMenuTrigger) =>
                h('button', { ...triggerAttrs, onClick: openMenu }, '更多操作'),
        },
    ),
    h(IconRail, {
        flyouts: { home: flyout },
        onPrepare: (id: string) => id,
        settingsFlyout: flyout,
        onSubselect: (id: string, childId: string) => [id, childId],
        items: [{ id: 'home', label: '工作台', icon: ZhijianIcons.HomeIcon }],
        modelValue: 'home',
        currentKind: 'location',
        onSelect: (id: string) => id,
    }),
]

const demoMessages = createMessageQueue()
const messageAction: MessageAction = { label: '撤销', onClick: (event) => event.preventDefault() }
const messageOptions: MessageOptions = {
    tone: 'warning',
    duration: 0,
    action: messageAction,
    secondaryAction: messageAction,
}
const messageId = demoMessages.show('等待核对', messageOptions)
if (messageId !== undefined) demoMessages.dismiss(messageId)
