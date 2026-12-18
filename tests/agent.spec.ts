import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { AgentEngineInfo } from '../src/contracts/agent-engine'
import type { AgentMessage, ChatChange } from '../src/contracts/agent-chat'
import type { AgentAccount, ProviderDraft, SavedProvider, Service, ProviderSelection } from '../src/contracts/agent-provider'
import type { ProjectWork, WorkDecision, WorkInput } from '../src/contracts/agent-projects'

const installed: AgentEngineInfo = { version: '0.177.4', path: 'C:\\Program Files\\Codex\\codex.exe', manual: false }
const selected: AgentEngineInfo = { version: '0.178.0', path: 'D:\\本机 工具\\Codex\\codex.exe', manual: true }

const agentSidebar = (page: Page) => page.getByRole('navigation', { name: /^(Agent 二级导航|Agent navigation)$/ })
const chatHistory = (page: Page) => agentSidebar(page).getByRole('list', { name: '历史对话' })
const newChat = (page: Page) => agentSidebar(page).getByRole('button', { name: '新对话', exact: true })
const sectionMenu = (page: Page, section: string) => agentSidebar(page).getByRole('button', { name: new RegExp('^' + section + '的更多操作') })
async function chooseSectionAction(page: Page, section: string, action: string) {
  await sectionMenu(page, section).press('Enter')
  await page.getByRole('menuitem', { name: action, exact: true }).press('Enter')
}
const selectChat = (page: Page, id: string) => chatHistory(page).locator(`[data-session-id="${id}"]`).click()

async function startDesktop(page: Page, check: (reset: boolean) => Promise<AgentEngineInfo>, choose = () => true) {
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
          if (command === 'open_project_task_link') return Reflect.set(window, 'openedLink', Reflect.get(params, 'url'))
          if (command === 'check_agent_engine') return Reflect.get(window, 'checkEngine')(params.reset)
          const bridge = Reflect.get(window, 'providerRequest')
          if (command === 'list_agent_chats') return (bridge && await bridge(command, params)) ?? []
          if (command === 'list_agent_project_work') return (bridge && await bridge(command, params)) ?? []
          if (command === 'list_agent_projects') return (bridge && await bridge(command, params)) ?? { projects: [], services: [] }
          if (bridge && (command.includes('_agent_') || command === 'request_aye_account')) return bridge(command, params)
          if (command === 'open_agent_provider') return { editId: 'guest', provider: null, services: [] }
          return command === 'plugin:event|listen' ? 1 : false
        },
      },
    })
  })
  await page.goto('/')
}

async function openAgent(page: Page, check: (reset: boolean) => Promise<AgentEngineInfo>, choose = () => true) {
  await startDesktop(page, check, choose)
  await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
}

async function openEngine(page: Page, check: (reset: boolean) => Promise<AgentEngineInfo>, choose = () => true) {
  await openAgent(page, check, choose)
  await agentSidebar(page).getByRole('button', { name: /Agent 设置|Agent settings/ }).click()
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
  await expect(page.getByLabel('供应商名称')).toBeFocused()
  await expect(page.getByLabel('供应商名称')).toBeInViewport()
  await page.getByRole('navigation', { name: 'Agent 二级导航' }).getByRole('button', { name: '对话', exact: true }).click()
  await expect(panel).toBeVisible()
})

test('Agent workspace and settings open from expanded and collapsed navigation', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openAgent(page, async () => installed)
  const sidebar = page.getByRole('navigation', { name: 'Agent 二级导航' })
  const names = ['工程开发', '个人助手', '记忆与扩展', '用量与诊断']
  for (const name of ['对话', ...names.slice(0, 2)]) {
    await expect(sidebar.getByRole('button', { name, exact: true })).toBeVisible()
    await expect(sectionMenu(page, name)).toHaveAttribute('aria-haspopup', 'menu')
    await expect(sidebar.getByRole('button', { name: '折叠或展开' + name, exact: true })).toHaveCount(0)
  }
  await expect(sidebar.getByRole('list', { name: '设置' }).getByRole('button')).toHaveText(['供应商', ...names.slice(2), 'Agent 设置'])
  const assistant = sidebar.getByRole('button', { name: '个人助手', exact: true })
  const add = newChat(page)
  await assistant.hover()
  await expect(add.locator('..')).toHaveCSS('opacity', '0')
  const chatRow = sidebar.getByRole('button', { name: '对话', exact: true }).locator('..')
  await chatRow.hover()
  await expect(add.locator('..')).toHaveCSS('opacity', '1')
  await assistant.hover()
  const hoverRow = assistant.locator('..')
  await expect.poll(() => hoverRow.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  const hoverWidth = (await hoverRow.boundingBox())!.width
  await assistant.press('Enter')
  const assistantPage = page.getByRole('region', { name: '个人助手', exact: true })
  await expect(assistantPage.getByRole('heading', { level: 1, name: '个人助手' })).toBeInViewport()
  await expect(assistantPage).toContainText('暂无助手会话')
  await expect(sidebar.getByRole('list', { name: '助手会话' })).toHaveText('暂无助手会话')
  await expect(assistant).toBeFocused()
  await expect(assistant).toHaveAttribute('aria-current', 'page')
  const row = assistant.locator('..')
  expect((await sidebar.locator('.sidebar-slider').boundingBox())?.width).toBeCloseTo(hoverWidth)
  expect((await row.boundingBox())!.width).toBeGreaterThan((await assistant.boundingBox())!.width)
  for (const name of names.slice(2)) {
    const entry = sidebar.getByRole('button', { name, exact: true })
    await entry.press('Enter')
    const content = page.getByRole('region', { name, exact: true })
    await expect(content.getByRole('heading', { level: 1, name })).toBeInViewport()
    await expect(content).toContainText('功能尚未开放。')
    await expect(content.getByRole('button')).toHaveCount(0)
    await expect(entry).toBeFocused()
    await expect(entry).toHaveAttribute('aria-current', 'page')
  }
  for (const [section, children] of [['对话', '历史对话'], ['工程开发', '工程会话'], ['个人助手', '助手会话']]) {
    const title = sidebar.getByRole('button', { name: section, exact: true })
    const list = sidebar.getByRole('list', { name: children, exact: true })
    await title.press('Enter')
    await expect(title).toHaveAttribute('aria-expanded', 'true')
    await expect(list).toBeVisible()
    await title.press('Space')
    await expect(title).toHaveAttribute('aria-expanded', 'false')
    await expect(list).toHaveCount(0)
    await expect(title).toBeFocused()
    await title.press('Enter')
    await expect(list).toBeVisible()
  }
  const assistantToggle = sectionMenu(page, '个人助手')
  await chooseSectionAction(page, '个人助手', '折叠个人助手')
  await expect(sidebar.getByRole('list', { name: '助手会话' })).toHaveCount(0)
  await expect(sidebar.getByRole('list', { name: '工程会话' })).toBeVisible()
  await expect(assistantToggle).toBeFocused()
  await page.getByRole('button', { name: '收起侧栏' }).click()
  await page.getByRole('button', { name: 'Agent', exact: true }).hover()
  const flyout = page.getByRole('navigation', { name: 'Aye Agent', exact: true })
  await flyout.getByRole('button', { name: '工程开发' }).click()
  await expect(page.getByRole('region', { name: '工程开发', exact: true })).toBeFocused()
  await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
})

test('projects inspect local Git status, remember a default service and remove only the saved entry', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const displayPath = 'D:\\本机工程\\示例'
  const project = { id: 'project', path: '\\\\?\\' + displayPath, serviceId: null as string | null }
  const services = [
    { id: 'service', name: '测试服务', enabled: true },
    { id: 'disabled', name: '停用服务', enabled: false },
  ]
  let selected = false
  let picks = 0
  const calls: string[] = []
  await page.exposeFunction('providerRequest', (command: string, params: { projectId?: string; action?: { type: string; serviceId: string } }) => {
    if (command === 'open_agent_provider') return { editId: 'guest', provider: null, services: [] }
    calls.push(command)
    if (command === 'list_agent_projects') return { projects: selected ? [project] : [], services }
    if (command === 'choose_agent_project') {
      if (++picks === 1) return null
      selected = true
      return project
    }
    if (command === 'read_agent_project') {
      expect(params.projectId).toBe(project.id)
      return { state: 'changes', changes: [{ path: 'src/main.ts', staged: true, working: true, untracked: false }], truncated: false }
    }
    if (command === 'manage_agent_project') {
      expect(params.projectId).toBe(project.id)
      if (params.action?.type === 'forget') selected = false
      if (params.action?.type === 'setService') project.serviceId = params.action.serviceId
      return { projects: selected ? [project] : [], services }
    }
  })
  await openAgent(page, async () => installed)
  const development = page.getByRole('button', { name: '工程开发', exact: true })
  await development.press('Enter')
  const panel = page.getByRole('region', { name: '本机项目' })
  const choose = agentSidebar(page).getByRole('button', { name: '添加工程目录' })
  await expect(panel.getByText('还没有保存的项目。')).toBeVisible()
  await choose.press('Enter')
  await expect.poll(() => picks).toBe(1)
  await expect(choose).toBeFocused()
  await expect(panel.getByText('还没有保存的项目。')).toBeVisible()
  await choose.press('Enter')
  await expect(agentSidebar(page).getByRole('button', { name: '示例', exact: true })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '任务说明' })).toBeFocused()
  await page.locator('.project-details > summary').click()
  await expect(panel.getByText(displayPath, { exact: true })).toBeVisible()
  await expect(panel.getByText('src/main.ts')).toBeVisible()
  await expect(panel.getByText('已暂存', { exact: true })).toBeVisible()
  await expect(panel.getByText('未暂存', { exact: true })).toBeVisible()
  const service = panel.getByLabel('项目默认服务')
  await expect(service.locator('option[value="disabled"]')).toBeDisabled()
  await service.selectOption('service')
  await expect.poll(() => project.serviceId).toBe('service')
  await page.getByRole('button', { name: '对话', exact: true }).press('Enter')
  await development.press('Enter')
  await expect(panel.getByLabel('项目默认服务')).toHaveValue('service')
  await panel.getByRole('button', { name: '移出列表' }).press('Enter')
  await expect(panel.getByRole('button', { name: '选择目录' })).toBeFocused()
  await expect(panel.getByText('还没有保存的项目。')).toBeVisible()
  expect(calls).not.toContain('send_agent_message')
})

test('project scans discard a previous account result after switching to the guest workspace', async ({ page }) => {
  const origin = 'https://aye.example'
  const user = { id: 'one', username: 'reader', nickname: '读者', role: 'member' }
  await page.addInitScript(origin => {
    localStorage.setItem('aye.account.service-origin', origin)
    localStorage.setItem('aye.account.session', JSON.stringify({ origin, protectedToken: [1, 2] }))
  }, origin)
  let finishScan!: (result: unknown) => void
  const oldScan = new Promise(resolve => { finishScan = resolve })
  const project = { id: 'account-project', path: 'D:/账号工程', serviceId: null }
  const guest = { id: 'guest-project', path: 'D:/访客工程', serviceId: null }
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest & { projectId?: string }) => {
    if (command === 'request_aye_account') {
      return args.request.operation === 'me' ? { status: 200, data: { user } } : { status: 503, data: {} }
    }
    if (command === 'open_agent_provider') return catalog('editor', null)
    if (command === 'list_agent_projects') return { projects: [args.account ? project : guest], services: [] }
    if (command === 'read_agent_project') {
      return args.projectId === project.id ? oldScan : { state: 'unavailable', reason: 'notGit' }
    }
  })
  await openAgent(page, async () => installed)
  await page.getByRole('button', { name: '工程开发', exact: true }).press('Enter')
  await page.locator('.project-details > summary').click()
  const panel = page.getByRole('region', { name: '本机项目' })
  await expect(panel.getByText(project.path)).toBeVisible()
  await expect(panel.getByRole('button', { name: '刷新改动' })).toHaveAttribute('aria-disabled', 'true')
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {
    key: 'aye.account.service-origin', newValue: 'https://new.example',
  })))
  await expect(panel.getByText(guest.path)).toBeVisible()
  finishScan({ state: 'changes', changes: [{ path: 'old-account.txt', working: true }], truncated: false })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(panel).not.toContainText('old-account.txt')
  await expect(panel).not.toContainText(project.path)
  await expect(panel.getByText('此目录没有独立的 Git 仓库。')).toBeVisible()
})

