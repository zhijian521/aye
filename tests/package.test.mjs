import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { AppShell, CountBadge, MetricCard, ProfileHeader, ReagleIcons } from 'reagle-ui'

async function render(component, props) {
  return renderToString(createSSRApp({ render: () => h(component, props) }))
}

test('the package renders components and exports icons', async () => {
  const metric = await render(MetricCard, { label: 'Executions', value: 340, change: '204%' })
  assert.match(metric, /Executions/)
  assert.match(metric, />340<\/strong>/)
  assert.match(metric, /204%/)
  assert.match(await render(CountBadge, { count: 0 }), />0<\/span>/)
  assert.ok(ReagleIcons.HomeIcon)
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
  assert.doesNotMatch(compact, /class="email"/)
  const expanded = await renderToString(createSSRApp({
    render: () => h(ProfileHeader, { name: 'John Doe', email: 'demo@example.test' }, {
      actions: () => h('button', 'Hide sidebar'),
    }),
  }))
  assert.match(expanded, /class="profile-actions"[^>]*>.*Hide sidebar/)
})

test('the public stylesheet includes the theme and bundled metric font', async () => {
  const css = await readFile(new URL(import.meta.resolve('reagle-ui/style.css')), 'utf8')
  assert.match(css, /--rg-ink/)
  assert.match(css, /Figtree Metric/)
  assert.match(css, /data:font\/woff2;base64,/)
})
