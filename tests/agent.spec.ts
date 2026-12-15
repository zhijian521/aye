import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentEngineInfo } from '../src/contracts/agent-engine'
import type { AgentMessage } from '../src/contracts/agent-chat'
import type { AgentAccount, ProviderDraft, SavedProvider } from '../src/contracts/agent-provider'

const installed: AgentEngineInfo = { version: '0.177.4', path: 'C:\\Program Files\\Codex\\codex.exe', manual: false }
const selected: AgentEngineInfo = { version: '0.178.0', path: 'D:\\本机 工具\\Codex\\codex.exe', manual: true }

async function openAgent(page: Page, check: (reset: boolean) => Promise<AgentEngineInfo>, choose = () => true) {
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
          const bridge = Reflect.get(window, 'providerRequest')
          if (command === 'list_agent_chats') return (bridge && await bridge(command, params)) ?? []
          if (bridge && (command.includes('_agent_') || command === 'request_aye_account')) return bridge(command, params)
          if (command === 'open_agent_provider') return { editId: 'guest', provider: null }
          return command === 'plugin:event|listen' ? 1 : false
        },
      },
    })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
}

async function openEngine(page: Page, check: (reset: boolean) => Promise<AgentEngineInfo>, choose = () => true) {
  await openAgent(page, check, choose)
  await page.getByRole('button', { name: /引擎与服务|Engine and service/ }).click()
  return page.locator('.agent-engine')
}

test('chat is the desktop entry before setup and links directly to the service form', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await openAgent(page, async () => installed)
  const panel = page.locator('.agent-chat')
  await expect(panel.getByRole('heading', { name: '对话' })).toBeInViewport()
  await expect(panel.getByRole('button', { name: '发送' })).toBeDisabled()
  await expect(panel).toContainText('先保存模型服务配置')
  await panel.getByRole('button', { name: '配置模型服务' }).click()
  await expect(page.getByLabel('服务名称')).toBeFocused()
  await expect(page.getByLabel('服务名称')).toBeInViewport()
  await page.getByRole('navigation', { name: 'Agent 二级导航' }).getByRole('button', { name: '对话', exact: true }).click()
  await expect(panel).toBeVisible()
})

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
  await expect(page.locator('.agent-provider').getByText('尚未配置', { exact: true })).toBeVisible()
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

interface ProviderRequest {
  account: AgentAccount | null
  editId: string
  credentialId: string
  draft: ProviderDraft
  request: { operation: string }
}

const current: SavedProvider = {
  id: 'service', revision: 1, credentialId: 'saved',
  name: '测试站', baseUrl: 'https://models.example/v1', model: 'test-model', alias: '常用',
}

test('model service validates locally, tests on demand and reopens with an opaque credential', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let saved: SavedProvider | null = null
  let entries = 0
  let tests = 0
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
    switch (command) {
      case 'open_agent_provider': return { editId: 'guest', provider: saved }
      case 'enter_agent_key': return ++entries === 1 ? null : 'opaque'
      case 'test_agent_provider': {
        expect(args.credentialId).toBe('opaque')
        expect(args.draft).toEqual({ name: current.name, baseUrl: current.baseUrl, model: current.model, alias: current.alias })
        tests++
        return 138
      }
      case 'save_agent_provider': {
        saved = { ...args.draft, id: 'service', credentialId: args.credentialId, revision: 1 }
        return saved
      }
    }
  })
  const engine = await openEngine(page, async () => { throw 'missing' })
  await expect(engine).toContainText('未找到引擎')
  const panel = page.locator('.agent-provider')
  const url = panel.getByLabel('API 基础地址')
  const enter = panel.getByRole('button', { name: '录入密钥' })
  const connect = panel.getByRole('button', { name: '测试连接' })
  const save = panel.getByRole('button', { name: '保存配置' })
  await expect(panel.locator('input')).toHaveCount(4)
  await panel.getByLabel('服务名称').fill(current.name)
  await panel.getByLabel('模型 ID').fill(current.model)
  await panel.getByLabel('Key 别名').fill(current.alias)
  for (const invalid of ['http://remote.example', 'https://user@site.example', 'https://site.example/v1?x=y', 'https://site.example/responses']) {
    await url.fill(invalid)
    await expect(url).toHaveAttribute('aria-invalid', 'true')
    await expect(enter).toBeDisabled()
  }
  await url.fill(current.baseUrl + '/')
  await enter.press('Enter')
  await expect.poll(() => entries).toBe(1)
  await expect(enter).toBeFocused()
  await expect(save).toBeDisabled()
  await expect(connect).toBeDisabled()
  await enter.click()
  await expect(panel).toContainText('已录入密钥')
  await expect(panel).toContainText('可能产生费用')
  await expect(panel).toContainText('POST https://models.example/v1/responses')
  expect(tests).toBe(0)
  await connect.click()
  await expect(panel.getByRole('status')).toContainText('138 毫秒')
  expect(saved).toBeNull()
  await save.click()
  await expect(panel.getByText('已保存', { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: '开始对话' }).click()
  await expect(page.locator('.agent-chat')).toContainText('未找到引擎')
  await page.reload()
  await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
  await page.getByRole('button', { name: '引擎与服务' }).click()
  await expect(panel.getByLabel('Key 别名')).toHaveValue(current.alias)
  await expect(connect).toBeEnabled()
  expect(tests).toBe(1)
  await url.fill('https://other.example/' + 'long'.repeat(60))
  await expect(panel).toContainText('地址已更改')
  await expect(connect).toBeDisabled()
  await expect(save).toBeDisabled()
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await panel.getByRole('button', { name: '还原' }).click()
  await expect(url).toHaveValue(current.baseUrl)
  await expect(connect).toBeEnabled()
})