test('project tasks return to their own approvals and show the applied edit and actual test receipt', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const projects = [
    { id: 'one', path: 'D:/工程 A', serviceId: null },
    { id: 'two', path: 'D:/工程 B', serviceId: null },
  ]
  const work: ProjectWork[] = []
  const decisions: string[] = []
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest & {
    input: WorkInput; workId: string; decision: WorkDecision; approval: string | null
  }) => {
    if (command === 'open_agent_provider') return catalog('editor', null)
    if (command === 'list_agent_projects') return { projects, services: [] }
    if (command === 'list_agent_project_work') return work
    if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
    if (command === 'start_agent_project_work') {
      const id = 'work-' + args.input.projectId
      const result: ProjectWork = {
        ...args.input, id, directory: projects.find(item => item.id === args.input.projectId)?.path ?? '',
        service: '测试站', model: 'fixture', status: 'awaitingEdit',
        approval: id + '-edit', expires: 9999999999,
        edits: [{ path: 'number.txt', before: '0', after: '1', state: 'pending' }],
        steps: ['修复预期数值，再运行验证。'], failure: null, checkResult: null,
      }
      work.push(result)
      return result
    }
    if (command === 'decide_agent_project_work') {
      const selected = work.find(item => item.id === args.workId)
      if (!selected || args.approval !== selected.approval) throw Error('unexpected approval')
      decisions.push(args.approval + '-' + args.decision)
      if (args.decision === 'reconcile') {
        selected.edits[0].state = 'changed'
        return {
          ...selected,
          edits: [{ ...selected.edits[0], recoveryText: 'result=0\nuser edit stays\n' }],
        }
      }
      if (args.decision === 'deny') {
        selected.status = 'denied'
        selected.approval = null
      } else if (selected.status === 'awaitingEdit') {
        selected.status = 'awaitingCheck'
        selected.approval = selected.id + '-check'
        selected.edits[0].state = 'applied'
      } else {
        selected.status = 'completed'
        selected.approval = null
        selected.checkResult = { exitCode: 0, output: 'passed', detail: 'sample-test-pass' }
      }
      return selected
    }
  })
  await openAgent(page, async () => installed)
  const development = page.getByRole('button', { name: '工程开发', exact: true })
  await development.press('Enter')
  const panel = page.locator('.project-work')
  const sidebar = page.getByRole('navigation', { name: 'Agent 二级导航' })
  const sessions = sidebar.getByRole('list', { name: '工程会话' })
  const first = sessions.getByRole('button', { name: /^工程 A 的任务/ })
  const second = sessions.getByRole('button', { name: /^工程 B 的任务/ })
  async function launch(objective: string) {
    const input = panel.getByLabel('任务说明')
    await expect(input).toBeInViewport()
    await input.fill(objective)
    await expect(panel.getByRole('button', { name: '生成修改计划' })).toBeDisabled()
    await panel.getByRole('button', { name: '文件与验证' }).click()
    await panel.getByLabel('允许读取与编辑的文件').fill('number.txt')
    await panel.getByLabel('本地验证').selectOption('wasm')
    await panel.getByLabel('要验证的文件').fill('number.txt')
    await panel.getByLabel('测试模块的相对路径').fill('test.wasm')
    await expect(panel.getByRole('button', { name: '生成修改计划' })).toBeInViewport()
    await panel.getByRole('button', { name: '生成修改计划' }).press('Enter')
    await expect(panel.getByRole('heading', { name: objective })).toBeVisible()
  }
  await launch('工程 A 的任务')
  await expect(first).toHaveAttribute('aria-current', 'true')
  await expect(panel.getByText('修复预期数值，再运行验证。')).toBeVisible()
  await sessions.getByRole('button', { name: '新建工程任务 · 工程 B' }).press('Enter')
  await expect(panel.getByLabel('任务说明')).toBeFocused()
  await launch('工程 B 的任务')
  await expect(second).toHaveAttribute('aria-current', 'true')
  await page.getByRole('button', { name: '对话', exact: true }).press('Enter')
  await expect(sessions).toBeVisible()
  await first.press('Enter')
  await expect(first).toBeFocused()
  await expect(first).toHaveAttribute('aria-current', 'true')
  await expect(panel.getByRole('heading', { name: '工程 A 的任务' })).toBeInViewport()
  await expect(panel.getByText('D:/工程 A · 测试站 · fixture')).toBeVisible()
  await panel.getByRole('button', { name: '拒绝', exact: true }).press('Enter')
  await expect(panel.getByText('已拒绝', { exact: true })).toBeVisible()
  await expect(panel.locator('.work-title')).toBeFocused()
  const projectB = sessions.getByRole('button', { name: '工程 B', exact: true })
  await projectB.press('Enter')
  await expect(second).toHaveCount(0)
  await projectB.press('Enter')
  await second.press('Enter')
  await expect(second).toHaveAttribute('aria-current', 'true')
  await panel.getByRole('button', { name: '允许写入一次', exact: true }).press('Enter')
  await expect(panel.getByText('待审批验证', { exact: true })).toBeVisible()
  await expect(panel.getByText('测试模块的相对路径 · test.wasm')).toBeVisible()
  await panel.getByRole('button', { name: '允许运行一次验证', exact: true }).press('Enter')
  await expect(panel.getByText('验证通过 · 退出码 0')).toBeVisible()
  await expect(panel.getByText('sample-test-pass')).toBeVisible()
  expect(decisions).toEqual(['work-one-edit-deny', 'work-two-edit-allow', 'work-two-check-allow'])
  await panel.getByRole('button', { name: '重新核对文件' }).press('Enter')
  await panel.locator('summary').filter({ hasText: '文件内容有变化' }).click()
  await panel.getByText('查看写入前的完整原文').click()
  await expect(panel.locator('pre').filter({ hasText: 'user edit stays' })).toBeVisible()
})

test('project context actions target the clicked folder and confirm clearing only its history', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  const name = '一个很长的工程目录名称'.repeat(12)
  const a = { id: 'a', path: 'D:/工程甲', serviceId: null }
  const b = { id: 'b', path: 'D:/' + name, serviceId: null, pinned: false }
  let projects = [{ ...a, pinned: false }, b]
  let history: ProjectWork[] = projects.map(project => ({
    id: 'work-' + project.id, projectId: project.id, directory: project.path, objective: '任务 ' + project.id,
    paths: ['number.txt'], check: { type: 'none' }, service: '测试站', model: 'fixture', status: 'completed',
    approval: null, expires: 0, steps: [], edits: [], failure: null, checkResult: null,
  }))
  const actions: string[] = []
  await page.exposeFunction('providerRequest', (command: string, args: { projectId: string; action?: { type: string } }) => {
    if (command === 'open_agent_provider') return catalog('editor', null)
    if (command === 'list_agent_projects') return { projects, services: [] }
    if (command === 'list_agent_project_work') return history
    if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
    if (command === 'open_agent_project_folder') {
      expect(args).not.toHaveProperty('path')
      actions.push('open:' + args.projectId)
    }
    if (command === 'clear_agent_project_work') {
      actions.push('clear:' + args.projectId)
      history = history.filter(item => item.projectId !== args.projectId)
    }
    if (command === 'manage_agent_project') {
      actions.push(args.action?.type + ':' + args.projectId)
      if (args.action?.type === 'forget') projects = projects.filter(project => project.id !== args.projectId)
      else projects = projects.map(project => project.id === args.projectId ? { ...project, pinned: args.action?.type === 'pin' } : project)
      return { projects, services: [] }
    }
  })
  await openAgent(page, async () => installed)
  const sidebar = agentSidebar(page)
  const folder = sidebar.getByRole('button', { name, exact: true })
  await expect(folder).toHaveAttribute('title', b.path)
  expect(await folder.locator('span').evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true)
  const more = sidebar.getByRole('button', { name: name + '的更多操作', exact: true })
  await more.press('Enter')
  await page.getByRole('menuitem', { name: '在资源管理器中打开' }).click()
  await expect.poll(() => actions).toEqual(['open:b'])
  await more.press('Enter')
  await page.getByRole('menuitem', { name: '置顶', exact: true }).click()
  await expect(sidebar.locator('.project-folder').first()).toHaveAttribute('title', b.path)
  await folder.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '清空联调记录' }).click()
  const clear = page.getByRole('dialog', { name: '清空联调记录' })
  await expect(clear).toContainText(name)
  await clear.getByRole('button', { name: '清空联调记录', exact: true }).click()
  await expect(sidebar.getByRole('button', { name: /^任务 b/ })).toHaveCount(0)
  await expect(sidebar.getByRole('button', { name: /^任务 a/ })).toBeVisible()
  await folder.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '清空联调记录' })).toBeDisabled()
  await page.getByRole('menuitem', { name: '移出列表' }).click()
  await page.getByRole('dialog', { name: '移出列表' }).getByRole('button', { name: '移出列表' }).click()
  await expect(folder).toHaveCount(0)
  expect(actions).toEqual(['open:b', 'pin:b', 'clear:b', 'forget:b'])
})

test('starting a fresh task in the same project clears the draft and keeps a late receipt in the sidebar', async ({ page }) => {
  const project = { id: 'project', path: 'D:/工程', serviceId: null }
  const task: ProjectWork = {
    id: 'first-work', projectId: project.id, objective: '第一个任务', directory: project.path,
    paths: ['number.txt'], check: { type: 'none' }, service: '测试站', model: 'fixture',
    status: 'denied', approval: null, expires: 0, steps: [], edits: [], failure: null, checkResult: null,
  }
  let finish: (() => void) | undefined
  let saved: ProjectWork[] = []
  await page.exposeFunction('providerRequest', (command: string) => {
    if (command === 'open_agent_provider') return catalog('editor', null)
    if (command === 'list_agent_projects') return { projects: [project], services: [] }
    if (command === 'list_agent_project_work') return saved
    if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
    if (command === 'start_agent_project_work') {
      return new Promise<ProjectWork>(resolve => {
        finish = () => {
          saved = [task]
          resolve(task)
        }
      })
    }
  })
  await openAgent(page, async () => installed)
  const addTask = agentSidebar(page).getByRole('button', { name: '新建工程任务 · 工程' })
  await addTask.press('Enter')
  const objective = page.getByRole('textbox', { name: '任务说明' })
  await objective.fill(task.objective)
  const options = page.getByRole('button', { name: '文件与验证' })
  const paths = page.getByRole('textbox', { name: '允许读取与编辑的文件' })
  await options.click()
  await paths.fill('number.txt')
  const send = page.getByRole('button', { name: '生成修改计划' })
  await send.press('Enter')
  await expect.poll(() => !!finish).toBe(true)
  await addTask.press('Enter')
  await expect(objective).toBeFocused()
  await expect(objective).toHaveValue('')
  await expect(options).toHaveAttribute('aria-expanded', 'false')
  await options.click()
  await expect(paths).toHaveValue('')
  await objective.fill('第二个任务')
  finish?.()
  await expect(agentSidebar(page).getByRole('button', { name: /^第一个任务/ })).toBeVisible()
  await expect(objective).toHaveValue('第二个任务')
})

