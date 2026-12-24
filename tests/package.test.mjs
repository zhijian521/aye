import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { createRenderer, createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import {
    ConfirmDialog,
    DataTable,
    DateTimeField,
    Disclosure,
    FileField,
    ProgressIndicator,
    TextareaField,
    ActivityStrip,
    TrendChart,
    DotDistributionChart,
    IconButton,
    IndicatorDot,
    InlineNotice,
    IsometricBarChart,
    MessageHost,
    QueueItem,
    SectionHeader,
    StatusRow,
    createMessageQueue,
} from 'zhijian-ui'
import {
    ActionMenu,
    AppShell,
    Button,
    Checkbox,
    CountBadge,
    Dialog,
    IconRail,
    Kbd,
    MetricBreakdown,
    MetricCard,
    ProfileHeader,
    RailFlyout,
    SegmentedControl,
    SelectField,
    ShortcutCard,
    SidebarToggle,
    StatusBadge,
    SurfacePanel,
    Switch,
    Tabs,
    Pagination,
    TextField,
    ZhijianIcons,
} from 'zhijian-ui'

async function render(component, props) {
    return renderToString(createSSRApp({ render: () => h(component, props) }))
}

function mount(component, props, slots) {
    const { createApp } = createRenderer({
        createElement(tag) {
            const node = {
                tag,
                scrollTo: (...position) => {
                    node.scrollPosition = position
                },
            }
            return node
        },
        createText: () => ({}),
        createComment: () => ({}),
        insert: (child, parent) => (parent.children ??= []).push(child),
        patchProp: (node, key, _previous, value) => {
            node[key] = value
        },
        setElementText: () => {},
    })
    const container = {}
    createApp({
        render: () =>
            h(
                component,
                {
                    ...props,
                    ref: (instance) => {
                        container.instance = instance
                    },
                },
                slots,
            ),
    }).mount(container)
    return container
}

function findNode(node, predicate) {
    if (predicate(node)) return node
    for (const child of node.children ?? []) {
        const match = findNode(child, predicate)
        if (match) return match
    }
}

test('Pagination marks the current number, folds long ranges and does not invent server pages', async () => {
    const numbers = (html) =>
        [...html.matchAll(/<button[^>]*aria-label="第 (\d+) 页"/g)].map(([, page]) => Number(page))
    const known = await render(Pagination, { modelValue: 14, label: 'Known pages', pageCount: 30 })
    assert.match(known, /<nav[^>]*aria-label="Known pages"/)
    assert.match(known, /<button(?=[^>]*aria-label="第 14 页")(?=[^>]*aria-current="page")/)
    assert.deepEqual(numbers(known), [1, 13, 14, 15, 30])
    assert.equal((known.match(/>…<\/span>/g) ?? []).length, 2)
    const unknown = await render(Pagination, { modelValue: 2, label: 'Remote pages', hasNextPage: true })
    assert.deepEqual(numbers(unknown), [1, 2, 3])
    assert.doesNotMatch(unknown, /共 .* 页/)
    const boundary = await render(Pagination, { modelValue: 1, label: 'Remote pages', hasNextPage: false })
    assert.deepEqual(numbers(boundary), [1])
    assert.match(boundary, /<button(?=[^>]*aria-label="下一页")(?=[^>]*aria-disabled="true")/)
})

test('Dialog names the native modal using its own heading and describes its disabled close control', async () => {
    const html = await render(Dialog, { open: false, title: '编辑账目', description: '修改记录', dismissible: false })
    assert.match(
        html,
        /<dialog[^>]*aria-labelledby="([^"]+)" aria-describedby="([^"]+)"[^>]*>.*?<h2[^>]*id="\1"[^>]*>编辑账目<\/h2>.*?<p[^>]*id="\2"[^>]*>修改记录<\/p>/s,
    )
    assert.match(html, /<button[^>]*aria-label="关闭弹窗"[^>]*disabled/)
})

test('localizable components accept host copy without requiring an i18n provider', async () => {
    const dialog = await render(Dialog, { open: false, title: 'Editor', closeLabel: 'Close editor' })
    assert.match(dialog, /aria-label="Close editor"/)
    const confirm = await render(ConfirmDialog, {
        open: false,
        title: 'Remove backup?',
        description: 'This cannot be undone',
        closeLabel: 'Close confirmation',
        cancelLabel: 'Keep it',
    })
    assert.match(confirm, /aria-label="Close confirmation"/)
    assert.match(confirm, />Keep it</)
    const field = {
        label: 'Backup file',
        chooseLabel: 'Browse',
        emptyLabel: 'No backup',
        clearLabel: 'Remove',
        clearAriaLabel: 'Remove backup',
    }
    const empty = await render(FileField, { ...field, modelValue: null })
    assert.match(empty, />Browse</)
    assert.match(empty, />No backup</)
    const selected = await render(FileField, { ...field, modelValue: new File(['{}'], 'backup.json') })
    assert.match(selected, /aria-label="Remove backup"/)
    assert.match(selected, />Remove</)
    const defaults = await render(FileField, { label: '备份', modelValue: null })
    assert.match(defaults, />选择文件</)
    assert.match(defaults, />未选择文件</)
    const queue = createMessageQueue()
    queue.show('Saved', { duration: 0 })
    const message = await render(MessageHost, { queue, dismissLabel: (text) => `Dismiss: ${text}` })
    assert.match(message, /aria-label="Dismiss: Saved"/)
    queue.clear()
})

test('SurfacePanel preserves the original two corners and can render all four', async () => {
    const corners = (html) =>
        [...html.matchAll(/panel-corner corner-([\w-]+)[^>]*aria-hidden="true"/g)].map((match) => match[1])
    assert.deepEqual(corners(await render(SurfacePanel)), [])
    assert.deepEqual(corners(await render(SurfacePanel, { corners: true })), ['top-left', 'bottom-left'])
    assert.deepEqual(corners(await render(SurfacePanel, { corners: 'all' })), [
        'top-left',
        'bottom-left',
        'top-right',
        'bottom-right',
    ])
})

test('ShortcutCard associates descriptions uniquely across cards and emits the activated item ID', async () => {
    const items = [
        { id: 'settings', label: 'Settings', description: 'Edit preferences' },
        { id: 'home', label: 'Home' },
    ]
    const html = await renderToString(
        createSSRApp({ render: () => h('main', [h(ShortcutCard, { items }), h(ShortcutCard, { items })]) }),
    )
    const descriptions = [
        ...html.matchAll(/<button[^>]*aria-describedby="([^"]+)".*?<p[^>]*id="\1"[^>]*>Edit preferences<\/p>/g),
    ].map((match) => match[1])
    assert.equal(descriptions.length, 2)
    assert.notEqual(...descriptions)
    assert.equal((html.match(/aria-describedby=/g) ?? []).length, 2)
    assert.equal((html.match(/panel-corner/g) ?? []).length, 8)
    const selected = []
    const container = mount(ShortcutCard, { items, onSelect: (id) => selected.push(id) })
    const button = findNode(container, (node) => node.tag === 'button' && node['aria-describedby'])
    button.onClick()
    assert.deepEqual(selected, ['settings'])
})