test('connection errors stay local to the draft, have safe messages and allow recovery', async ({ page }) => {
  const failures = [
    ['authentication', '认证失败'], ['rateLimited', '请求受限'], ['modelUnavailable', '模型不可用'],
    ['timeout', '连接超时'], ['redirect', '重定向'], ['incompatible', '支持 Responses API'], ['private detail', '操作失败'],
  ]
  let index = 0
  await page.exposeFunction('providerRequest', (command: string) => {
    if (command === 'open_agent_provider') return { editId: 'edit', provider: current }
    if (command === 'test_agent_provider') {
      if (index < failures.length) throw failures[index++][0]
      return 0
    }
  })
  await openEngine(page, async () => installed)
  const panel = page.locator('.agent-provider')
  const connect = panel.getByRole('button', { name: '测试连接' })
  for (const [, message] of failures) {
    await connect.click()
    await expect(panel.getByRole('alert')).toContainText(message)
    await expect(panel).not.toContainText('private detail')
    await expect(panel.getByText('已保存', { exact: true })).toBeVisible()
  }
  await connect.click()
  await expect(panel).toContainText('连接成功')
  await panel.getByLabel('模型 ID').fill('another-model')
  await expect(panel).not.toContainText('连接成功')
})

test('switching Aye service closes the account editor and ignores a late test result', async ({ page }) => {
  const origin = 'https://aye.example'
  const user = { id: 'one', username: 'reader', nickname: '读者', role: 'member' }
  await page.addInitScript(origin => {
    localStorage.setItem('aye.account.service-origin', origin)
    localStorage.setItem('aye.account.session', JSON.stringify({ origin, protectedToken: [1, 2] }))
  }, origin)
  let finish!: (elapsed: number) => void
  const pending = new Promise<number>(resolve => { finish = resolve })
  const closed: string[] = []
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
    if (command === 'request_aye_account') {
      return args.request.operation === 'me' ? { status: 200, data: { user } } : { status: 503, data: {} }
    }
    if (command === 'open_agent_provider') {
      if (!args.account) return { editId: 'guest', provider: null }
      expect(args.account).toEqual({ userId: user.id, origin })
      return { editId: 'account', provider: current }
    }
    if (command === 'test_agent_provider') return pending
    if (command === 'close_agent_provider') closed.push(args.editId)
  })
  await openEngine(page, async () => installed)
  const panel = page.locator('.agent-provider')
  await expect(panel.getByLabel('服务名称')).toHaveValue(current.name)
  await panel.getByRole('button', { name: '测试连接' }).click()
  await expect(panel).toContainText('正在测试')
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {
    key: 'aye.account.service-origin', newValue: 'https://new.example',
  })))
  await expect(panel).toContainText('访客空间')
  await expect.poll(() => closed).toContain('account')
  finish(777)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(panel.getByLabel('服务名称')).toHaveValue('')
  await expect(panel).not.toContainText('777')
  await expect(panel.getByRole('button', { name: '测试连接' })).toBeDisabled()
})