test('reopening engineering discards the old list response and schedules a single refresh', async ({ page }) => {
  await page.clock.install()
  const task: ProjectWork = {
    id: 'current-work', projectId: 'project', objective: '当前任务', directory: 'D:/示例',
    paths: ['number.txt'], check: { type: 'none' }, service: '测试站', model: 'fixture',
    status: 'denied', approval: null, expires: 0, steps: [], edits: [], failure: null, checkResult: null,
  }
  let requests = 0
  let finishFirst!: (result: ProjectWork[]) => void
  await page.exposeFunction('providerRequest', (command: string) => {
    if (command === 'open_agent_provider') return catalog('editor', null)
    if (command === 'list_agent_projects') return { projects: [], services: [] }
    if (command === 'list_agent_project_work') {
      if (++requests === 1) return new Promise<ProjectWork[]>(resolve => { finishFirst = resolve })
      return [task]
    }
  })
  await openAgent(page, async () => installed)
  const sidebar = page.getByRole('navigation', { name: 'Agent 二级导航' })
  const development = sidebar.getByRole('button', { name: '工程开发', exact: true })
  await development.press('Enter')
  await expect.poll(() => requests).toBe(1)
  await page.getByRole('button', { name: '对话', exact: true }).press('Enter')
  await chooseSectionAction(page, '工程开发', '折叠工程开发')
  await chooseSectionAction(page, '工程开发', '展开工程开发')
  await expect(sidebar.getByRole('button', { name: /^当前任务/ })).toBeVisible()
  finishFirst([{ ...task, id: 'old-work', objective: '旧任务' }])
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(sidebar.getByRole('button', { name: /^旧任务/ })).toHaveCount(0)
  await page.clock.fastForward(3100)
  await expect.poll(() => requests).toBe(3)
  await chooseSectionAction(page, '工程开发', '折叠工程开发')
  await page.clock.fastForward(3100)
  expect(requests).toBe(3)
})

test('the engine check keeps the selection on cancel', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let manual = false
  let picks = 0
  const panel = await openEngine(page, async reset => {
    if (reset) manual = false
    return manual ? selected : installed
  }, () => { manual = ++picks > 1; return manual })
  await expect(panel.getByText('引擎可用', { exact: true })).toBeVisible()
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

test('Agent settings and providers use the same content width and general settings card style', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.exposeFunction('providerRequest', (command: string) => {
    if (command === 'open_agent_provider') return catalog('editor', current)
  })
  const engine = await openEngine(page, async () => installed)
  await expect(page.getByRole('heading', { name: 'Agent 设置', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '模型服务', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '返回对话', exact: true })).toHaveCount(0)
  const cardStyle = (element: Element) => {
    const { background, borderTop, borderRadius, boxShadow, padding } = getComputedStyle(element)
    return { background, borderTop, borderRadius, boxShadow, padding }
  }
  const engineStyle = await engine.evaluate(cardStyle)
  const providers = page.locator('.agent-provider')
  const activeCard = providers.getByRole('article', { name: current.name, exact: true })
  for (const width of [1600, 700]) {
    await page.setViewportSize({ width, height: 600 })
    await agentSidebar(page).getByRole('button', { name: 'Agent 设置', exact: true }).click()
    await expect(engine).toBeVisible()
    const engineBox = await engine.boundingBox()
    await openServices(page)
    await expect(activeCard).toBeVisible()
    const providerBox = await activeCard.boundingBox()
    if (!engineBox || !providerBox) throw new Error('Expected settings and provider cards to be visible on their pages')
    expect(providerBox.x).toBeCloseTo(engineBox.x)
    expect(providerBox.width).toBeCloseTo(engineBox.width)
  }
  await expect(activeCard.getByText('正在使用', { exact: true })).toBeVisible()
  const collapsedStyle = await activeCard.evaluate(cardStyle)
  await editProvider(providers)
  const expandedStyle = await activeCard.evaluate(cardStyle)
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '设置', exact: true }).click()
  const generalStyle = await page.getByRole('region', { name: '界面语言', exact: true }).evaluate(cardStyle)
  for (const style of [engineStyle, collapsedStyle, expandedStyle]) expect(style).toEqual(generalStyle)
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
  await expect(page.getByRole('heading', { name: 'Agent settings', exact: true, level: 1 })).toBeVisible()
  await expect(panel.getByText('Engine ready', { exact: true })).toBeVisible()
  await expect(panel.getByText('Change executable')).toBeVisible()
  await expect(panel).toContainText(path)
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

async function openServices(page: Page) {
  await page.getByRole('navigation', { name: 'Agent 二级导航' }).getByRole('button', { name: '供应商' }).click()
  return page.locator('.agent-provider')
}

function service(saved: SavedProvider): Service {
  return { ...saved, version: 1, enabled: true, keys: [
    { id: saved.credentialId, alias: saved.alias, enabled: true, testedAt: null, latency: null },
  ] }
}

function catalog(editId: string, provider: SavedProvider | null) {
  return { editId, provider, services: provider ? [service(provider)] : [] }
}

const chatEntry = (page: Page) => agentSidebar(page).getByRole('button', { name: '对话', exact: true })
const editProvider = (panel: ReturnType<Page['locator']>, name = current.name) => panel.getByRole('article', { name, exact: true }).getByRole('button', { name: '编辑', exact: true }).click()
async function manageProviderKeys(panel: ReturnType<Page['locator']>, name = current.name) {
  const card = panel.getByRole('article', { name, exact: true })
  const editor = card.getByRole('button', { name: /^(编辑|收起编辑)$/ })
  if (await editor.getAttribute('aria-expanded') !== 'true') await editor.click()
  const manage = card.getByRole('button', { name: '管理密钥' })
  if (await manage.count()) await manage.click()
  return panel.getByRole('dialog', { name: '管理密钥' })
}

interface ProviderRequest {
  selection: ProviderSelection
  action: string
  account: AgentAccount | null
  editId: string
  credentialId: string
  secret?: string
  draft: ProviderDraft
  request: { operation: string }
}

const current: SavedProvider = {
  id: 'service', revision: 1, credentialId: 'saved',
  name: '测试站', baseUrl: 'https://models.example/v1', model: 'test-model', alias: '常用',
}

test('home transfers drafts into new chat and the selected project without running either', { tag: '@home' }, async ({ page }) => {
  const calls: string[] = []
  const projects = ['Aye', 'Demo'].map(id => ({ id, path: 'D:/' + id, serviceId: null }))
  await page.exposeFunction('providerRequest', (command: string) => {
    calls.push(command)
    if (command === 'open_agent_provider') return catalog('home', current)
    if (command === 'list_agent_projects') return { projects, services: [] }
    if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
    if (command === 'list_agent_chats') return [{ id: 'earlier', title: '之前的记录', providerId: current.id, profile: current }]
  })
  await startDesktop(page, async () => installed)
  const bar = page.locator('.home-composer')
  const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
  const draft = bar.locator('textarea')
  await draft.fill('整理计划')
  await bar.getByRole('button', { name: '对话', exact: true }).click()
  await draft.press('Enter')
  const chat = page.locator('.agent-chat textarea')
  await expect(chat).toHaveValue('整理计划')
  await expect(chat).toBeEditable()
  await rail.getByRole('button', { name: '工作台' }).click()
  await bar.getByRole('button', { name: '对话', exact: true }).click()
  await draft.fill('第二行')
  await draft.press('Enter')
  await expect(chat).toHaveValue('整理计划\n第二行')
  await rail.getByRole('button', { name: '工作台' }).click()
  await bar.getByRole('button', { name: 'Agent', exact: true }).click()
  await bar.locator('select').selectOption('Demo')
  await bar.locator('select').selectOption('choose')
  await expect(bar.locator('select')).toHaveValue('Demo')
  await draft.fill('检查这个项目')
  await draft.press('Enter')
  await expect(page.locator('.work-directory')).toContainText('D:/Demo')
  await expect(page.getByRole('textbox', { name: '任务说明' })).toHaveValue('检查这个项目')
  expect(calls.filter(call => call.startsWith('start_') || call.startsWith('send_') || call === 'read_agent_chat')).toEqual([])
})

test('home keeps the draft until a project directory has been chosen', { tag: '@home' }, async ({ page }) => {
  const project = { id: 'chosen', path: 'D:/' + '工程目录/'.repeat(20) + 'Aye', serviceId: null }
  await page.exposeFunction('providerRequest', (command: string) => {
    if (command === 'open_agent_provider') return catalog('home', current)
    if (command === 'choose_agent_project') return project
    if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
  })
  await page.setViewportSize({ width: 700, height: 600 })
  await startDesktop(page, async () => installed)
  const bar = page.locator('.home-composer')
  await bar.getByRole('button', { name: 'Agent', exact: true }).click()
  await bar.locator('textarea').fill('审查当前变更')
  await bar.getByRole('button', { name: '选择目录' }).click()
  await expect(bar.locator('select')).toHaveValue('chosen')
  expect(await bar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(bar.locator('textarea')).toHaveValue('审查当前变更')
  await bar.getByRole('button', { name: '交给 Agent' }).click()
  await expect(page.locator('.work-directory')).toContainText(project.path)
  await expect(page.getByRole('textbox', { name: '任务说明' })).toHaveValue('审查当前变更')
})

test('model service validates locally, tests on demand and reopens with an opaque credential', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let saved: SavedProvider | null = null
  let entries = 0
  let copies = 0
  let tests = 0
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
    switch (command) {
      case 'open_agent_provider': return catalog('guest', saved)
      case 'enter_agent_key':
        expect(args.secret).toBe('test-key-value')
        entries++
        return 'opaque'
      case 'copy_agent_key':
        expect(args.credentialId).toBe('opaque')
        expect(args.secret).toBeUndefined()
        copies++
        return
      case 'test_agent_provider': {
        expect(args.credentialId).toBe('opaque')
        expect(args.draft).toEqual({ name: current.name, baseUrl: current.baseUrl, model: current.model, alias: 'API Key' })
        tests++
        return 138
      }
      case 'save_agent_provider': {
        saved = { ...args.draft, id: 'service', credentialId: args.credentialId, revision: 1 }
        return { ...saved, catalog: catalog('guest', saved) }
      }
    }
  })
  const engine = await openEngine(page, async () => { throw 'missing' })
  await expect(engine).toContainText('未找到引擎')
  const panel = await openServices(page)
  const name = panel.getByLabel('供应商名称')
  const url = panel.getByLabel('API 基础地址')
  const password = panel.getByLabel('API 密钥')
  const connect = panel.getByRole('button', { name: '测试连接' })
  const save = panel.getByRole('button', { name: '保存配置' })
  await expect(password).toHaveAttribute('type', 'password')
  await expect(panel.locator('input:not([type=file]):visible')).toHaveCount(3)
  await name.fill(current.name)
  await expect(panel.getByText('高级设置', { exact: true })).toHaveCount(0)
  await panel.getByRole('button', { name: '新增模型', exact: true }).click()
  await expect(panel.getByLabel('模型 ID')).toBeFocused()
  await panel.getByLabel('模型 ID').fill(current.model)
  await password.fill('test-key-value')
  for (const invalid of ['http://remote.example', 'https://user@site.example', 'https://site.example/v1?x=y', 'https://site.example/responses']) {
    await url.fill(invalid)
    await expect(url).toHaveAttribute('aria-invalid', 'true')
    await expect(connect).toBeDisabled()
  }
  await url.fill(current.baseUrl + '/')
  expect(tests).toBe(0)
  await connect.click()
  await expect(panel.getByRole('status')).toContainText('138 毫秒')
  expect(entries).toBe(1)
  await expect(password).toHaveValue('')
  expect(saved).toBeNull()
  await save.click()
  await expect(panel.getByRole('article', { name: current.name })).toBeVisible()
  await chatEntry(page).click()
  await expect(page.locator('.agent-chat')).toContainText('未找到引擎')
  await page.reload()
  await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
  await openServices(page)
  await editProvider(panel)
  await expect(password).toHaveValue('')
  await expect(password).toHaveAttribute('placeholder', '••••••••••••')
  await expect(panel).not.toContainText('已保存密钥。留空沿用，填写可替换。')
  for (const width of [700, 1280]) {
    await page.setViewportSize({ width, height: 600 })
    const boxes = await Promise.all([name.boundingBox(), url.boundingBox(), password.boundingBox()])
    const [nameBox, urlBox, keyBox] = boxes
    if (!nameBox || !urlBox || !keyBox) throw new Error('Expected all provider inputs to be visible')
    expect(urlBox.x).toBeGreaterThan(nameBox.x + nameBox.width)
    expect(keyBox.x).toBeGreaterThan(urlBox.x + urlBox.width)
    for (const box of [urlBox, keyBox]) {
      expect(Math.abs(box.y - nameBox.y)).toBeLessThan(1)
      expect(Math.abs(box.width - nameBox.width)).toBeLessThan(1)
      expect(Math.abs(box.height - nameBox.height)).toBeLessThan(1)
    }
  }
  await page.setViewportSize({ width: 700, height: 600 })
  await panel.getByRole('button', { name: '复制密钥' }).click()
  await expect(panel.getByRole('status')).toHaveText('密钥已复制')
  expect(copies).toBe(1)
  await expect(password).toHaveValue('')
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
    if (command === 'open_agent_provider') return catalog('edit', current)
    if (command === 'test_agent_provider') {
      if (index < failures.length) throw failures[index++][0]
      return 0
    }
  })
  await openAgent(page, async () => installed)
  const panel = await openServices(page)
  await editProvider(panel)
  const connect = panel.getByRole('button', { name: '测试连接' })
  for (const [, message] of failures) {
    await connect.click()
    await expect(panel.getByRole('alert')).toContainText(message)
    await expect(panel).not.toContainText('private detail')
    await expect(panel.getByRole('article', { name: current.name })).toBeVisible()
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
      if (!args.account) return catalog('guest', null)
      expect(args.account).toEqual({ userId: user.id, origin })
      return catalog('account', current)
    }
    if (command === 'test_agent_provider') return pending
    if (command === 'close_agent_provider') closed.push(args.editId)
  })
  await openAgent(page, async () => installed)
  const panel = await openServices(page)
  await editProvider(panel)
  await expect(panel.getByLabel('供应商名称')).toHaveValue(current.name)
  await panel.getByRole('button', { name: '测试连接' }).click()
  await expect(panel).toContainText('正在测试')
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {
    key: 'aye.account.service-origin', newValue: 'https://new.example',
  })))
  await expect(panel).toContainText('访客空间')
  await expect.poll(() => closed).toContain('account')
  finish(777)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(panel.getByLabel('供应商名称')).toHaveValue('')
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
      if (command === 'open_agent_provider') return { editId: 'editor', provider: saved, services: [{ ...saved, version: 1, enabled: true,
        keys: [{ id: saved.credentialId, alias: saved.alias, enabled: true, testedAt: null, latency: null }] }] }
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

