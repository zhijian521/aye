import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentEngineInfo } from '../src/contracts/agent-engine'

const installed: AgentEngineInfo = { version: '0.177.4', path: 'C:\\Program Files\\Codex\\codex.exe', manual: false }
const selected: AgentEngineInfo = { version: '0.178.0', path: 'D:\\本机 工具\\Codex\\codex.exe', manual: true }

async function openEngine(page: Page, check: (reset: boolean) => Promise<AgentEngineInfo>, choose = () => true) {
  await page.exposeFunction('checkEngine', check)
  await page.exposeFunction('chooseEngine', choose)
  await page.addInitScript(() => {
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        invoke: async (command: string, params: { reset: boolean }) => {
          if (command === 'choose_agent_engine') return Reflect.get(window, 'chooseEngine')()
          if (command === 'check_agent_engine') return Reflect.get(window, 'checkEngine')(params.reset)
          return command === 'plugin:event|listen' ? 1 : false
        },
      },
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
  return page.locator('.agent-engine')
}

test('the engine check distinguishes model setup and keeps the selection on cancel', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let manual = false
  let picks = 0
  const panel = await openEngine(page, async reset => {
    if (reset) manual = false
    return manual ? selected : installed
  }, () => { manual = ++picks > 1; return manual })
  await expect(panel.getByText('引擎可用', { exact: true })).toBeVisible()
  await expect(panel.getByText('尚未配置', { exact: true })).toBeVisible()
  const change = panel.getByRole('button', { name: '更换程序' })
  await change.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => picks).toBe(1)
  await expect(change).toBeEnabled()
  await expect(change).toBeFocused()
  await expect(panel).toContainText(installed.path)
  await change.click()
  await expect(panel).toContainText(selected.path)
  await expect(panel).toContainText('手动选择')
  await expect(panel.getByText('恢复自动查找')).toBeInViewport()
  await panel.getByRole('button', { name: '恢复自动查找' }).press('Enter')
  await expect(panel).toContainText(installed.version)
  await expect(panel).not.toContainText(selected.path)
  await expect(panel.getByRole('button', { name: '重新检测' })).toBeFocused()
})

test('reset clears the previous path immediately and keeps focus if discovery fails', async ({ page }) => {
  let fail!: () => void
  const discovery = new Promise<AgentEngineInfo>((_, reject) => { fail = () => reject('missing') })
  const panel = await openEngine(page, async reset => reset ? discovery : selected)
  await expect(panel).toContainText(selected.path)
  await panel.getByRole('button', { name: '恢复自动查找' }).press('Enter')
  await expect(panel).toContainText('正在检查')
  await expect(panel).not.toContainText(selected.path)
  fail()
  await expect(panel).toContainText('未找到引擎')
  await expect(panel.getByRole('button', { name: '重新检测' })).toBeFocused()
})

test('a slower initial check cannot replace a newer manual selection', async ({ page }) => {
  let complete!: (info: AgentEngineInfo) => void
  const initial = new Promise<AgentEngineInfo>(resolve => { complete = resolve })
  let checks = 0
  const panel = await openEngine(page, async () => ++checks === 1 ? initial : selected)
  await expect(panel).toContainText('正在检查')
  await expect(panel.getByText('重新检测')).toBeDisabled()
  await panel.getByText('选择本机程序').click()
  await expect(panel).toContainText(selected.path)
  complete(installed)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(panel).toContainText(selected.version)
  await expect(panel).not.toContainText(installed.path)
})

test('checks report actionable failures and recover without showing raw errors', async ({ page }) => {
  const failures = [
    ['missing', '未找到 codex.exe'], ['invalidFile', '请选择本机的 codex.exe'],
    ['untrusted', '无法验证 OpenAI 签名'], ['incompatible', '无法确认此版本'],
    ['timeout', '响应超时'], ['protocol', '未完成通信验证'], ['private details', '无法启动 Codex'],
  ]
  let index = 0
  const panel = await openEngine(page, async () => {
    const failure = failures[index++]
    if (failure) throw failure[0]
    return installed
  })
  for (const [, message] of failures) {
    await expect(panel.getByRole('status')).toContainText(message)
    await expect(panel).not.toContainText('private details')
    await panel.getByText('重新检测').click()
  }
  await expect(panel).toContainText(installed.version)
})

test('English layout wraps a long local path without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.addInitScript(() => localStorage.setItem('aye.settings.language', 'en-US'))
  const path = 'C:\\' + 'very-long-folder-'.repeat(12) + '\\codex.exe'
  const panel = await openEngine(page, async () => ({ ...selected, path }))
  await expect(panel.getByText('Engine ready', { exact: true })).toBeVisible()
  await expect(panel.getByText('Change executable')).toBeVisible()
  await expect(panel).toContainText(path)
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})