async function openChat(page: Page) {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(saved => {
    const requests: { requestId: string; chatId: string; continuing: boolean; text: string }[] = []
    const chat = { requests, stopped: '', closed: '', resolve: (_text: string) => {}, reject: (_code: string) => {},
      update: (_sequence: number, _text: string, _replace = false) => {} }
    Object.assign(window, { chat, providerRequest: (command: string, args: {
      request: typeof requests[number]; requestId: string; chatId: string; updates: { onmessage: (data: unknown) => void }
    }) => {
      if (command === 'open_agent_provider') return { editId: 'editor', provider: saved }
      if (command === 'stop_agent_turn') chat.stopped = args.requestId
      if (command === 'close_agent_chat') chat.closed = args.chatId
      if (command === 'send_agent_message') {
        requests.push(args.request)
        chat.update = (sequence, text, replace = false) => args.updates.onmessage({ sequence, index: 0, text, replace })
        return new Promise<string>((resolve, reject) => { chat.resolve = resolve; chat.reject = reject })
      }
    } })
  }, current)
  await openAgent(page, async () => installed)
  const panel = page.locator('.agent-chat')
  await expect(panel).toContainText(current.model)
  return { panel, input: panel.getByLabel('消息', { exact: true }), send: panel.getByRole('button', { name: '发送' }) }
}

test('chat keeps a single streaming reply across page switches and reconciles the final text', async ({ page }) => {
  const { panel, input, send } = await openChat(page)
  await expect(send).toBeDisabled()
  await input.fill('你好')
  await input.press('Shift+Enter')
  await input.pressSequentially('aye')
  await input.press('Enter')
  await expect(panel).toContainText('正在回复')
  await page.evaluate(() => {
    const chat = Reflect.get(window, 'chat')
    chat.update(1, '第一')
    chat.update(1, '重复')
    chat.update(2, '段')
  })
  await expect(panel.locator('.answer')).toHaveText('第一段')
  const rail = page.getByRole('navigation', { name: '一级导航' })
  await rail.getByRole('button', { name: '工作台', exact: true }).click()
  await page.evaluate(() => Reflect.get(window, 'chat').update(3, '完成'))
  await rail.getByRole('button', { name: 'Agent', exact: true }).click()
  await expect(panel.locator('.answer')).toHaveText('第一段完成')
  await page.evaluate(() => {
    const chat = Reflect.get(window, 'chat')
    chat.update(4, '第一段完成', true)
    chat.resolve('第一段完成')
  })
  await expect(input).toBeEditable()
  await page.evaluate(() => Reflect.get(window, 'chat').update(5, '过期'))
  await expect(panel.locator('.answer')).toHaveText('第一段完成')
  await input.fill('继续')
  await send.click()
  const calls = await page.evaluate(() => Reflect.get(window, 'chat').requests)
  expect(calls).toHaveLength(2)
  expect(calls[0]).toMatchObject({ text: '你好\naye', continuing: false, revision: 1 })
  expect(calls[1]).toMatchObject({ text: '继续', continuing: true, chatId: calls[0].chatId })
  await page.evaluate(() => Reflect.get(window, 'chat').resolve('<b>纯文本</b>'))
  await expect(panel.locator('.answer')).toHaveText(['第一段完成', '<b>纯文本</b>'])
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('chat waits for stop confirmation, preserves partial output and restores a failed draft', async ({ page }) => {
  const { panel, input, send } = await openChat(page)
  await input.fill('开始')
  await send.click()
  await page.evaluate(() => Reflect.get(window, 'chat').update(1, '部分内容'))
  await panel.getByRole('button', { name: '停止生成' }).click()
  await expect(panel).toContainText('正在停止')
  expect(await page.evaluate(() => {
    const chat = Reflect.get(window, 'chat')
    return chat.stopped === chat.requests[0].requestId
  })).toBe(true)
  await page.evaluate(() => Reflect.get(window, 'chat').reject('stopped'))
  await expect(panel).toContainText('已停止生成')
  await expect(panel.locator('.answer')).toHaveText('部分内容')
  await expect(input).toBeFocused()
  await input.fill('下一次')
  await send.click()
  await page.evaluate(() => Reflect.get(window, 'chat').reject('private detail'))
  await expect(panel).toContainText('回复中断')
  await expect(panel).not.toContainText('private detail')
  await expect(input).toHaveValue('下一次')
  await expect(send).toBeEnabled()
  await page.getByRole('button', { name: '引擎与服务' }).click()
  await page.locator('.agent-provider').getByLabel('模型 ID').fill('new-model')
  await page.getByRole('button', { name: '返回对话' }).click()
  await expect(send).toBeDisabled()
  await expect(panel).toContainText('保存或还原')
  expect(await page.evaluate(() => Reflect.get(window, 'chat').requests.length)).toBe(2)
})

test('chat discards late account results and does not scroll away from earlier text', async ({ page }) => {
  const { panel, input } = await openChat(page)
  await input.fill('prior-question')
  await input.press('Enter')
  await page.evaluate(() => Reflect.get(window, 'chat').update(1, '内容\n'.repeat(80)))
  const log = panel.getByRole('log')
  await expect.poll(() => log.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await log.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
  await page.evaluate(() => Reflect.get(window, 'chat').update(2, '更多内容'))
  await expect(log).toContainText('更多内容')
  expect(await log.evaluate(el => el.scrollTop)).toBe(0)
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {
    key: 'aye.account.service-origin', newValue: 'https://new.example',
  })))
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'chat').closed)).not.toBe('')
  await page.evaluate(() => Reflect.get(window, 'chat').resolve('late-answer'))
  await expect(panel).not.toContainText('late-answer')
  await expect(panel).not.toContainText('prior-question')
  await expect(input).toHaveValue('')
})