test('the chat composer sits below an unframed transcript and reveals model controls on demand', async ({ page }) => {
  const { panel, input, send } = await openChat(page)
  const composer = panel.locator('.chat-composer')
  const options = composer.getByRole('button', { name: '模型与服务选项' })
  const model = composer.getByLabel('模型 ID')
  const hint = panel.getByText('对话保存在本机，发送可能产生费用。')
  await expect(panel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(composer).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(send).toBeInViewport()
  await expect(model).toBeHidden()
  await expect(hint).toBeHidden()
  await options.press('Enter')
  await expect(options).toHaveAttribute('aria-expanded', 'true')
  await expect(hint).toBeVisible()
  await model.fill('example-model')
  await model.press('Escape')
  await expect(options).toBeFocused()
  await expect(options).toHaveText('example-model')
  await expect(model).toBeHidden()
  await input.fill('在占位页之间切换时保留草稿')
  const sidebar = page.getByRole('navigation', { name: 'Agent 二级导航' })
  await sidebar.getByRole('button', { name: '工程开发', exact: true }).click()
  await sidebar.getByRole('button', { name: '对话', exact: true }).click()
  await expect(input).toHaveValue('在占位页之间切换时保留草稿')
  await expect(send).toBeInViewport()
  const bottom = async () => composer.evaluate(element => innerHeight - element.getBoundingClientRect().bottom)
  expect(await bottom()).toBeLessThan(100)
  await page.setViewportSize({ width: 1440, height: 900 })
  expect(await bottom()).toBeLessThan(100)
})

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

test('concurrent first replies route updates, stops, and usage to their own chats', async ({ page }) => {
  const { panel, input } = await openChat(page)
  await input.fill('第一段')
  await input.press('Enter')
  await page.evaluate(() => {
    const chat = Reflect.get(window, 'chat')
    chat.first = { ...chat }
    chat.update(1, '第一段回复')
  })
  await newChat(page).press('Enter')
  await expect(input).toBeEditable()
  await input.fill('第二段')
  await input.press('Enter')
  await page.evaluate(() => Reflect.get(window, 'chat').update(1, '第二段回复'))
  await expect(panel.locator('.answer')).toHaveText('第二段回复')
  const ids = await page.evaluate(() => Reflect.get(window, 'chat').requests.map((r: AgentMessage) => r.chatId))
  expect(new Set(ids).size).toBe(2)
  await selectChat(page, ids[0])
  await expect(panel.locator('.answer')).toHaveText('第一段回复')
  await panel.getByRole('button', { name: '停止生成' }).click()
  await selectChat(page, ids[1])
  await expect(panel.getByRole('button', { name: '停止生成' })).toBeEnabled()
  await page.evaluate(() => {
    const chat = Reflect.get(window, 'chat')
    if (chat.stopped !== chat.requests[0].requestId) throw new Error('wrong stop target')
    chat.first.reject('stopped')
    chat.resolve({ answer: '第二段完成', usage: { inputTokens: 27, cachedInputTokens: 7, outputTokens: 3, reasoningOutputTokens: 1, totalTokens: 30 } })
  })
  await expect(panel.locator('.answer')).toHaveText('第二段完成')
  await expect(panel.locator('.receipt')).toContainText(current.baseUrl + ' · ' + current.model)
  await expect(panel.locator('.receipt')).toContainText('输入 27 · 输出 3 · 共 30 Token')
  await selectChat(page, ids[0])
  await expect(panel).toContainText('已停止生成')
  await expect(panel.locator('.receipt')).toContainText('用量未知')
  await expect(panel.locator('.answer')).toHaveText('第一段回复')
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('switching account scope closes every live reply and ignores late success and failure', async ({ page }) => {
  const { panel, input } = await openChat(page)
  await page.evaluate(() => {
    const closed: string[] = []
    const handle = Reflect.get(window, 'providerRequest')
    Object.assign(window, { closedChats: closed, providerRequest: (command: string, args: { chatId: string }) => {
      if (command === 'close_agent_chat') closed.push(args.chatId)
      return handle(command, args)
    } })
  })
  await input.fill('第一段')
  await input.press('Enter')
  await page.evaluate(() => {
    const chat = Reflect.get(window, 'chat')
    chat.first = { ...chat }
  })
  await newChat(page).press('Enter')
  await input.fill('第二段')
  await input.press('Enter')
  await expect(panel).toContainText('正在回复')
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {
    key: 'aye.account.service-origin', newValue: 'https://next.example',
  })))
  await expect.poll(() => page.evaluate(() => new Set(Reflect.get(window, 'closedChats')).size)).toBe(2)
  await page.evaluate(() => {
    const chat = Reflect.get(window, 'chat')
    chat.first.update(2, '迟到内容')
    chat.first.resolve('迟到结果')
    chat.reject('timeout')
  })
  await expect(panel.getByRole('log')).toBeHidden()
  await expect(panel).not.toContainText('迟到')
  await expect(chatHistory(page).locator('[data-session-id]')).toHaveCount(0)
  await expect(input).toHaveValue('')
})

test('disabling a key during a reply discards its late result and restores the question', async ({ page }) => {
  let finish!: (text: string) => void
  const item = service(current)
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
    if (command === 'open_agent_provider') return catalog('editor', current)
    if (command === 'send_agent_message') return new Promise<string>(resolve => { finish = resolve })
    if (command === 'manage_agent_provider') {
      expect(args.action).toBe('toggleKey')
      item.keys[0].enabled = false
      item.credentialId = ''
      item.version++
      return { editId: 'editor', provider: null, services: [item] }
    }
  })
  await openAgent(page, async () => installed)
  const chat = page.locator('.agent-chat')
  const input = chat.getByLabel('消息', { exact: true })
  await input.fill('仅等待本轮')
  await input.press('Enter')
  await expect(chat).toContainText('正在回复')
  const panel = await openServices(page)
  const keys = await manageProviderKeys(panel)
  await keys.getByRole('button', { name: '停用密钥' }).click()
  await expect(keys.getByRole('button', { name: '启用密钥' })).toBeEnabled()
  await keys.getByRole('button', { name: '关闭弹窗' }).click()
  finish('已撤销的回复')
  await chatEntry(page).click()
  await expect(chat).toContainText('本轮已停止')
  await expect(chat).not.toContainText('已撤销的回复')
  await expect(input).toHaveValue('仅等待本轮')
  await expect(chat.getByRole('button', { name: '发送' })).toBeDisabled()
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
  await editProvider(await openServices(page))
  await page.locator('.agent-provider').getByLabel('模型 ID').fill('new-model')
  await chatEntry(page).click()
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
    if (command === 'open_agent_provider') return catalog('editor', current)
    if (command === 'list_agent_chats') return ['other', 'old', 'a', 'b', 'missing'].map(id => ({
      profile: id === 'old' ? null : { baseUrl: current.baseUrl, credentialId: current.credentialId, model: current.model },
      id, providerId: id === 'other' ? 'other' : current.id, title: '标题'.repeat(20) + id, updated: Date.now(), revision: id === 'old' ? 0 : 1,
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
  const fresh = newChat(page)
  await expect(panel.locator('.answer')).toHaveText('回答 a')
  await page.reload()
  await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
  await expect(panel.locator('.answer')).toHaveText('回答 a')
  expect(reads).toEqual(['a', 'a'])
  expect(calls).toHaveLength(0)
  await input.fill('继续甲')
  await selectChat(page, 'b')
  await expect(input).toBeDisabled()
  await selectChat(page, 'a')
  await expect(input).toHaveValue('继续甲')
  await expect(panel.locator('.answer')).toHaveText('回答 a')
  finishB()
  await input.press('Enter')
  await expect(panel.locator('.answer')).toHaveText(['回答 a', '新回复'])
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ chatId: 'a', providerId: current.id, continuing: true, revision: 1, text: '继续甲' })
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await selectChat(page, 'other')
  await expect(panel.locator('.answer')).toHaveText('回答 other')
  await expect(input).toBeDisabled()
  await selectChat(page, 'old')
  await expect(panel.locator('.answer')).toHaveText('回答 old')
  await expect(panel).toContainText('之前的服务配置')
  await expect(input).toBeDisabled()
  await selectChat(page, 'missing')
  await expect(panel.getByRole('alert')).toContainText('找不到对应的 Codex 历史记录')
  await expect(input).toBeDisabled()
  await fresh.press('Enter')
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
    if (command === 'open_agent_provider') return catalog(String(++editor), current)
    if (command === 'list_agent_chats') {
      lists.push(args.editId)
      return []
    }
    if (command === 'send_agent_message') return new Promise<string>(resolve => { finish = resolve })
  })
  await openAgent(page, async () => installed)
  const panel = page.locator('.agent-chat')
  const input = panel.getByLabel('消息', { exact: true })
  await expect(chatHistory(page).locator('[data-session-id]')).toHaveCount(0)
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

