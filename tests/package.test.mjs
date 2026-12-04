import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createRenderer, createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { AppShell, CountBadge, IconRail, MetricCard, ProfileHeader, ZhijianIcons } from 'zhijian-ui'

async function render(component, props) {
  return renderToString(createSSRApp({ render: () => h(component, props) }))
}

test('the package renders components and exports icons', async () => {
  const metric = await render(MetricCard, { label: 'Executions', value: 340, change: '204%' })
  assert.match(metric, /Executions/)
  assert.match(metric, />340<\/strong>/)
  assert.match(metric, /204%/)
  assert.match(await render(CountBadge, { count: 0 }), />0<\/span>/)
  assert.ok(ZhijianIcons.HomeIcon)
})

test('the optional AppShell header sits above the sidebar and outside the main content', async () => {
  const html = await renderToString(createSSRApp({
    render: () => h(AppShell, null, {
      header: () => h('span', 'Workspace toolbar'),
      sidebar: () => h('nav', 'Workspace navigation'),
      default: () => h('div', 'Workspace page'),
    }),
  }))
  assert.match(html.replaceAll(/<!--.*?-->/g, ''), /class="shell-header"[^>]*><span>Workspace toolbar<\/span><\/div><aside[^>]*>.*<main[^>]*><div>Workspace page/)
  assert.doesNotMatch(await render(AppShell), /shell-header|has-header/)
})

test('AppShell can retain an inert sidebar for custom transitions', async () => {
  const sidebar = () => h('nav', 'Workspace navigation')
  const renderClosed = (keepSidebarMounted) => renderToString(createSSRApp({
    render: () => h(AppShell, { sidebarOpen: false, keepSidebarMounted }, { sidebar }),
  }))
  assert.doesNotMatch(await renderClosed(false), /Workspace navigation/)
  assert.match(await renderClosed(true), /<aside class="shell-sidebar" inert[^>]*>.*Workspace navigation/)
})

test('ProfileHeader supports a trailing action and a compact identity without an email', async () => {
  const compact = await render(ProfileHeader, { name: 'John Doe', compact: true })
  assert.match(compact, /class="profile is-compact"/)
  assert.match(compact, /John Doe/)
  assert.doesNotMatch(compact, /profile-description/)
  const expanded = await renderToString(createSSRApp({
    render: () => h(ProfileHeader, { name: 'John Doe', email: 'demo@example.test' }, {
      actions: () => h('button', 'Hide sidebar'),
    }),
  }))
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
  assert.match(await render(IconRail, { ...props, settingsActive: true }), /aria-label="设置"[^>]*aria-current="page"/)
  assert.doesNotMatch(await render(IconRail, props), /aria-current/)
})

test('the icon rail identifies the current section separately from the current page', async () => {
  const html = await render(IconRail, {
    modelValue: 'tools', currentKind: 'location', navigationLabel: '一级导航',
    showSettings: true, items: [
      { id: 'home', label: '工作台', icon: ZhijianIcons.HomeIcon },
      { id: 'tools', label: '工具', icon: ZhijianIcons.HomeIcon },
    ],
  })
  assert.match(html, /<nav[^>]*aria-label="一级导航".*aria-label="Settings".*<\/nav>/)
  assert.match(html, /aria-label="工具"[^>]*aria-current="location"/)
  assert.equal((html.match(/aria-current=/g) ?? []).length, 1)
})

test('the icon rail emits select when the already-active item is activated again', () => {
  const { createApp } = createRenderer({
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    insert: (child, parent) => (parent.children ??= []).push(child),
    patchProp: (node, key, _previous, value) => { node[key] = value },
    setElementText: () => {},
  })
  const container = {}
  const selections = []
  const updates = []
  createApp({ render: () => h(IconRail, {
    modelValue: 'home', items: [{ id: 'home', label: 'Home', icon: ZhijianIcons.HomeIcon }],
    onSelect: (id) => selections.push(id),
    'onUpdate:modelValue': (id) => updates.push(id),
  }) }).mount(container)
  const findButton = (node) => node['aria-label'] === 'Home' ? node
    : (node.children ?? []).map(findButton).find(Boolean)
  findButton(container).onClick()
  findButton(container).onClick()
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
  assert.deepEqual(fontPaths.filter((path) => path.includes('zhijian-rounded-sc-')), ['./zhijian-rounded-sc-regular.woff2'])
  for (const path of fontPaths) {
    assert.match(path, /^(?:\.\/)?[\w-]+\.woff2$/)
    const data = await readFile(new URL(path, styleURL))
    assert.equal(data.toString('ascii', 0, 4), 'wOF2')
  }
  for (const license of ['Nunito-OFL.txt', 'Resource-Han-Rounded-OFL.txt']) {
    assert.match(await readFile(new URL(`./licenses/${license}`, styleURL), 'utf8'), /SIL OPEN FONT LICENSE Version 1.1/)
  }
})

test('the public theme uses only regular weight and disables synthesis', async () => {
  const css = await readFile(new URL(import.meta.resolve('zhijian-ui/style.css')), 'utf8')
  assert.match(css, /font-synthesis:none/)
  assert.match(css, /:where\(h1,h2,h3,h4,h5,h6,strong,b,th\)\s*\{\s*font-weight:400/)
  const weights = [...css.matchAll(/font-weight\s*:\s*([^;}]+)/g)].map((match) => match[1].trim())
  assert.deepEqual([...new Set(weights)], ['400'])
})
