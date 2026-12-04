import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { CountBadge, MetricCard, ReagleIcons } from 'reagle-ui'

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

test('the public stylesheet includes the theme and bundled metric font', async () => {
  const css = await readFile(new URL(import.meta.resolve('reagle-ui/style.css')), 'utf8')
  assert.match(css, /--rg-ink/)
  assert.match(css, /Figtree Metric/)
  assert.match(css, /data:font\/woff2;base64,/)
})