test('new provider fetches models with its own key, then becomes the explicit chat default', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const a = service(current)
  const b = service({ ...current, id: 'second', name: '备用站', alias: '备用', model: 'model-b',
    credentialId: 'second-key', baseUrl: 'https://second.example/v1', effort: 'high', models: ['model-c', 'model-d'],
    contextWindow: 32768, modelSettings: { 'model-c': { effort: 'low', contextWindow: 8192 }, 'model-d': {} } })
  const calls: string[] = []
  const activations: { selection: ProviderSelection; action: string }[] = []
  let modelFetches = 0
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
    if (command === 'open_agent_provider') return catalog('editor', current)
    if (command === 'enter_agent_key') {
      expect(args.selection).toBeNull()
      expect(args.draft.baseUrl).toBe(b.baseUrl)
      return b.credentialId
    }
    if (command === 'list_agent_models') {
      expect(args.credentialId).toBe(b.credentialId)
      expect(['', b.model]).toContain(args.draft.model)
      return ++modelFetches === 1 ? ['model-a', b.model, 'model-c', 'model-d'] : ['model-d', 'model-c']
    }
    if (command === 'save_agent_provider') {
      expect(args.selection).toBeNull()
      expect(args.draft).toMatchObject({ model: 'model-b', effort: 'high', alias: 'API Key', models: ['model-c', 'model-d'], contextWindow: 32768, modelSettings: b.modelSettings })
      b.enabled = false
      return { ...b, catalog: { editId: 'editor', provider: a, services: [a, b] } }
    }
    if (command === 'manage_agent_provider') {
      expect(args.selection).toEqual({ id: b.id, keyId: b.credentialId, version: 1 })
      calls.push(args.action)
      activations.push({ selection: args.selection, action: args.action })
      a.enabled = false
      b.enabled = true
      return { editId: 'editor', provider: b, services: [a, b] }
    }
  })
  await openAgent(page, async () => installed)
  const panel = await openServices(page)
  await panel.getByRole('button', { name: '供应商', exact: true }).click()
  await expect(panel.getByLabel('供应商名称')).toBeFocused()
  await panel.getByLabel('供应商名称').fill(b.name)
  await panel.getByLabel('API 基础地址').fill(b.baseUrl)
  await panel.getByLabel('API 密钥').fill('second-key-value')
  await panel.getByRole('button', { name: '获取模型列表' }).click()
  const models = page.getByRole('dialog', { name: '选择模型' })
  const search = models.getByRole('searchbox', { name: '搜索模型' })
  const cancel = models.getByRole('button', { name: '取消', exact: true })
  const add = models.getByRole('button', { name: '添加', exact: true })
  await expect(search).toBeFocused()
  await expect(add).toBeDisabled()
  for (const width of [700, 1280]) {
    await page.setViewportSize({ width, height: 600 })
    const [dialogBox, cancelBox, addBox] = await Promise.all([models.boundingBox(), cancel.boundingBox(), add.boundingBox()])
    if (!dialogBox || !cancelBox || !addBox) throw new Error('Expected model picker footer buttons to be visible')
    expect(cancelBox.x).toBeGreaterThan(dialogBox.x + dialogBox.width / 2)
    expect(cancelBox.x + cancelBox.width).toBeLessThan(addBox.x)
    expect(addBox.y).toBeCloseTo(cancelBox.y)
    expect(dialogBox.x + dialogBox.width - addBox.x - addBox.width).toBeLessThan(24)
    expect(dialogBox.y + dialogBox.height - addBox.y - addBox.height).toBeLessThan(24)
  }
  await page.setViewportSize({ width: 700, height: 600 })
  await search.fill(b.model)
  await expect(models.getByRole('checkbox', { name: 'model-a', exact: true })).toHaveCount(0)
  await models.getByRole('checkbox', { name: b.model, exact: true }).press('Space')
  await search.fill('')
  await models.getByRole('checkbox', { name: 'model-c', exact: true }).check()
  await add.click()
  await expect(models).toBeHidden()
  await expect(panel.getByRole('button', { name: '获取模型列表' })).toBeFocused()
  const ids = panel.getByLabel('模型 ID')
  const contexts = panel.getByLabel('上下文窗口（Token）')
  const reasoning = panel.getByLabel('推理强度')
  await expect(ids).toHaveCount(2)
  await panel.getByRole('button', { name: '获取模型列表' }).click()
  for (const model of [b.model, 'model-c']) {
    const configured = models.getByRole('checkbox', { name: model, exact: true })
    await expect(configured).toBeChecked()
    await expect(configured).toBeDisabled()
  }
  const newModel = models.getByRole('checkbox', { name: 'model-d', exact: true })
  await expect(add).toBeDisabled()
  await newModel.check()
  await cancel.click()
  await expect(ids).toHaveCount(2)
  await panel.getByRole('button', { name: '获取模型列表' }).click()
  await expect(newModel).not.toBeChecked()
  await newModel.check()
  await add.click()
  await expect(ids).toHaveCount(3)
  await expect(ids.nth(2)).toHaveValue('model-d')
  await panel.getByRole('button', { name: '获取模型列表' }).click()
  await expect(newModel).toBeChecked()
  await expect(add).toBeDisabled()
  await cancel.click()
  await panel.getByRole('button', { name: '移除模型 3' }).click()
  await panel.getByRole('button', { name: '新增模型', exact: true }).click()
  await ids.nth(2).fill('temporary')
  await panel.getByRole('button', { name: '移除模型 3' }).click()
  await expect(ids.nth(1)).toBeFocused()
  await panel.getByRole('button', { name: '新增模型', exact: true }).click()
  await ids.nth(2).fill('model-d')
  await contexts.nth(0).fill('100')
  await expect(panel.getByRole('button', { name: '保存配置' })).toBeDisabled()
  await contexts.nth(0).fill('32768')
  await contexts.nth(1).fill('8192')
  await reasoning.nth(0).selectOption('high')
  await reasoning.nth(1).selectOption('low')
  await panel.getByRole('button', { name: '保存配置' }).click()
  await expect(panel.getByRole('article', { name: b.name })).toContainText(b.model)
  await expect(page.locator('.agent-chat')).toContainText(current.model)
  expect(calls).toEqual([])
  const activeSwitch = panel.getByRole('switch', { name: '启用供应商 测试站', exact: true })
  await expect(activeSwitch).toBeChecked()
  const backupSwitch = panel.getByRole('switch', { name: '启用供应商 备用站', exact: true })
  await expect(backupSwitch).not.toBeChecked()
  await backupSwitch.click()
  await expect(backupSwitch).toBeChecked()
  await expect(panel.getByRole('article', { name: b.name })).toContainText('正在使用')
  await expect(panel.getByRole('article', { name: current.name }).getByRole('switch')).not.toBeChecked()
  expect(activations).toEqual([{ selection: { id: b.id, keyId: b.credentialId, version: 1 }, action: 'default' }])
  await editProvider(panel, b.name)
  await expect(ids.nth(1)).toHaveValue('model-c')
  await expect(contexts.nth(0)).toHaveValue('32768')
  await expect(contexts.nth(1)).toHaveValue('8192')
  await chatEntry(page).click()
  await expect(page.locator('.agent-chat')).toContainText(b.model)
  expect(calls).toEqual(['default'])
  await page.locator('.agent-chat').getByRole('button', { name: '模型与服务选项' }).click()
  expect(await page.locator('.agent-chat datalist option').evaluateAll(options => options.map(option => option.getAttribute('value')))).toEqual(['model-b', 'model-c', 'model-d'])
  await page.locator('.agent-chat').getByLabel('模型 ID').fill('model-c')
  await expect(page.locator('.agent-chat').getByLabel('推理强度')).toHaveValue('low')
  await openServices(page)
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('a second key can be added, disabled and removed without replacing the first', async ({ page }) => {
  const provider = service(current)
  const backup = { id: 'backup', alias: '备用', enabled: true, testedAt: Date.now(), latency: 81 }
  const actions: string[] = []
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
    if (command === 'open_agent_provider') return catalog('editor', current)
    if (command === 'enter_agent_key') {
      expect(args.selection).toEqual({ id: provider.id, version: 1, keyId: '' })
      return backup.id
    }
    if (command === 'save_agent_provider') {
      expect(args.selection.keyId).toBe('')
      provider.version++
      provider.keys.push(backup)
      return { ...current, alias: backup.alias, credentialId: backup.id, catalog: { editId: 'editor', provider: current, services: [provider] } }
    }
    if (command === 'manage_agent_provider') {
      expect(args.selection).toEqual({ id: provider.id, version: provider.version, keyId: backup.id })
      provider.version++
      actions.push(args.action)
      if (args.action === 'toggleKey') backup.enabled = false
      if (args.action === 'deleteKey') provider.keys.pop()
      return { editId: 'editor', provider: current, services: [provider] }
    }
  })
  await openAgent(page, async () => installed)
  const panel = await openServices(page)
  let keys = await manageProviderKeys(panel)
  await expect(keys).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(keys).toBeHidden()
  await expect(panel.getByRole('button', { name: '管理密钥' })).toBeFocused()
  keys = await manageProviderKeys(panel)
  await keys.getByRole('button', { name: '新增密钥' }).click()
  await expect(panel.getByLabel('API 密钥')).toBeFocused()
  await panel.getByLabel('API 密钥').fill('another-key')
  await panel.getByRole('button', { name: '保存配置' }).click()
  keys = await manageProviderKeys(panel)
  await keys.getByLabel('已存密钥', { exact: true }).selectOption(backup.id)
  await expect(keys.getByText(/81 毫秒/)).toBeVisible()
  await keys.getByRole('button', { name: '编辑密钥' }).click()
  await expect(panel.getByLabel('API 密钥')).toBeFocused()
  keys = await manageProviderKeys(panel)
  await expect(keys.getByLabel('已存密钥', { exact: true })).toHaveValue(backup.id)
  await keys.getByRole('button', { name: '停用密钥' }).click()
  await expect(keys.getByRole('button', { name: '编辑密钥' })).toBeDisabled()
  await keys.getByRole('button', { name: '删除密钥' }).click()
  await page.getByRole('dialog', { name: '删除密钥' }).getByRole('button', { name: '取消' }).click()
  expect(actions).toEqual(['toggleKey'])
  await keys.getByRole('button', { name: '删除密钥' }).click()
  await page.getByRole('dialog', { name: '删除密钥' }).getByRole('button', { name: /删除/ }).click()
  await expect(keys.getByLabel('已存密钥', { exact: true })).toHaveValue(current.credentialId)
  await keys.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(panel.getByLabel('API 密钥')).toHaveValue('')
  await expect(panel.getByRole('button', { name: '测试连接' })).toBeEnabled()
  expect(actions).toEqual(['toggleKey', 'deleteKey'])
})