test('the package renders components and exports icons', async () => {
    const metric = await render(MetricCard, { label: 'Executions', value: 340, change: '204%' })
    assert.match(metric, /Executions/)
    assert.match(metric, />340<\/strong>/)
    assert.match(metric, /204%/)
    assert.match(await render(CountBadge, { count: 0 }), />0<\/span>/)
    const icon = await render(ZhijianIcons.HomeIcon, {})
    assert.match(icon, /viewBox="0 0 24 24"[^>]*aria-hidden="true"/)
    assert.match(icon, /fill="var\(--zj-icon-outline,[^"]+" fill-opacity="0\.36"/)
    assert.match(icon, /stroke="var\(--zj-icon-detail,/)
    const split = await render(ZhijianIcons.StatusIcon, {})
    assert.match(split, /stroke="var\(--zj-icon-outline,/)
    assert.match(split, /stroke="var\(--zj-icon-detail,/)
    for (const name of [
        'CodeIcon',
        'PencilIcon',
        'MoreHorizontalIcon',
        'FilePlusIcon',
        'FolderPlusIcon',
        'AlarmClockIcon',
        'CalendarPlusIcon',
        'CloudCheckIcon',
        'ShieldCheckIcon',
        'WarningIcon',
    ]) {
        const glyph = await render(ZhijianIcons[name], {})
        assert.match(glyph, /aria-hidden="true"/, name)
        assert.match(glyph, /var\(--zj-icon-detail,/, name)
        assert.match(glyph, /var\(--zj-icon-outline,/, name)
    }
    for (const name of ['SearchIcon', 'CloseIcon', 'CheckIcon', 'ChevronDownIcon', 'RestoreWindowIcon']) {
        const glyph = await render(ZhijianIcons[name], {})
        assert.match(glyph, /aria-hidden="true"/, name)
        assert.match(glyph, /stroke-width="var\(--zj-icon-stroke-width,/, name)
        assert.equal((glyph.match(/<path /g) ?? []).length, 1, name)
        assert.doesNotMatch(glyph, /var\(--zj-icon-outline,/, name)
    }
})

test('Button defaults to a non-submit action and exposes its loading and disabled states', async () => {
    assert.match(await render(Button), /<button[^>]*type="button"/)
    const busy = await renderToString(
        createSSRApp({
            render: () => h(Button, { type: 'submit', loading: true }, () => 'Save'),
        }),
    )
    assert.match(busy, /type="submit" aria-busy="true" aria-disabled="true"/)
    assert.doesNotMatch(busy, / disabled(?:[ =>]|$)/)
    assert.match(busy, /button-spinner.*Save/)
    assert.match(await render(Button, { disabled: true }), /type="button" disabled/)
})

test('a loading submit button cancels the native action and does not emit click', () => {
    const handled = []
    const onClick = (event) => handled.push(event)
    const event = {
        defaultPrevented: false,
        preventDefault() {
            this.defaultPrevented = true
        },
    }
    const loading = findNode(mount(Button, { type: 'submit', loading: true, onClick }), (node) => node.tag === 'button')
    loading.onClick(event)
    assert.equal(event.defaultPrevented, true)
    assert.deepEqual(handled, [])

    const ready = findNode(mount(Button, { type: 'submit', onClick }), (node) => node.tag === 'button')
    const readyEvent = { ...event, defaultPrevented: false }
    ready.onClick(readyEvent)
    assert.equal(readyEvent.defaultPrevented, false)
    assert.deepEqual(handled, [readyEvent])
})

test('Switch and Checkbox retain native input state, a visible label and form attributes', async () => {
    const checked = await render(Switch, {
        modelValue: true,
        label: 'Auto-refresh',
        description: 'Keeps data current',
        name: 'refresh',
    })
    assert.match(
        checked,
        /<label.*<input[^>]*name="refresh"[^>]*role="switch"[^>]*type="checkbox"[^>]*aria-describedby="([^"]+)".*checked.*Auto-refresh.*id="\1".*Keeps data current/,
    )
    const compact = await render(Switch, { modelValue: false, label: 'Compact switch', hideLabel: true })
    assert.match(
        compact,
        /<label[^>]*is-compact.*<input[^>]*role="switch".*class="switch-label"[^>]*>Compact switch<\/span>/,
    )
    const disabled = await render(Checkbox, { modelValue: false, label: 'Include archived', disabled: true })
    assert.match(disabled, /<input[^>]*type="checkbox" disabled.*Include archived/)
    assert.doesNotMatch(disabled, /role="switch"| checked|is-sm/)
    const small = await render(Checkbox, {
        modelValue: true,
        label: 'Include completed',
        size: 'sm',
        name: 'completed',
    })
    assert.match(
        small,
        /<label[^>]*is-sm[^>]*>.*<input[^>]*name="completed"[^>]*type="checkbox"[^>]*checked.*Include completed/,
    )
    assert.doesNotMatch(small, /<input[^>]*\ssize=/)
})

test('SelectField keeps native options, placeholder and form attributes', async () => {
    const html = await render(SelectField, {
        label: 'Density',
        id: 'density',
        name: 'view-density',
        required: true,
        modelValue: 'compact',
        multiple: true,
        size: 4,
        placeholder: 'Choose a density',
        options: [
            { value: 'compact', label: 'Compact' },
            { value: 'custom', label: 'Custom', disabled: true },
        ],
    })
    assert.match(
        html,
        /<label[^>]*for="density"[^>]*>Density<\/label>.*<select[^>]*id="density"[^>]*name="view-density"[^>]*required/,
    )
    assert.doesNotMatch(html, /<select[^>]*\s(?:multiple|size)(?:\s|=|>)/)
    assert.match(html, /<option[^>]*value(?:="")? disabled[^>]*>Choose a density/)
    assert.match(html, /<option[^>]*value="compact" selected[^>]*>Compact/)
    assert.match(html, /<option[^>]*value="custom" disabled[^>]*>Custom/)
})

test('TextField links its rendered error to the input and preserves external descriptions', async () => {
    const html = await render(TextField, {
        label: 'Name',
        type: 'text',
        modelValue: '',
        error: 'Name is required',
        'aria-describedby': 'extra',
        maxlength: 30,
    })
    assert.match(
        html,
        /for="([^"]+)"[^>]*>Name<\/label>.*<input[^>]*maxlength="30"[^>]*aria-invalid="true"[^>]*id="\1"/,
    )
    assert.match(html, /aria-describedby="([^ ]+) extra".*id="\1".*Name is required/)
})

test('text-only tab panels are keyboard reachable, with an opt-out for focusable panel content', async () => {
    const props = { modelValue: 'workflows', items: [{ id: 'workflows', label: 'Workflows' }] }
    assert.match(await render(Tabs, props), /role="tabpanel"[^>]*tabindex="0"/)
    assert.doesNotMatch(await render(Tabs, { ...props, focusPanel: false }), /role="tabpanel"[^>]*tabindex=/)
})

test('compact tabs retain the tablist and selected panel semantics', async () => {
    const props = { modelValue: 'workflows', items: [{ id: 'workflows', label: 'Workflows' }] }
    assert.doesNotMatch(await render(Tabs, props), /is-compact/)
    const html = await render(Tabs, { ...props, variant: 'compact' })
    assert.match(html, /class="tabs is-compact"/)
    assert.match(html, /role="tablist"/)
    assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"/)
    assert.match(html, /role="tabpanel"[^>]*tabindex="0"/)
})

test('the optional AppShell header sits above the sidebar and outside the main content', async () => {
    const html = await renderToString(
        createSSRApp({
            render: () =>
                h(AppShell, null, {
                    header: () => h('span', 'Workspace toolbar'),
                    sidebar: () => h('nav', 'Workspace navigation'),
                    default: () => h('div', 'Workspace page'),
                }),
        }),
    )
    assert.match(
        html.replaceAll(/<!--.*?-->/g, ''),
        /class="shell-header"[^>]*><span>Workspace toolbar<\/span><\/div><aside[^>]*>.*<main[^>]*><div>Workspace page/,
    )
    assert.doesNotMatch(html, /has-content-header/)
    assert.doesNotMatch(await render(AppShell), /shell-header|has-header/)
})

test('AppShell can opt into a content-column toolbar without requiring a sidebar', async () => {
    const html = await renderToString(
        createSSRApp({
            render: () =>
                h(
                    AppShell,
                    { headerPlacement: 'content', contentTag: 'div' },
                    {
                        header: () => h('button', 'Panel action'),
                        default: () => 'Workspace page',
                    },
                ),
        }),
    )
    assert.match(html, /class="shell-window has-header has-content-header"/)
    assert.match(
        html.replaceAll(/<!--.*?-->/g, ''),
        /class="shell-header"[^>]*>.*Panel action.*<div class="shell-main"[^>]*>Workspace page/,
    )
    assert.doesNotMatch(html, /<aside/)
    assert.doesNotMatch(await render(AppShell, { headerPlacement: 'content' }), /has-content-header/)
})

test('SidebarToggle exposes state, localized actions and a native button', async () => {
    assert.match(
        await render(SidebarToggle, { expanded: false }),
        /<button type="button"[^>]*aria-label="Expand sidebar"[^>]*aria-expanded="false"/,
    )
    assert.match(
        await render(SidebarToggle, { expanded: true, collapseLabel: '收起侧栏' }),
        /aria-label="收起侧栏"[^>]*aria-expanded="true"/,
    )
})

test('AppShell can retain an inert sidebar for custom transitions', async () => {
    const sidebar = () => h('nav', 'Workspace navigation')
    const renderClosed = (keepSidebarMounted) =>
        renderToString(
            createSSRApp({
                render: () => h(AppShell, { sidebarOpen: false, keepSidebarMounted }, { sidebar }),
            }),
        )
    assert.doesNotMatch(await renderClosed(false), /Workspace navigation/)
    assert.match(await renderClosed(true), /<aside class="shell-sidebar" inert[^>]*>.*Workspace navigation/)
})

test('AppShell exposes a scroll reset without requiring a sidebar slot', () => {
    const withoutSidebar = mount(AppShell)
    assert.doesNotThrow(() => withoutSidebar.instance.scrollSidebarToTop())
    const withSidebar = mount(AppShell, { headerPlacement: 'content' }, { sidebar: () => h('nav', 'Workspace') })
    withSidebar.instance.scrollSidebarToTop()
    assert.deepEqual(findNode(withSidebar, (node) => node.tag === 'aside').scrollPosition, [0, 0])
})

test('ProfileHeader supports a trailing action and a compact identity without an email', async () => {
    const compact = await render(ProfileHeader, { name: 'John Doe', compact: true })
    assert.match(compact, /class="profile is-compact"/)
    assert.match(compact, /John Doe/)
    assert.doesNotMatch(compact, /profile-description/)
    const expanded = await renderToString(
        createSSRApp({
            render: () =>
                h(
                    ProfileHeader,
                    { name: 'John Doe', email: 'demo@example.test' },
                    {
                        actions: () => h('button', 'Hide sidebar'),
                    },
                ),
        }),
    )
    assert.match(expanded, /class="profile-actions"[^>]*>.*Hide sidebar/)
})

test('ProfileHeader can show a description and still supports the email-only API', async () => {
    const email = await render(ProfileHeader, { name: '执剑', email: 'demo@example.com' })
    assert.match(email, /demo@example.com/)
    const description = await render(ProfileHeader, { name: '执剑', description: '个人工作台' })
    assert.match(description, /个人工作台/)
})

test('the settings control can expose the active page', async () => {
    const props = { modelValue: 'home', items: [], showSettings: true, settingsLabel: '设置' }
    assert.match(
        await render(IconRail, { ...props, settingsActive: true }),
        /aria-label="设置"[^>]*aria-current="page"/,
    )
    assert.doesNotMatch(await render(IconRail, props), /aria-current/)
})

test('the icon rail identifies the current section separately from the current page', async () => {
    const html = await render(IconRail, {
        modelValue: 'tools',
        currentKind: 'location',
        navigationLabel: '一级导航',
        showSettings: true,
        items: [
            { id: 'home', label: '工作台', icon: ZhijianIcons.HomeIcon },
            { id: 'tools', label: '工具', icon: ZhijianIcons.HomeIcon },
        ],
    })
    assert.match(html, /<nav[^>]*aria-label="一级导航".*aria-label="Settings".*<\/nav>/s)
    assert.match(html, /aria-label="工具"[^>]*aria-current="location"/)
    assert.equal((html.match(/aria-current=/g) ?? []).length, 1)
})

test('the grouped flyout ships a closed popover and binds the trigger to it', async () => {
    const html = await renderToString(
        h(
            RailFlyout,
            {
                menu: {
                    title: '工作台',
                    groups: [{ label: '工作区', items: [{ id: 'home', label: '首页', icon: ZhijianIcons.HomeIcon }] }],
                    selected: 'home',
                },
            },
            { default: ({ triggerAttrs }) => h('button', triggerAttrs, '入口') },
        ),
    )
    const id = html.match(/aria-controls="([^"]+)"/)?.[1]
    assert.ok(id)
    assert.match(html, /aria-expanded="false"[^>]*aria-keyshortcuts="ArrowRight ArrowDown"/)
    assert.ok(html.includes(`id="${id}" popover="auto"`))
    assert.match(html, /<ul[^>]*aria-label="工作区"[^>]*>.*aria-current="page"/)
})

test('the compact action menu ships separately from grouped navigation', async () => {
    const html = await renderToString(
        h(
            ActionMenu,
            {
                label: '卡片操作',
                items: [{ id: 'edit', label: '编辑' }],
            },
            { default: ({ triggerAttrs }) => h('button', triggerAttrs, '更多') },
        ),
    )
    const id = html.match(/aria-controls="([^"]+)"/)?.[1]
    assert.ok(id)
    assert.ok(html.includes(`id="${id}" popover="auto"`))
    assert.match(html, /class="hover-flyout compact-flyout"/)
    assert.match(html, /role="group" aria-label="卡片操作"/)
    assert.doesNotMatch(html, /<h2|<nav/)
})

test('the icon rail emits select when the already-active item is activated again', () => {
    const selections = []
    const updates = []
    const container = mount(IconRail, {
        modelValue: 'home',
        items: [{ id: 'home', label: 'Home', icon: ZhijianIcons.HomeIcon }],
        onSelect: (id) => selections.push(id),
        'onUpdate:modelValue': (id) => updates.push(id),
    })
    const button = findNode(container, (node) => node['aria-label'] === 'Home')
    button.onClick()
    button.onClick()
    assert.deepEqual(selections, ['home', 'home'])
    assert.deepEqual(updates, [])
})

test('the package ships both rounded fonts and their licenses for offline use', async () => {
    const styleURL = new URL(import.meta.resolve('zhijian-ui/style.css'))
    const css = await readFile(styleURL, 'utf8')
    assert.match(css, /--zj-font:[^;]*Nunito Variable[^;]*Zhijian Rounded SC/)
    assert.doesNotMatch(css, /url\(["']?(?:https?:)?\/\//)
    const fontPaths = [...css.matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map((match) => match[1])
    assert.ok(fontPaths.some((path) => /nunito-latin-wght-normal/.test(path)))
    assert.deepEqual(
        fontPaths.filter((path) => path.includes('zhijian-rounded-sc-')),
        ['./zhijian-rounded-sc-regular.woff2'],
    )
    for (const path of fontPaths) {
        assert.match(path, /^(?:\.\/)?[\w-]+\.woff2$/)
        const data = await readFile(new URL(path, styleURL))
        assert.equal(data.toString('ascii', 0, 4), 'wOF2')
    }
    for (const license of ['Nunito-OFL.txt', 'Resource-Han-Rounded-OFL.txt']) {
        assert.match(
            await readFile(new URL(`./licenses/${license}`, styleURL), 'utf8'),
            /SIL OPEN FONT LICENSE Version 1.1/,
        )
    }
})

test('the public theme uses only regular weight and disables synthesis', async () => {
    const css = await readFile(new URL(import.meta.resolve('zhijian-ui/style.css')), 'utf8')
    assert.match(css, /font-synthesis:none/)
    assert.match(css, /:where\(h1,h2,h3,h4,h5,h6,strong,b,th\)\s*\{\s*font-weight:400/)
    const weights = [...css.matchAll(/font-weight\s*:\s*([^;}]+)/g)].map((match) => match[1].trim())
    assert.deepEqual([...new Set(weights)], ['400'])
})

test('the UI build does not copy application public assets', async () => {
    const entries = await readdir(new URL('./', import.meta.resolve('zhijian-ui/style.css')))
    const nonFontEntries = entries.filter((name) => !name.endsWith('.woff2')).sort()
    assert.deepEqual(nonFontEntries, ['index.js', 'licenses', 'style.css', 'types'])
})

test('SegmentedControl exposes an independently named native radio group and keeps icon choices named', async () => {
    const options = [
        { value: 'chart', label: '图表', icon: ZhijianIcons.ActivityIcon },
        { value: 'list', label: '列表', disabled: true },
    ]
    const control = (variant) =>
        h(SegmentedControl, { label: '视图', modelValue: 'chart', options, presentation: 'icon', variant })
    const html = await renderToString(createSSRApp({ render: () => h('main', [control(), control('dark')]) }))
    assert.match(html, /class="segmented-control is-light"/)
    assert.match(html, /class="segmented-control is-dark"/)
    assert.match(html, /role="radiogroup" aria-label="视图"/)
    assert.match(
        html,
        /<input(?=[^>]*type="radio")(?=[^>]*value="chart")(?=[^>]*aria-label="图表")(?=[^>]*\bchecked)[^>]*>/,
    )
    assert.match(html, /aria-label="列表"[^>]*disabled/)
    const names = [...html.matchAll(/type="radio" name="([^"]+)"/g)].map((match) => match[1])
    assert.equal(names.length, 4)
    assert.equal(names[0], names[1])
    assert.equal(names[2], names[3])
    assert.notEqual(names[0], names[2])
})

test('status and keyboard labels render as text, and dashed outline is opt-in', async () => {
    const html = await renderToString(
        createSSRApp({
            render: () =>
                h('main', [
                    h(StatusBadge, { tone: 'pending', dot: true }, () => '待确认'),
                    h(Kbd, null, () => 'Esc'),
                    h(Button, { variant: 'outline', outlineStyle: 'dashed' }, () => '打开队列'),
                ]),
        }),
    )
    assert.match(html, /status-badge is-pending[^>]*>.*?status-dot[^>]*aria-hidden="true".*?待确认/)
    assert.match(html, /<kbd[^>]*>.*?Esc.*?<\/kbd>/)
    assert.match(html, /<button[^>]*class="zj-button is-outline is-md is-dashed"/)
})

test('structural components keep native semantics and name icon-only actions', async () => {
    const html = await renderToString(
        createSSRApp({
            render: () =>
                h('section', [
                    h(SectionHeader, { as: 'h3', title: '工作流', description: '近期执行' }),
                    h(InlineNotice, { tone: 'warning' }, () => '需要复查'),
                    h(
                        IconButton,
                        { label: '通知，有未读', icon: ZhijianIcons.UpdatesIcon, disabled: true },
                        { indicator: () => h(IndicatorDot) },
                    ),
                    h(
                        StatusRow,
                        { as: 'li', title: '本地备份', status: '待复查', tone: 'warning' },
                        {
                            activity: () =>
                                h(ActivityStrip, {
                                    label: '最近两次运行',
                                    items: [
                                        { id: '1', label: '异常', state: 'issue' },
                                        { id: '2', label: '缺失', state: 'missing' },
                                    ],
                                }),
                        },
                    ),
                    h(MetricCard, {
                        label: '净额',
                        value: 6,
                        unit: '元',
                        comparison: { value: '-2 元', baseline: '较昨日', direction: 'down' },
                    }),
                ]),
        }),
    )
    assert.match(html, /<h3[^>]*>工作流<\/h3>/)
    assert.doesNotMatch(html, /role="alert"/)
    assert.match(html, /<button(?=[^>]*type="button")(?=[^>]*disabled)(?=[^>]*aria-label="通知，有未读")[^>]*>/)
    assert.match(html, /indicator-dot[^>]*aria-hidden="true"/)
    assert.match(html, /<li[^>]*class="status-row"/)
    assert.match(html, /role="img" aria-label="最近两次运行：异常、缺失"/)
    assert.match(html, /-2 元/)
    assert.match(html, /较昨日/)
})

test('queue disclosures use unique controls and keep collapsed contents hidden', async () => {
    const html = await renderToString(
        createSSRApp({
            render: () =>
                h('ul', [
                    h(QueueItem, { as: 'li', title: '初审', modelValue: false }, () => '复查备份数据'),
                    h(QueueItem, { as: 'li', title: '复审', modelValue: true }, () => '准备同步数据'),
                ]),
        }),
    )
    const controls = [...html.matchAll(/aria-controls="([^"]+)"/g)].map((match) => match[1])
    assert.equal(controls.length, 2)
    assert.notEqual(controls[0], controls[1])
    assert.ok(html.includes(`id="${controls[0]}" class="zj-reveal" inert aria-hidden="true" style="display:none;"`))
    assert.ok(html.includes(`id="${controls[1]}" class="zj-reveal"`))
})

test('dot charts preserve exact values and keep malformed data distinct from zero', async () => {
    const dots = await render(DotDistributionChart, {
        label: '运行分布',
        points: [
            { id: 'a', label: '上午', actual: 2_000_000, planned: 1, current: true },
            { id: 'b', label: '中午', actual: -3, planned: 0, event: '需要复查' },
        ],
    })
    assert.match(dots, /<td[^>]*>2000000<\/td>/)
    assert.match(dots, /<td[^>]*>缺失<\/td><td[^>]*>0<\/td>/)
    assert.match(dots, /需要复查/)
    assert.match(dots, /class="current-marker"[^>]*><span[^>]*>上午<\/span>/)
    const plot = dots.slice(dots.indexOf('class="chart-series dot-series"'))
    assert.ok([...plot.matchAll(/<i class="mark(?: is-planned)?"/g)].length <= 16)
    assert.match(await render(DotDistributionChart, { label: '运行分布', points: [] }), /暂无图表数据/)
})

test('isometric columns handle large and missing counts, while retaining an exact table', async () => {
    const points = [
        { id: 'a', label: '08:00', tickLabel: '08', actual: Number.MAX_SAFE_INTEGER, planned: 4, current: true },
        { id: 'b', label: '08:30', tickLabel: '', actual: -1, planned: 0 },
    ]
    const html = await render(IsometricBarChart, { label: '等距分布', points })
    assert.match(html, /class="front"/)
    assert.match(html, /class="planned"/)
    assert.match(html, /class="missing"/)
    assert.match(html, /<td[^>]*>9007199254740991<\/td>/)
    assert.match(html, /<td[^>]*>缺失<\/td><td[^>]*>0<\/td>/)
    assert.doesNotMatch(html, /NaN|Infinity/)
    assert.match(await render(IsometricBarChart, { label: '等距分布', points: [] }), /暂无图表数据/)
})

test('isometric chart keeps its floor and depth inside the view box', async () => {
    const points = Array.from({ length: 12 }, (_, index) => ({
        id: String(index),
        label: String(index),
        actual: 2,
        planned: 1,
    }))
    const chart = await render(IsometricBarChart, { label: '等距分布', points })
    const floor = chart.match(/d="M(-?[\d.]+) 257H([\d.]+)l([\d.]+) -5\.5H[\d.]+Z" class="floor"/)
    assert.ok(floor)
    const [, start, end, depth] = floor.map(Number)
    assert.ok(start > 0)
    assert.ok(end + depth < 752)
})

test('metric breakdown preserves signed and zero values and queue summaries are always part of the trigger', async () => {
    const readings = await render(MetricBreakdown, {
        label: 'Readings',
        items: [
            { id: 'net', label: 'Net', value: -42 },
            { id: 'cost', label: 'Cost', value: 0 },
        ],
    })
    assert.match(readings, /<dl[^>]*aria-label="Readings"/)
    assert.match(readings, /<dt[^>]*>Net<\/dt><dd[^>]*>-42<\/dd>/)
    assert.match(readings, /<dt[^>]*>Cost<\/dt><dd[^>]*>0<\/dd>/)
    const queue = await render(QueueItem, { title: 'Sync', summary: 'Two copies' })
    assert.match(queue, /aria-expanded="false"[^]*?Two copies<\/span><\/button>/)
})

test('both distribution views annotate only the selected event, retaining all events in the table', async () => {
    const points = [
        { id: 'a', label: '09:30', actual: 1, event: 'Review copy' },
        { id: 'b', label: '10:00', actual: 0, event: 'Check logs' },
    ]
    for (const chart of [DotDistributionChart, IsometricBarChart]) {
        const selected = await render(chart, { label: 'Runs', points, highlightedEventId: 'a' })
        assert.match(selected, /class="chart-annotation"[^]*?09:30<\/span> Review copy<\/p>/)
        assert.match(selected, /<td[^>]*>Check logs<\/td>/)
        assert.doesNotMatch(
            await render(chart, { label: 'Runs', points, highlightedEventId: 'missing' }),
            /class="chart-annotation"/,
        )
    }
})

test('native fields expose their label, constraints and linked errors', async () => {
    for (const type of ['date', 'month', 'time']) {
        const html = await render(DateTimeField, {
            id: 'when',
            modelValue: '',
            label: 'When',
            type,
            required: true,
            error: 'Required',
        })
        assert.match(html, /for="when"/)
        assert.match(html, new RegExp(`type="${type}"`))
        assert.match(html, /aria-invalid="true"/)
        assert.match(html, /aria-describedby="([^"]+)"[^]*id="\1"[^>]*>Required/)
    }
    assert.match(
        await render(DateTimeField, {
            label: 'When',
            modelValue: '',
            pickerLocale: 'en-US',
            pickerLabel: 'Choose date',
        }),
        /aria-label="Choose date"/,
    )
    const largeDate = await render(DateTimeField, {
        label: 'When',
        modelValue: '2026-12-05',
        presentation: 'large',
        min: '2026-12-01',
    })
    assert.match(largeDate, /class="[^"]*zj-field--large/)
    assert.match(largeDate, /<input[^>]*min="2026-12-01"[^>]*type="date"/)
    const largePrice = await render(TextField, {
        label: 'Price',
        modelValue: '128.50',
        presentation: 'large',
        inputmode: 'decimal',
        size: 12,
    })
    assert.match(largePrice, /class="[^"]*zj-field--large/)
    assert.match(largePrice, /<input[^>]*inputmode="decimal"[^>]*size="12"/)
    const minutes = await render(TextField, { label: 'Minutes', modelValue: '30', size: 'lg' })
    assert.match(minutes, /class="[^"]*zj-field--lg/)
    assert.doesNotMatch(minutes, /<input[^>]*\bsize=/)
    const code = await render(TextField, { label: 'Code', modelValue: '', size: '6' })
    assert.match(code, /<input[^>]*size="6"/)
    assert.match(
        await render(TextareaField, { label: 'Notes', modelValue: 'Two lines', readonly: true, rows: 5 }),
        /<textarea[^>]*readonly[^>]*rows="5"[^>]*>Two lines/,
    )
    assert.match(
        await render(FileField, { label: 'Backup', accept: '.json', modelValue: null }),
        /type="file"[^>]*accept="\.json"/,
    )
})

test('disclosure, table and progress keep native semantics and distinguish missing values', async () => {
    assert.match(
        await render(Disclosure, { summary: 'Details', open: true }),
        /<details[^>]*open[^>]*><summary[^>]*>.*Details/,
    )
    const props = {
        label: 'Balances',
        columns: [
            { key: 'name', label: 'Name' },
            { key: 'sum', label: 'Sum', numeric: true },
        ],
    }
    const rows = [-2, 0, null].map((sum, id) => ({ id, cells: { name: `Day ${id}`, sum } }))
    const table = await render(DataTable, { ...props, rows })
    assert.match(table, /scope="row"[^>]*>Day 0/)
    for (const value of ['-2', '0', '—']) assert.match(table, new RegExp(`<td[^>]*class="numeric"[^>]*>${value}<`))
    assert.match(await render(DataTable, { ...props, rows: [], emptyLabel: 'No rows' }), /colspan="2"[^>]*>No rows/)
    const progress = (percent) => render(ProgressIndicator, { label: 'Completion', percent, shape: 'ring' })
    const ticks = (percent) => render(ProgressIndicator, { label: 'Completion', percent, missingLabel: '待补录' })
    assert.match(await ticks(null), />待补录<\/span>/)
    assert.doesNotMatch(await ticks(0), /待补录/)
    assert.equal((await ticks(0)).match(/class="tick"/g).length, 10)
    assert.match(await progress(120), /aria-valuenow="100"/)
    assert.match(await progress(0), /aria-valuenow="0"/)
    assert.doesNotMatch(await progress(null), /aria-valuenow=/)
    assert.match(await progress(null), /aria-valuetext="暂无数据"/)
    assert.match(
        await render(ConfirmDialog, {
            open: false,
            title: 'Delete?',
            description: 'Cannot undo',
            busy: true,
            error: 'Retry',
        }),
        /role="alert"[^>]*>Retry/,
    )
})

test('queue finishes preserve native list items and badge finishes preserve status text', async () => {
    for (const variant of ['quiet', 'raised', 'glass']) {
        const html = await render(QueueItem, { as: 'li', variant, title: 'Sync', modelValue: true })
        assert.match(html, new RegExp(`<li[^>]*class="surface-panel is-${variant} queue-item"`))
        assert.match(html, /aria-expanded="true"/)
    }
    for (const variant of ['flat', 'raised']) {
        const badge = await renderToString(
            createSSRApp({ render: () => h(StatusBadge, { variant, dot: true, tone: 'warning' }, () => 'Review') }),
        )
        assert.match(badge, new RegExp(`status-badge is-warning is-${variant}`))
        assert.match(badge, /status-dot[^>]*aria-hidden="true"[^>]*>.*Review/)
    }
})

test('renders a scoped message queue and keeps only three messages', async () => {
    const messages = createMessageQueue()
    const other = createMessageQueue()
    for (const text of ['旧提示', '等待确认', '网络不可用', '已保存']) {
        messages.show(text, { duration: 0, tone: 'warning' })
    }
    assert.deepEqual(
        messages.items.value.map(({ text }) => text),
        ['等待确认', '网络不可用', '已保存'],
    )
    assert.equal(other.items.value.length, 0)
    const html = await render(MessageHost, { queue: messages })
    assert.match(html, /role="status" aria-live="polite"/)
    assert.match(html, /aria-label="关闭提示：已保存"/)
    assert.doesNotMatch(html, /旧提示/)
    messages.dismiss(messages.items.value[0].id)
    assert.equal(messages.items.value.length, 2)
    messages.clear()
    assert.equal(messages.items.value.length, 0)
    const id = messages.show('已移除', { duration: 0, action: { label: '撤销', onClick: () => messages.dismiss(id) } })
    const actionable = await render(MessageHost, { queue: messages })
    assert.match(actionable, /已移除 · 撤销/)
    assert.match(actionable, /<button[^>]+class="[^"]*message-action[^"]*"[^>]*>.*撤销/)
    messages.clear()
})

test('pagination accepts custom accessible labels without changing page state', async () => {
    const html = await render(Pagination, {
        label: 'Results',
        modelValue: 2,
        pageCount: 4,
        previousLabel: 'Previous page',
        nextLabel: 'Next page',
        pageLabel: (page, total) => (total ? `Page ${page} of ${total}` : `Page ${page}`),
    })
    assert.match(html, /aria-label="Previous page"/)
    assert.match(html, /aria-label="Next page"/)
    assert.match(html, /aria-label="Page 2"/)
    assert.match(html, /role="status"[^>]*>Page 2 of 4/)
})

test('trend chart shares a scale, preserves gaps and exposes original values', async () => {
    const props = { label: '趋势', lineLabel: '访问', barLabel: '订单', missingLabel: '未知' }
    const chart = await render(TrendChart, {
        ...props,
        points: [
            { id: 'a', label: '周一', line: 0, bar: 1 },
            { id: 'b', label: '周二', line: null, bar: -1 },
            { id: 'c', label: '周三', line: 6, bar: 3 },
        ],
    })
    assert.match(chart, /<path d="M[^"]+ M/)
    assert.match(chart, /height:50%/)
    assert.match(chart, /<td[^>]*>0<\/td><td[^>]*>1<\/td>/)
    assert.match(chart, /<td[^>]*>未知<\/td><td[^>]*>未知<\/td>/)
    assert.match(chart, /aria-valuetext="周三 · 访问 6 · 订单 3"/)
    assert.match(await render(TrendChart, { ...props, points: [] }), /暂无图表数据/)
    const zero = await render(TrendChart, { ...props, points: [{ id: '1', label: '一', line: 0, bar: 0 }] })
    assert.doesNotMatch(zero, /NaN|Infinity|暂无图表数据/)
})