test('recent history opens without sending, switches safely and continues the selected thread', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  const calls: AgentMessage[] = []
  const reads: string[] = []
  let finishB: () => void = () => {}
  await page.exposeFunction('providerRequest', async (command: string, args: { chatId: string; request: AgentMessage }) => {
    if (command === 'open_agent_provider') return { editId: 'editor', provider: current }
    if (command === 'list_agent_chats') return ['old', 'a', 'b', 'missing'].map(id => ({
      id, title: '标题'.repeat(20) + id, updated: Date.now(), revision: id === 'old' ? 0 : 1,
    }))
    if (command === 'read_agent_chat') {
      reads.push(args.chatId)
      if (args.chatId === 'b') await new Promise<void>(resolve => { finishB = resolve })
      if (args.chatId === 'missing') throw 'historyMissing'
      return [{ id: 'turn', question: '问题 ' + args.chatId, answer: '回答 ' + args.chatId }]
    }
    if (command === 'send_agent_message') {
      calls.push(args.request)
      return '新回复'
    }
  })
  await openAgent(page, async () => installed)
  const panel = page.locator('.agent-chat')
  const input = panel.getByLabel('消息', { exact: true })
  const history = panel.getByLabel('历史对话')
  const fresh = panel.getByRole('button', { name: '新对话' })
  await expect(panel.locator('.answer')).toHaveText('回答 a')
  await page.reload()
  await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
  await expect(panel.locator('.answer')).toHaveText('回答 a')
  expect(reads).toEqual(['a', 'a'])
  expect(calls).toHaveLength(0)
  await input.fill('继续甲')
  await history.selectOption('b')
  await expect(input).toBeDisabled()
  await history.selectOption('a')
  await expect(input).toHaveValue('继续甲')
  await expect(panel.locator('.answer')).toHaveText('回答 a')
  finishB()
  await input.press('Enter')
  await expect(panel.locator('.answer')).toHaveText(['回答 a', '新回复'])
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ chatId: 'a', continuing: true, revision: 1, text: '继续甲' })
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await history.selectOption('old')
  await expect(panel.locator('.answer')).toHaveText('回答 old')
  await expect(panel).toContainText('之前的服务配置')
  await expect(input).toBeDisabled()
  await history.selectOption('missing')
  await expect(panel.getByRole('alert')).toContainText('找不到对应的 Codex 历史记录')
  await expect(input).toBeDisabled()
  await fresh.click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await expect(panel.getByRole('log')).toBeHidden()
  expect(calls).toHaveLength(1)
})

test('a reply finishing off page refreshes history with the new editor and keeps the answer', async ({ page }) => {
  let editor = 0
  const lists: string[] = []
  let finish: (text: string) => void = () => {}
  await page.exposeFunction('providerRequest', (command: string, args: { editId: string }) => {
    if (command === 'open_agent_provider') return { editId: String(++editor), provider: current }
    if (command === 'list_agent_chats') {
      lists.push(args.editId)
      return []
    }
    if (command === 'send_agent_message') return new Promise<string>(resolve => { finish = resolve })
  })
  await openAgent(page, async () => installed)
  const panel = page.locator('.agent-chat')
  const input = panel.getByLabel('消息', { exact: true })
  await expect(panel.getByLabel('历史对话')).toBeDisabled()
  await input.fill('后台生成')
  await panel.getByRole('button', { name: '发送' }).click()
  await expect(panel).toContainText('正在回复')
  const rail = page.getByRole('navigation', { name: '一级导航' })
  await rail.getByRole('button', { name: '工作台', exact: true }).click()
  await expect(panel).toHaveCount(0)
  finish('后台回复')
  await rail.getByRole('button', { name: 'Agent', exact: true }).click()
  await expect(panel.locator('.answer')).toHaveText('后台回复')
  await expect(input).toBeEditable()
  await expect.poll(() => lists).toEqual(['1', '2'])
})