test('cloud provider snapshots are explicit and restore as an unbound local draft', async ({ page }) => {
  const origin = 'https://aye.example'
  const user = { id: 'one', username: 'reader', nickname: '读者', role: 'member' }
  const remote = { name: '另一台电脑的配置', baseUrl: 'https://other.example/v1', model: 'remote-model', models: ['additional'] }
  const local = { name: current.name, baseUrl: current.baseUrl, model: current.model }
  await page.addInitScript(origin => {
    localStorage.setItem('aye.account.service-origin', origin)
    localStorage.setItem('aye.account.session', JSON.stringify({ origin, protectedToken: [1, 2] }))
  }, origin)
  let writes = 0
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest & { request: { body: unknown } }) => {
    if (command === 'open_agent_provider') return args.account ? catalog('account', current) : catalog('guest', null)
    if (command !== 'request_aye_account') return
    if (args.request.operation === 'me') return { status: 200, data: { user } }
    if (args.request.operation === 'readAgentProviders') return { status: 200, data: { revision: 1, providers: [remote] } }
    if (args.request.operation === 'updateAgentProviders') {
      if (++writes === 1) {
        expect(args.request.body).toEqual({ revision: 1, providers: [local] })
        return { status: 200, data: { status: 'conflict', snapshot: { revision: 2, providers: [remote] } } }
      }
      expect(args.request.body).toEqual({ revision: 2, providers: [local] })
      return { status: 200, data: { status: 'saved', snapshot: { revision: 3, providers: [local] } } }
    }
  })
  await page.setViewportSize({ width: 700, height: 600 })
  await openAgent(page, async () => installed)
  const panel = await openServices(page)
  const title = page.getByRole('heading', { name: '供应商', level: 1, exact: true })
  const cloudButton = panel.getByRole('button', { name: '云端配置', exact: true })
  const addButton = panel.getByRole('button', { name: '供应商', exact: true })
  await expect(title).toBeVisible()
  await expect(cloudButton).toBeEnabled()
  await expect(addButton).toBeEnabled()
  for (const width of [700, 1600]) {
    await page.setViewportSize({ width, height: 600 })
    const [titleBox, cloudBox, addBox, panelBox] = await Promise.all([
      title.boundingBox(), cloudButton.boundingBox(), addButton.boundingBox(), panel.boundingBox(),
    ])
    if (!titleBox || !cloudBox || !addBox || !panelBox) throw new Error('Expected the supplier heading and actions to be visible')
    expect(cloudBox.x).toBeGreaterThan(titleBox.x + titleBox.width)
    expect(addBox.x).toBeGreaterThan(cloudBox.x + cloudBox.width)
    expect(addBox.x + addBox.width).toBeCloseTo(panelBox.x + panelBox.width)
    expect(cloudBox.y + cloudBox.height / 2).toBeCloseTo(titleBox.y + titleBox.height / 2, 0)
    expect(addBox.y).toBeCloseTo(cloudBox.y)
  }
  await page.setViewportSize({ width: 700, height: 600 })
  await expect(page.getByRole('button', { name: '返回对话' })).toHaveCount(0)
  await expect(panel.locator('input[type=file]')).toHaveCount(0)
  const card = panel.getByRole('article', { name: current.name })
  await expect(card).toContainText('正在使用')
  await expect(card.getByRole('textbox')).toHaveCount(0)
  await cloudButton.click()
  const cloud = page.getByRole('dialog', { name: '云端配置' })
  await expect(cloud).toContainText(remote.name)
  expect(writes).toBe(0)
  const replace = cloud.getByRole('button', { name: '用本机配置替换云端' })
  await replace.click()
  await expect(cloud.getByRole('alert')).toContainText('已在其他设备上变化')
  await replace.click()
  await expect(cloud.getByRole('status')).toContainText('已保存到云端')
  await cloud.getByRole('listitem').filter({ hasText: local.name }).getByRole('button', { name: '载入为新配置' }).click()
  await expect(cloud).toBeHidden()
  await expect(panel.getByLabel('API 基础地址')).toHaveValue(local.baseUrl)
  await expect(panel.getByLabel('模型 ID')).toHaveValue(current.model)
  await expect(panel.getByLabel('API 密钥')).toBeFocused()
  await expect(panel.getByLabel('API 密钥')).toHaveValue('')
  await expect(panel.getByRole('button', { name: '保存配置' })).toBeDisabled()
  await expect(card).toContainText('正在使用')
})

test('disabling the default retains read-only history until a provider is explicitly chosen', async ({ page }) => {
  const provider = service(current)
  const actions: string[] = []
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
    if (command === 'open_agent_provider') return catalog('editor', current)
    if (command === 'list_agent_chats') return [{ id: 'a', title: '历史', providerId: current.id, updated: Date.now(), revision: 1,
      profile: { baseUrl: current.baseUrl, credentialId: current.credentialId, model: current.model } }]
    if (command === 'read_agent_chat') return [{ id: 'turn', question: '之前的问题', answer: '之前的回复' }]
    if (command === 'manage_agent_provider') {
      actions.push(args.action)
      if (args.action === 'toggle') provider.enabled = !provider.enabled
      if (args.action === 'default') provider.enabled = true
      provider.version++
      return { editId: 'editor', provider: args.action === 'default' ? current : null, services: [provider] }
    }
  })
  await openAgent(page, async () => installed)
  const chat = page.locator('.agent-chat')
  await expect(chat.locator('.answer')).toHaveText('之前的回复')
  const panel = await openServices(page)
  const card = panel.getByRole('article', { name: current.name })
  await expect(card.getByRole('list', { name: '模型列表' })).toContainText(current.model)
  const switchControl = card.getByRole('switch', { name: '启用供应商 测试站', exact: true })
  await expect(switchControl).toBeChecked()
  await switchControl.click()
  await expect(switchControl).not.toBeChecked()
  await expect(card).not.toContainText('正在使用')
  await chatEntry(page).click()
  await selectChat(page, 'a')
  await expect(chat.locator('.answer')).toHaveText('之前的回复')
  await expect(chat.getByLabel('消息', { exact: true })).toBeDisabled()
  await openServices(page)
  await expect(switchControl).not.toBeChecked()
  await switchControl.click()
  await expect(switchControl).toBeChecked()
  await chatEntry(page).click()
  await expect(chat.getByLabel('消息', { exact: true })).toBeEditable()
  await expect(chat.locator('.answer')).toHaveText('之前的回复')
  expect(actions).toEqual(['toggle', 'default'])
})

test('a running chat keeps its key and model when a new key becomes the default', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  const a = service(current)
  const calls: AgentMessage[] = []
  let finish!: (text: string) => void
  const saved = { ...current, credentialId: 'spare', alias: '备用' }
  const entries: { id: string; title: string; updated: number; providerId: string; revision: number; profile: object }[] = []
  let active = current
  await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest & { request: AgentMessage; chatId: string }) => {
    if (command === 'open_agent_provider') return { editId: 'editor', provider: active, services: [a] }
    if (command === 'list_agent_chats') return entries
    if (command === 'read_agent_chat') return [{ id: 't', question: '原问题', answer: '原回复' }]
    if (command === 'send_agent_message') {
      const req = args.request
      calls.push(req)
      if (!req.continuing) entries.unshift({ id: req.chatId, updated: Date.now(), title: req.text, providerId: a.id,
        revision: req.revision, profile: { ...req.choice, baseUrl: a.baseUrl } })
      if (calls.length === 1) return new Promise<string>(resolve => { finish = resolve })
      return '回复 ' + calls.length
    }
    if (command === 'enter_agent_key') return saved.credentialId
    if (command === 'save_agent_provider') {
      a.keys.push({ id: saved.credentialId, alias: saved.alias, enabled: true, testedAt: null, latency: null })
      a.version++
      return { ...saved, catalog: { editId: 'editor', provider: current, services: [a] } }
    }
    if (command === 'manage_agent_provider') {
      expect(args.action).toBe('default')
      Object.assign(a, saved, { revision: 2, version: 3 })
      active = { ...saved, revision: 2 }
      return { editId: 'editor', provider: active, services: [a] }
    }
  })
  await openAgent(page, async () => installed)
  const chat = page.locator('.agent-chat')
  const input = chat.getByLabel('消息', { exact: true })
  const model = chat.getByLabel('模型 ID')
  const key = chat.getByLabel('Key 别名')
  const effort = chat.getByLabel('推理强度')
  await chat.getByRole('button', { name: '模型与服务选项' }).click()
  await model.fill('custom-a')
  await effort.selectOption('high')
  await input.fill('原问题')
  await input.press('Enter')
  await expect(model).toBeDisabled()
  await expect(key).toBeDisabled()
  const panel = await openServices(page)
  let keys = await manageProviderKeys(panel)
  await keys.getByRole('button', { name: '新增密钥' }).click()
  await panel.getByLabel('API 密钥').fill('spare-key-value')
  await panel.getByRole('button', { name: '保存配置' }).click()
  keys = await manageProviderKeys(panel)
  await keys.getByLabel('已存密钥', { exact: true }).selectOption(saved.credentialId)
  await keys.getByRole('button', { name: '设为默认服务和密钥' }).click()
  await expect(keys.getByRole('button', { name: '设为默认服务和密钥' })).toHaveCount(0)
  await keys.getByRole('button', { name: '关闭弹窗' }).click()
  await chatEntry(page).click()
  await expect(chat).toContainText('正在回复')
  await chat.getByRole('button', { name: '模型与服务选项' }).click()
  finish('原回复')
  await expect(chat.locator('.answer')).toHaveText('原回复')
  await expect(key).toHaveValue(current.credentialId)
  await expect(model).toHaveValue('custom-a')
  await input.fill('草稿')
  await newChat(page).press('Enter')
  await expect(key).toHaveValue(saved.credentialId)
  await expect(model).toHaveValue(current.model)
  await expect(effort).toHaveValue('auto')
  await input.fill('新问题')
  await input.press('Enter')
  await expect(chat.locator('.answer')).toHaveText('回复 2')
  await selectChat(page, calls[0].chatId)
  await expect(input).toHaveValue('草稿')
  await expect(key).toHaveValue(current.credentialId)
  await expect(model).toHaveValue('custom-a')
  await expect(effort).toHaveValue('high')
  await input.press('Enter')
  await expect(chat.locator('.answer').last()).toHaveText('回复 3')
  expect(calls[0].choice).toMatchObject({ credentialId: current.credentialId, model: 'custom-a', effort: 'high', version: 1 })
  expect(calls[1].choice).toMatchObject({ credentialId: saved.credentialId, version: 3 })
  expect(calls[2]).toMatchObject({ chatId: calls[0].chatId, continuing: true, revision: 2,
    choice: { credentialId: current.credentialId, model: 'custom-a', effort: 'high', version: 3 } })
  expect(await chat.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('history restores its own choices, same-site switching is explicit and a new site starts empty', async ({ page }) => {
  const a = service(current)
  const b = service({ ...current, id: 'second', credentialId: 'b-key', baseUrl: 'https://second.example/v1',
    name: '第二站', alias: '第二站密钥', model: 'model-b', effort: 'high' })
  const calls: AgentMessage[] = []
  a.keys.push({ id: 'spare', alias: '备用', enabled: true, testedAt: null, latency: null })
  let finishModels!: (items: string[]) => void
  await page.exposeFunction('providerRequest', (command: string, args: { request: AgentMessage; chatId: string }) => {
    if (command === 'open_agent_provider') return { editId: 'editor', provider: b, services: [a, b] }
    if (command === 'list_agent_chats') return [
      { id: 'first', title: '原会话', providerId: a.id, revision: 1, updated: Date.now(),
        profile: { baseUrl: a.baseUrl, credentialId: a.credentialId, model: 'previous', effort: 'low' } },
      { id: 'removed', title: '已撤销', providerId: a.id, revision: 1, updated: Date.now(),
        profile: { baseUrl: a.baseUrl, credentialId: 'removed', model: 'old' } },
    ]
    if (command === 'list_agent_models') return new Promise<string[]>(resolve => { finishModels = resolve })
    if (command === 'read_agent_chat') return [{ id: 'turn', question: '原问题', answer: '原回复' }]
    if (command === 'send_agent_message') {
      calls.push(args.request)
      return '新回复'
    }
  })
  await openAgent(page, async () => installed)
  const chat = page.locator('.agent-chat')
  const input = chat.getByLabel('消息', { exact: true })
  const model = chat.getByLabel('模型 ID')
  const site = chat.getByLabel('供应商', { exact: true })
  await expect(chat.locator('.answer')).toHaveText('原回复')
  await chat.getByRole('button', { name: '模型与服务选项' }).click()
  await expect(site).toHaveValue(a.id)
  await expect(model).toHaveValue('previous')
  await chat.getByRole('button', { name: '获取模型列表' }).click()
  await chat.getByLabel('Key 别名').selectOption('spare')
  finishModels(['late-model'])
  await model.fill('model-a2')
  await expect(chat.locator('datalist option')).toHaveCount(1)
  await input.fill('继续')
  await input.press('Enter')
  await expect(chat.locator('.answer').last()).toHaveText('新回复')
  expect(calls[0]).toMatchObject({ providerId: a.id, chatId: 'first', continuing: true,
    choice: { credentialId: 'spare', model: 'model-a2', effort: 'low' } })
  await input.fill('原站草稿')
  await site.selectOption(b.id)
  const confirm = page.getByRole('dialog')
  await expect(confirm).toContainText(b.baseUrl)
  await confirm.getByRole('button', { name: '取消' }).click()
  await expect(site).toHaveValue(a.id)
  await expect(input).toHaveValue('原站草稿')
  await site.selectOption(b.id)
  await confirm.getByRole('button', { name: '新对话' }).click()
  await expect(chat.getByRole('log')).toBeHidden()
  await expect(input).toHaveValue('')
  await expect(model).toHaveValue('model-b')
  expect(calls).toHaveLength(1)
  await input.fill('独立问题')
  await site.selectOption(a.id)
  await expect(input).toHaveValue('')
  await input.fill('另一份草稿')
  await site.selectOption(b.id)
  await expect(input).toHaveValue('独立问题')
  await input.press('Enter')
  await expect(chat.locator('.answer')).toHaveText('新回复')
  expect(calls[1]).toMatchObject({ providerId: b.id, continuing: false, choice: { credentialId: 'b-key', model: 'model-b', effort: 'high' } })
  expect(calls[1].chatId).not.toBe('first')
  await selectChat(page, 'first')
  await expect(input).toHaveValue('原站草稿')
  await selectChat(page, 'removed')
  await expect(chat).toContainText('请为这段对话选择可用的密钥')
  await input.fill('等待重选')
  await expect(chat.getByRole('button', { name: '发送' })).toBeDisabled()
  await chat.getByLabel('Key 别名').selectOption(a.credentialId)
  await expect(chat.getByRole('button', { name: '发送' })).toBeEnabled()
})

async function openTransfer(page: Page, send: (request: AgentMessage) => string | Promise<string>) {
  await page.setViewportSize({ width: 700, height: 600 })
  const a = service(current)
  const b = service({ ...current, id: 'b', name: '第二站', baseUrl: 'https://second.example/v1',
    credentialId: 'key-b', alias: '第二把', model: 'model-b' })
  const requests: AgentMessage[] = []
  const closed: string[] = []
  await page.exposeFunction('providerRequest', (command: string, args: { request: AgentMessage; chatId: string }) => {
    if (command === 'close_agent_chat') closed.push(args.chatId)
    if (command === 'open_agent_provider') return { editId: 'editor', provider: a, services: [a, b] }
    if (command === 'list_agent_chats') return [{ id: 'original', title: '原会话', head: 'head-a', providerId: a.id,
      revision: 1, updated: Date.now(), profile: { baseUrl: a.baseUrl, credentialId: a.credentialId, model: a.model } }]
    if (command === 'read_agent_chat') return [{ id: 'turn', question: '原站问题', answer: '原站回复' }]
    if (command === 'send_agent_message') {
      requests.push(args.request)
      return send(args.request)
    }
  })
  await openAgent(page, async () => installed)
  const chat = page.locator('.agent-chat')
  await expect(chat.locator('.answer')).toHaveText('原站回复')
  await chat.getByRole('button', { name: '模型与服务选项' }).click()
  const input = chat.getByLabel('消息', { exact: true })
  const site = chat.getByLabel('供应商', { exact: true })
  return { chat, input, site, dialog: page.getByRole('dialog'), requests, closed }
}

test('a switch during generation waits for completion and forks both ways in the same chat', async ({ page }) => {
  let finish!: (text: string) => void
  const { chat, input, site, dialog, requests } = await openTransfer(page, req => req.text === '处理中'
    ? new Promise<string>(resolve => { finish = resolve }) : req.providerId + ' 回复')
  await input.fill('处理中')
  await input.press('Enter')
  await expect(chat).toContainText('正在回复')
  await site.selectOption('b')
  await expect(chat).toContainText('下轮改用「第二站」')
  await expect(dialog).toBeHidden()
  await chat.getByRole('button', { name: '取消' }).click()
  await expect(site).toHaveValue(current.id)
  await site.selectOption('b')
  finish('处理完成')
  await expect(dialog).toContainText('2 轮历史')
  await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
  await expect(dialog.getByRole('button', { name: '携带历史继续' })).toBeInViewport()
  await dialog.getByRole('button', { name: '携带历史继续' }).click()
  await expect(chat).toContainText('完整历史和当前消息')
  await expect(chat.getByLabel('Key 别名')).toHaveValue('key-b')
  expect(requests).toHaveLength(1)
  await input.fill('追问 B')
  await input.press('Enter')
  await expect(chat.locator('.answer').last()).toHaveText('b 回复')
  await site.selectOption(current.id)
  await dialog.getByRole('button', { name: '携带历史继续' }).click()
  await input.fill('追问 A')
  await input.press('Enter')
  await expect(chat.locator('.answer')).toHaveText(['原站回复', '处理完成', 'b 回复', 'service 回复'])
  expect(requests.map(req => req.providerId)).toEqual([current.id, 'b', current.id])
  expect(requests.every(req => req.chatId === 'original' && req.continuing)).toBe(true)
  expect(requests[1].forkFrom).toBe(requests[0].requestId)
  expect(requests[2].forkFrom).toBe(requests[1].requestId)
  expect(await chat.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('summary starts an independent thread with only the reviewed text, preserving the original draft', async ({ page }) => {
  const { chat, input, site, dialog, requests } = await openTransfer(page, () => '摘要回复')
  await input.fill('留在原站')
  await site.selectOption('b')
  const confirm = dialog.getByRole('button', { name: '仅带已确认摘要' })
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel('本地填写摘要').fill('授权摘要')
  await confirm.click()
  await expect(input).toHaveValue('授权摘要')
  await chat.getByRole('button', { name: '返回原对话' }).click()
  await expect(input).toHaveValue('留在原站')
  await site.selectOption('b')
  await expect(dialog.getByLabel('本地填写摘要')).toHaveValue('')
  await dialog.getByLabel('本地填写摘要').fill('核对过的内容')
  await confirm.click()
  expect(requests).toHaveLength(0)
  await input.press('Enter')
  await expect(chat.locator('.answer')).toHaveText('摘要回复')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ text: '核对过的内容', continuing: false, providerId: 'b', summaryOnly: true })
  expect(requests[0].chatId).not.toBe('original')
  expect(requests[0].forkFrom).toBeUndefined()
  expect(JSON.stringify(requests)).not.toMatch(/原站|head-a/)
  await selectChat(page, 'original')
  await expect(input).toHaveValue('留在原站')
  await expect(chat.locator('.answer')).toHaveText('原站回复')
})

for (const [code, message] of [['protocol', '协议不兼容'], ['timeout', '等待回复超时'], ['serviceError', '模型服务未能完成请求']]) {
  test('a failed fork keeps the source without fallback or retry on ' + code, async ({ page }) => {
    const { chat, input, site, dialog, requests } = await openTransfer(page, req => {
      if (req.providerId === 'b') throw code
      return '原站继续'
    })
    await input.fill('原草稿')
    await site.selectOption('b')
    await dialog.getByRole('button', { name: '携带历史继续' }).click()
    await input.fill('仅给 B 的追问')
    await input.press('Enter')
    await expect(chat.getByRole('alert')).toContainText(message)
    await expect(chat.getByRole('alert')).toContainText('目标站可能已收到请求并计费')
    await expect(input).toHaveValue('仅给 B 的追问')
    await expect(chat.locator('.answer')).toHaveText('原站回复')
    await chat.getByRole('button', { name: '返回原对话' }).click()
    await expect(input).toHaveValue('原草稿')
    await expect(site).toHaveValue(current.id)
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ forkFrom: 'head-a', chatId: 'original', providerId: 'b' })
    await input.press('Enter')
    await expect(chat.locator('.answer')).toHaveText(['原站回复', '原站继续'])
    expect(requests).toHaveLength(2)
    expect(requests[1].forkFrom).toBeUndefined()
  })
}

test('changing the Aye service closes the active summary thread and discards its late reply', async ({ page }) => {
  let finish!: (text: string) => void
  const { chat, input, site, dialog, requests, closed } = await openTransfer(page, () =>
    new Promise<string>(resolve => { finish = resolve }))
  await input.fill('原站私有草稿')
  await site.selectOption('b')
  await dialog.getByLabel('本地填写摘要').fill('确认摘要')
  await dialog.getByRole('button', { name: '仅带已确认摘要' }).click()
  await input.press('Enter')
  await expect.poll(() => requests.length).toBe(1)
  await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', {
    key: 'aye.account.service-origin', newValue: 'https://new.example',
  })))
  await expect.poll(() => closed).toContain(requests[0].chatId)
  finish('原账号迟到的回答')
  await expect(chat).not.toContainText('原账号迟到的回答')
  await expect(chat).not.toContainText('确认摘要')
  await expect(input).toHaveValue('')
})

async function openLibrary(page: Page, secondTitle = 'beta') {
  await page.setViewportSize({ width: 700, height: 600 })
  const entries = ['alpha', 'beta'].map(id => ({ id, group: '', archived: false, version: 0, head: id, pinned: false, title: id === 'beta' ? secondTitle : id,
    providerId: current.id, revision: 1, updated: Date.now(), profile: { baseUrl: current.baseUrl, credentialId: current.credentialId, model: current.model } }))
  let finish!: () => void
  let delivered = false
  const changes: ChatChange[] = []
  await page.exposeFunction('providerRequest', (command: string, args: { chatId: string; version: number; change: ChatChange }) => {
    if (command === 'open_agent_provider') return catalog('editor', current)
    if (command === 'list_agent_chats') return entries
    if (command === 'read_agent_chat') {
      const answer = args.chatId === 'alpha' ? '段落\n\n'.repeat(80) : '其他会话'
      const turns = [{ id: 'first', question: args.chatId, answer }]
      if (args.chatId === 'alpha' && delivered) turns.push({ id: 'second', question: '追问', answer: '后台完成' })
      return turns
    }
    if (command === 'manage_agent_chat') {
      const item = entries.find(item => item.id === args.chatId)!
      expect(args.version).toBe(item.version)
      item.version++
      const change = args.change
      changes.push(change)
      if (change.action === 'delete') entries.splice(entries.indexOf(item), 1)
      else if (change.action === 'edit') Object.assign(item, { title: change.title, group: change.group })
      else if (change.action === 'pin' || change.action === 'unpin') item.pinned = change.action === 'pin'
      else item.archived = change.action === 'archive'
    }
    if (command === 'send_agent_message') return new Promise<string>(resolve => {
      finish = () => { delivered = true; resolve('后台完成') }
    })
  })
  await openAgent(page, async () => installed)
  const chat = page.locator('.agent-chat')
  const input = chat.getByLabel('消息', { exact: true })
  const library = sectionMenu(page, '对话')
  await expect(chat.locator('.question')).toHaveText('alpha')
  return { chat, input, library, changes, finish: () => finish() }
}

test('sidebar chat menus use the clicked session, preserve keyboard focus and confirm deletion', async ({ page }) => {
  const title = '一段很长的对话名称'.repeat(12)
  const { changes } = await openLibrary(page, title)
  const list = agentSidebar(page).getByRole('list', { name: '历史对话' })
  const alpha = list.getByRole('button', { name: 'alpha', exact: true })
  const beta = list.getByRole('button', { name: title, exact: true })
  await expect(beta).toHaveAttribute('title', title)
  const text = beta.locator('.session-title')
  expect(await text.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true)
  await beta.press('Shift+F10')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: '置顶', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(beta).toBeFocused()
  const more = list.getByRole('button', { name: title + '的更多操作', exact: true })
  await more.press('Enter')
  await menu.getByRole('menuitem', { name: '置顶', exact: true }).click()
  await expect(list.locator('.session-link').first()).toHaveAttribute('data-session-id', 'beta')
  await more.press('Enter')
  await menu.getByRole('menuitem', { name: '取消置顶' }).click()
  await expect(list.locator('.session-link').first()).toHaveAttribute('data-session-id', 'alpha')
  await beta.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '归档', exact: true }).click()
  await expect(beta).toHaveCount(0)
  await expect(alpha).toHaveAttribute('aria-current', 'true')
  await alpha.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '删除对话' }).click()
  const dialog = page.getByRole('dialog', { name: '删除对话' })
  await expect(dialog).toContainText('alpha')
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await expect(alpha).toHaveCount(0)
  expect(changes.map(item => item.action)).toEqual(['pin', 'unpin', 'archive', 'delete'])
})

test('the transcript is the only page scroll area and uses a narrow scrollbar without arrows', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { chat, input } = await openLibrary(page)
  const pageRegion = page.getByRole('main').getByRole('region', { name: '对话', exact: true }).first()
  const log = chat.getByRole('log')
  const composer = chat.locator('.chat-composer')
  const heading = chat.getByRole('heading', { name: 'alpha', exact: true })
  const documentOverflow = () => page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)

  for (const [width, height] of [[700, 600], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => log.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)
    await expect.poll(() => pageRegion.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
    await expect.poll(documentOverflow).toBe(0)
    expect(await log.evaluate(el => ({
      width: getComputedStyle(el, '::-webkit-scrollbar').width,
      buttons: getComputedStyle(el, '::-webkit-scrollbar-button').display,
      style: getComputedStyle(el).scrollbarWidth,
    }))).toEqual({ width: '6px', buttons: 'none', style: 'auto' })

    const headerBox = await heading.boundingBox()
    const composerBox = await composer.boundingBox()
    await log.press('Home')
    await expect.poll(() => log.evaluate(el => el.scrollTop)).toBe(0)
    // The return-to-latest control occupies space above the composer at the same bottom edge.
    expect(await heading.boundingBox()).toEqual(headerBox)
    expect(await composer.boundingBox()).toEqual(composerBox)
    await log.hover()
    await page.mouse.wheel(0, 300)
    await expect.poll(() => log.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await expect(log).toBeFocused()
    expect(await pageRegion.evaluate(el => el.scrollTop)).toBe(0)
  }

  await page.setViewportSize({ width: 700, height: 600 })
  await input.fill('较长的草稿\n'.repeat(30))
  const options = chat.getByRole('button', { name: '模型与服务选项' })
  await options.click()
  await expect(chat.getByLabel('模型 ID')).toBeInViewport()
  await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeInViewport()
  await expect.poll(() => pageRegion.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
  expect(await log.evaluate(el => el.clientHeight)).toBeGreaterThan(0)
  await expect.poll(documentOverflow).toBe(0)
  await chat.getByLabel('模型 ID').press('Escape')
  await expect(options).toBeFocused()

  const files = Array.from({ length: 4 }, (_, index) => ({
    name: `${index}-${'long-filename-'.repeat(10)}.txt`,
    mimeType: 'text/plain',
    buffer: Buffer.from('attachment'),
  }))
  await chat.locator('input[type="file"]').setInputFiles(files)
  await expect(chat.locator('.file')).toHaveCount(4)
  await options.click()
  const removeButtons = chat.locator('.file').getByRole('button')
  await removeButtons.nth(2).press('Tab')
  await expect(removeButtons.last()).toBeFocused()
  await expect(removeButtons.last()).toBeInViewport()
  await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeInViewport()
  await expect.poll(() => pageRegion.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
  await expect.poll(documentOverflow).toBe(0)
})

test('chat library searches, groups, archives and confirms deletion in the narrow drawer', async ({ page }) => {
  const { chat, library, input, changes } = await openLibrary(page)
  await input.fill('草稿正文')
  await chooseSectionAction(page, '对话', '会话管理')
  const drawer = page.getByRole('dialog', { name: '会话管理' })
  await expect(drawer).toBeInViewport()
  await drawer.getByRole('searchbox').fill('ALPHA')
  await expect(drawer.locator('.entry')).toHaveCount(1)
  await expect(drawer).toContainText('草稿')
  await drawer.getByRole('button', { name: '编辑' }).click()
  await drawer.getByLabel('会话标题').fill('方案整理')
  await drawer.locator('form').getByLabel('分组').fill('收件箱')
  await drawer.getByRole('button', { name: '保存' }).click()
  await drawer.getByRole('searchbox').fill('')
  await drawer.getByLabel('分组').selectOption('收件箱')
  await expect(drawer.locator('.entry')).toHaveCount(1)
  await drawer.getByRole('button', { name: '归档', exact: true }).click()
  await expect(drawer).toContainText('没有匹配的会话')
  await drawer.getByRole('button', { name: '已归档' }).click()
  await drawer.getByRole('button', { name: '恢复' }).click()
  await drawer.getByRole('button', { name: '最近对话' }).click()
  await drawer.getByRole('button', { name: '删除对话' }).click()
  const confirm = page.getByRole('dialog', { name: '删除对话' })
  await expect(confirm).toContainText('全部历史分支')
  await confirm.getByRole('button', { name: '取消' }).click()
  await expect(drawer).toContainText('方案整理')
  await drawer.getByRole('button', { name: '删除对话' }).click()
  await confirm.getByRole('button', { name: '确认删除' }).click()
  await expect(drawer).not.toContainText('方案整理')
  await page.keyboard.press('Escape')
  await expect(library).toBeFocused()
  expect(changes.map(c => c.action)).toEqual(['edit', 'archive', 'restore', 'delete'])
  await expect(input).toHaveValue('')
  await expect(chat.getByRole('log')).toBeHidden()
})

test('sidebar chat sessions restore scroll, drafts and unread state without losing focus', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { chat, input, library, finish } = await openLibrary(page)
  const sessions = page.getByRole('navigation', { name: 'Agent 二级导航' }).getByRole('list', { name: '历史对话' })
  const alpha = sessions.locator('[data-session-id=alpha]')
  const beta = sessions.locator('[data-session-id=beta]')
  const log = chat.getByRole('log')
  await log.evaluate(el => { el.scrollTop = 126; el.dispatchEvent(new Event('scroll')) })
  await expect(chat.getByRole('button', { name: '回到最新消息' })).toBeVisible()
  await input.fill('已存草稿')
  await beta.press('Enter')
  await expect(beta).toHaveAttribute('aria-current', 'true')
  await expect(beta).toBeFocused()
  await expect(chat.locator('.answer')).toHaveText('其他会话')
  await alpha.press('Enter')
  await expect(input).toHaveValue('已存草稿')
  await expect.poll(() => log.evaluate(el => el.scrollTop)).toBe(126)
  await input.fill('追问')
  await input.press('Enter')
  await expect(chat).toContainText('正在回复')
  await expect(alpha).toContainText('正在回复')
  await beta.press('Enter')
  await expect(chat.locator('.answer')).toHaveText('其他会话')
  await input.fill('其他会话草稿')
  finish()
  await expect(library).toHaveAccessibleName(/1 条未读/)
  await expect(alpha).toContainText('未读')
  await expect(beta).not.toContainText('未读')
  await expect(input).toHaveValue('其他会话草稿')
  await expect(chat.locator('.answer')).toHaveText('其他会话')
  await alpha.press('Enter')
  await expect(chat.locator('.answer').last()).toHaveText('后台完成')
  await expect(chat.getByRole('heading', { name: 'alpha', exact: true })).toBeVisible()
  await expect(chat.getByRole('combobox', { name: '历史对话' })).toHaveCount(0)
  await expect(chat.getByRole('button', { name: '引擎与服务' })).toHaveCount(0)
  await expect(library).toHaveAccessibleName('对话的更多操作')
  await expect(alpha).not.toContainText('未读')
  await expect(alpha).toBeFocused()
  await newChat(page).press('Enter')
  await expect(input).toBeFocused()
  await expect(chat.locator('.answer')).toHaveCount(0)
  await expect(input).toBeEmpty()
  await beta.press('Enter')
  await expect(input).toHaveValue('其他会话草稿')
})

test('chat Markdown keeps remote images inert and copies code and the complete answer', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('aye.settings.appearance', JSON.stringify({
    version: 1, options: { size: 18, font: 'serif', leading: 2 },
  })))
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (text: string) => Reflect.set(window, 'copied', text) },
  }))
  const { panel, input } = await openChat(page)
  await input.fill('例子')
  await input.press('Enter')
  await expect(panel).toContainText('正在回复')
  const reply = '## 示例\n\n~~~js\nconst value = 1\n~~~\n\n![示意图](https://invalid.example/a.png)\n\n<b>文字</b> [文档](https://docs.example/)'
  await page.evaluate(text => Reflect.get(window, 'chat').resolve(text), reply)
  await expect(panel.locator('.answer h2')).toHaveText('示例')
  await expect(panel.locator('.answer h2')).toHaveCSS('font-size', '25px')
  await expect(panel.locator('.answer p').first()).toHaveCSS('font-size', '18px')
  await expect(panel.locator('.answer p').first()).toHaveCSS('line-height', '36px')
  await expect(panel.locator('.answer p').first()).toHaveCSS('font-family', /SimSun/)
  await expect(panel.locator('.answer pre')).toHaveCSS('font-family', /monospace/)
  await expect(panel.locator('.answer img,.answer b')).toHaveCount(0)
  await panel.getByRole('link', { name: '文档' }).click()
  expect(await page.evaluate(() => Reflect.get(window, 'openedLink'))).toBe('https://docs.example/')
  await panel.getByRole('button', { name: '复制代码' }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'copied'))).toContain('const value = 1')
  await panel.getByRole('button', { name: '复制回复' }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'copied'))).toBe(reply)
})

test('chat attachments bind the image probe to the destination and never enter a history fork', async ({ page }) => {
  const requests: AgentMessage[] = []
  const checks: object[] = []
  const b = service({ ...current, id: 'b', name: '第二站', baseUrl: 'https://b.example/v1' })
  await page.exposeFunction('providerRequest', (command: string, args: { request: AgentMessage; image: boolean }) => {
    if (command === 'open_agent_provider') return { editId: 'editor', provider: current, services: [service(current), b] }
    if (command === 'test_agent_provider') { checks.push(args); return 12 }
    if (command === 'send_agent_message') { requests.push(args.request); return '回答' }
  })
  await openAgent(page, async () => installed)
  const chat = page.locator('.agent-chat')
  const upload = chat.locator('input[type=file]')
  const input = chat.getByLabel('消息', { exact: true })
  const send = chat.getByRole('button', { name: '发送', exact: true })
  const testImage = chat.getByRole('button', { name: '检测图片能力' })
  await input.fill('查看附件')
  await upload.setInputFiles({ name: 'large.txt', mimeType: 'text/plain', buffer: Buffer.alloc(65537) })
  await expect(chat.getByRole('alert')).toContainText('64 KiB')
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1])
  await upload.setInputFiles([{ name: 'sample.md', mimeType: 'text/plain', buffer: Buffer.from('只给当前站') },
    { name: 'swatch.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }])
  await expect(chat.locator('.file')).toHaveCount(2)
  await expect(send).toBeDisabled()
  await testImage.click()
  await expect(send).toBeEnabled()
  expect(checks[0]).toMatchObject({ image: true, credentialId: current.credentialId })
  expect(JSON.stringify(checks)).not.toMatch(/swatch|只给当前站/)
  await chat.getByRole('button', { name: '模型与服务选项' }).click()
  await chat.getByLabel('模型 ID').fill('another-model')
  await expect(send).toBeDisabled()
  await testImage.click()
  await send.click()
  await expect(chat.locator('.answer')).toHaveText('回答')
  expect(requests[0].attachments?.map(item => item.name)).toEqual(['sample.md', 'swatch.png'])
  await chat.getByLabel('供应商', { exact: true }).selectOption('b')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: '携带历史继续' })).toBeDisabled()
  await expect(dialog).toContainText('历史中含附件')
  await dialog.getByRole('button', { name: '新对话' }).click()
  await expect(chat.locator('.file')).toHaveCount(0)
  expect(requests).toHaveLength(1)
})
