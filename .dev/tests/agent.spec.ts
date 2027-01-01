import { mkdir, writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { compactViewport, minimumViewport } from './fixtures/desktop-viewport'
import { installNoteReads } from './fixtures/desktop-notes'
import { installHabitEdits } from './fixtures/desktop-habits'
import { openRailFlyout } from './fixtures/workbench'
import type { Locator, Page } from '@playwright/test'

import type { ExtensionAction, ExtensionEntry } from '../../app/src/contracts/agent-extensions'
import type { MemoryAction, MemoryEntry } from '../../app/src/contracts/agent-memory'
import type { AgentEngineInfo } from '../../app/src/contracts/agent-engine'
import type { AgentMessage, ChatChange } from '../../app/src/contracts/agent-chat'
import type {
    AgentAccount,
    ProviderDraft,
    SavedProvider,
    Service,
    ProviderSelection,
} from '../../app/src/contracts/agent-provider'
import type { ProjectWork, TeamActivity, WorkDecision, WorkInput } from '../../app/src/contracts/agent-projects'
import type { AgentTeamLibrary } from '../../app/src/contracts/agent-teams'
import type { ProjectBoard, ProjectTodoCommand } from '../../app/src/contracts/project-todos'

type SoloWorkInput = Omit<WorkInput, 'team'>

const installed: AgentEngineInfo = { version: '2.6.7', path: 'C:/tools/opencode.exe' }

const agentSidebar = (page: Page) => page.getByRole('navigation', { name: /^(Agent 二级导航|Agent navigation)$/ })
const chatHistory = (page: Page) => agentSidebar(page).getByRole('list', { name: '历史对话' })
const newChat = (page: Page) => agentSidebar(page).getByRole('button', { name: '新对话', exact: true })
async function switchMode(page: Page, mode: '对话' | '工作台' | '开发') {
    const modes = page.getByRole('radiogroup', { name: '工作模式' })
    const name = mode === '对话' ? mode : 'Agent'
    if (!(await modes.getByRole('radio', { name, exact: true }).isChecked()))
        await modes.getByText(name, { exact: true }).click()
    if (mode === '对话') return
    const section = agentSidebar(page).getByRole('button', {
        name: mode === '开发' ? '工程开发' : '工作台',
        exact: true,
    })
    if (!(await section.locator('..').locator('[data-current]').count())) await section.click()
}
const sectionMenu = (page: Page, section: string) =>
    agentSidebar(page).getByRole('button', { name: new RegExp('^' + section + '的更多操作') })
async function chooseSectionAction(page: Page, section: string, action: string) {
    await sectionMenu(page, section).press('Enter')
    await page.getByRole('menuitem', { name: action, exact: true }).press('Enter')
}
const selectChat = (page: Page, id: string) => chatHistory(page).locator(`[data-session-id="${id}"]`).click()

async function startDesktop(page: Page, check: () => Promise<AgentEngineInfo>) {
    await page.exposeFunction('checkEngine', check)

    await page.addInitScript(() => {
        Object.assign(window, {
            isTauri: true,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: async (command: string, params: { reset: boolean; query?: unknown }) => {
                    if (command === 'workspace_data' && Reflect.has(window, 'testWorkspace'))
                        return Reflect.get(window, 'testWorkspace')(Reflect.get(params, 'request'))

                    if (command === 'open_project_task_link')
                        return Reflect.set(window, 'openedLink', Reflect.get(params, 'url'))
                    if (command === 'check_opencode' || command === 'install_opencode') {
                        const check = Reflect.get(window, 'openCodeEngine')
                        return check ? check(command) : Reflect.get(window, 'checkEngine')()
                    }

                    const bridge = Reflect.get(window, 'providerRequest')
                    if (command === 'list_agent_chats' || command === 'preview_agent_chats')
                        return (bridge && (await bridge(command, params))) ?? []
                    if (command === 'list_agent_project_files') return (bridge && (await bridge(command, params))) ?? []
                    if (command === 'list_agent_project_work') {
                        const items: ProjectWork[] = (bridge && (await bridge(command, params))) ?? []
                        if (!Array.isArray(items)) return items
                        const query = params.query as { selected?: string; search?: string; detail?: string }
                        function chain(id?: string) {
                            const result: ProjectWork[] = []
                            while (id) {
                                const item = items.find((item) => item.id === id)
                                if (!item || result.includes(item)) break
                                result.unshift(item)
                                id = item.parentId
                            }
                            return result
                        }
                        const sessions = items
                            .filter((item) => !items.some((child) => child.parentId === item.id))
                            .map((item) => {
                                const root = chain(item.id)[0]
                                return { ...item, rootId: root.id, objective: root.objective }
                            })
                            .filter((item) =>
                                [item.objective, item.directory].some((text) =>
                                    text.toLowerCase().includes(query.search?.toLowerCase() ?? ''),
                                ),
                            )
                        return { sessions, thread: chain(query.detail ?? query.selected), more: [] }
                    }
                    if (command === 'list_agent_projects')
                        return (bridge && (await bridge(command, params))) ?? { projects: [], services: [] }
                    if (command === 'manage_opencode')
                        return (
                            (bridge && (await bridge(command, params))) ?? {
                                version: '2.6.7',
                                received: 0,
                                total: 100,
                                busy: false,
                            }
                        )
                    if (
                        bridge &&
                        (command === 'agent_memory' ||
                            command === 'agent_extensions' ||
                            command === 'agent_client' ||
                            command.includes('_agent_') ||
                            command === 'request_aye_account')
                    )
                        return bridge(command, params)
                    if (command === 'open_agent_provider') return { editId: 'guest', provider: null, services: [] }
                    return command === 'plugin:event|listen' ? 1 : false
                },
            },
        })
    })
    await page.goto('/')
}

async function openAgent(page: Page, check: () => Promise<AgentEngineInfo>) {
    await startDesktop(page, check)
    await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
}

test(
    'local preferences are reviewed and attached once, settings handle their lifecycle',
    { tag: ['@agent.memory', '@agent.chat'] },
    async ({ page }, info) => {
        const sent: AgentMessage[] = []
        let entries: MemoryEntry[] = []
        let revision = 0
        await page.exposeFunction(
            'providerRequest',
            (cmd: string, args: { request: AgentMessage; action: MemoryAction }) => {
                if (cmd === 'open_agent_provider') return catalog('editor', current)
                if (cmd === 'send_agent_message') {
                    sent.push(args.request)
                    return '建议分步说明'
                }
                if (cmd !== 'agent_memory') return
                const a = args.action
                if (a.type === 'add')
                    entries.unshift({
                        revision: String(++revision),
                        text: a.text,
                        enabled: true,
                        projectId: a.projectId ?? null,
                        directory: null,
                        source: a.source ?? null,
                        sourceMissing: false,
                    })
                if (a.type === 'delete') entries = entries.filter((e) => e.revision !== a.revision)
                if (a.type === 'edit')
                    entries = entries.map((e) =>
                        e.revision === a.revision
                            ? { ...e, text: a.text, enabled: a.enabled, revision: String(++revision) }
                            : e,
                    )
                return entries
            },
        )
        await openAgent(page, async () => installed)
        const button = page.getByRole('button', { name: '本机记忆' })
        const dialog = page.getByRole('dialog', { name: '本机记忆' })
        const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
        const input = page.locator('.agent-chat textarea')
        await expect(input).toBeEditable()
        await button.press('Enter')
        await click('新增记忆')
        await dialog.locator('textarea').fill('先给结论，再给方案')
        await click('保存')
        await expect(dialog).toContainText(current.baseUrl)
        await expect(dialog.getByRole('checkbox')).not.toBeChecked()
        await dialog.getByText('本轮引用', { exact: true }).click()
        await page.setViewportSize(minimumViewport)
        await dialog.screenshot({ path: info.outputPath('memory.png') })
        await click('本轮引用 1 条')
        await expect(button).toBeFocused()
        await input.fill('测试')
        await input.press('Enter')
        await expect(page.locator('.answer')).toHaveText('建议分步说明')
        expect(sent[0].memory).toEqual({
            providerId: current.id,
            baseUrl: current.baseUrl,
            version: 1,
            revisions: ['1'],
        })
        expect(sent[0].text).toBe('测试')
        await page.locator('.reply').click({ button: 'right' })
        await page.getByRole('menuitem', { name: '记为偏好' }).click()
        await expect(dialog.locator('textarea')).toHaveValue('建议分步说明')
        expect(entries).toHaveLength(1)
        await click('取消')
        await page.keyboard.press('Escape')
        await input.fill('继续')
        await input.press('Enter')
        await expect.poll(() => sent.length).toBe(2)
        expect(sent[1].memory).toBeUndefined()
        await page.setViewportSize({ width: 1280, height: 900 })
        await openRuntime(page)
        await page.getByRole('button', { name: '管理记忆' }).click()
        await click('编辑')
        await dialog.locator('textarea').fill('修改后的偏好')
        await click('保存')
        await expect(dialog).toContainText('修改后的偏好')
        await dialog.getByText('启用', { exact: true }).click()
        await expect.poll(() => entries[0]?.enabled).toBe(false)
        await click('移除')
        await click('确认删除')
        await expect(dialog).toContainText('还没有保存偏好')
    },
)

const externalDemo = {
    kind: 'mcp',
    revision: 'tool',
    enabled: true,
    url: 'http://127.0.0.1:8080/mcp',
    tool: { name: 'demo', description: '查询本机测试数据', inputSchema: { type: 'object' } },
} satisfies ExtensionEntry

test(
    'skills import text, attach once and can be revoked, MCP requires discovery',
    { tag: ['@agent.extensions', '@agent.chat'] },
    async ({ page }, info) => {
        const sent: AgentMessage[] = []
        let revision = 0
        let entries: ExtensionEntry[] = [
            { kind: 'skill', revision: 'initial', enabled: true, name: '代码审查', instructions: '检查测试覆盖' },
            externalDemo,
        ]
        await page.exposeFunction(
            'providerRequest',
            (cmd: string, args: { request: AgentMessage; action: ExtensionAction }) => {
                if (cmd === 'open_agent_provider') return catalog('editor', current)
                if (cmd === 'send_agent_message') {
                    sent.push(args.request)
                    return '完成'
                }
                if (cmd !== 'agent_extensions') return
                const action = args.action
                if (action.type === 'discover') return action.url === externalDemo.url ? [externalDemo] : []
                if (action.type === 'save') {
                    entries = entries.filter((e) => e.revision !== action.revision)
                    entries.unshift({ ...action.item, enabled: true, revision: String(++revision) })
                }
                if (action.type === 'remove') entries = entries.filter((e) => e.revision !== action.revision)
                if (action.type === 'toggle')
                    entries = entries.map((e) =>
                        e.revision === action.revision
                            ? { ...e, enabled: action.enabled, revision: String(++revision) }
                            : e,
                    )
                return entries
            },
        )
        await openAgent(page, async () => installed)
        const button = page.getByRole('button', { name: '技能与工具' })
        const dialog = page.getByRole('dialog', { name: '技能与工具' })
        const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
        const input = page.locator('.agent-chat textarea')
        await expect(input).toBeEditable()
        await button.press('Enter')
        await expect(dialog).toContainText('代码审查')
        await expect(dialog).not.toContainText(/demo|MCP 工具/)
        await click('本轮使用')
        await expect(button).toBeFocused()
        await expect(button).toContainText('代码审查')
        await input.fill('测试')
        await input.press('Enter')
        await expect(page.locator('.answer')).toHaveText('完成')
        expect(sent[0].extension).toEqual({
            kind: 'skill',
            revision: 'initial',
            providerId: current.id,
            baseUrl: current.baseUrl,
            version: 1,
        })
        await input.fill('继续')
        await input.press('Enter')
        await expect.poll(() => sent.length).toBe(2)
        expect(sent[1].extension).toBeUndefined()
        await page.setViewportSize({ width: 1280, height: 900 })
        await openRuntime(page)
        await page.getByRole('button', { name: '管理扩展' }).click()
        await click('新建技能')
        const upload = dialog.locator('input[type=file]')
        const file = (source: string) =>
            upload.setInputFiles({ name: 'SKILL.md', mimeType: 'text/markdown', buffer: Buffer.from(source) })
        await file('---\nname: 空\n---\n')
        await expect(dialog.getByRole('alert')).toBeVisible()
        await file('---\r\nname: "日报"\r\ndescription: test\r\n---\r\n先概括，后列出明日安排。')
        await expect(dialog.locator('input[type=text]')).toHaveValue('日报')
        await expect(dialog.locator('textarea')).toHaveValue('先概括，后列出明日安排。')
        const folder = info.outputPath('my-skill')
        await mkdir(folder + '/references', { recursive: true })
        await writeFile(folder + '/SKILL.md', '---\nname: 日报\n---\n整理今天的工作。')
        await writeFile(folder + '/references/example.md', '仅手动加入')
        await writeFile(folder + '/secret.txt', '不可读取')
        await writeFile(folder + '/install.js', '不可执行')
        const chooser = page.waitForEvent('filechooser')
        await click('导入目录')
        await (await chooser).setFiles(folder)
        await expect(dialog.locator('textarea')).toHaveValue('整理今天的工作。')
        await dialog.getByText('+ example.md').click()
        await expect(dialog.locator('textarea')).toHaveValue('整理今天的工作。\n\n## references/example.md\n仅手动加入')
        await page.screenshot({ path: info.outputPath('ext-editor.png') })
        await click('保存')
        const item = dialog.locator('article').filter({ hasText: '日报' })
        await item.getByText('编辑').click()
        await dialog.locator('textarea').fill('按日期分组')
        await click('保存')
        await expect(item).toContainText('按日期分组')
        await item.getByRole('switch').press('Space')
        await expect.poll(() => entries[0].enabled).toBe(false)
        await item.getByText('移除').click()
        await click('确认删除')
        await expect(item).toHaveCount(0)
        await dialog.getByText('MCP 工具', { exact: true }).click()
        await click('编辑')
        await click('读取工具')
        await expect(dialog).toContainText(externalDemo.tool.description)
        await click('保存')
        await expect(dialog).toContainText(externalDemo.url)
        await page.setViewportSize(minimumViewport)
        await page.screenshot({ path: info.outputPath('ext-tool.png') })
    },
)

test(
    'Agent stays unavailable on an older engine and offers one installation flow',
    { tag: ['@agent.engine', '@agent.project', '@agent.assistant'] },
    async ({ page }, info) => {
        let finish: (value: string) => void = () => {}
        let attempts = 0
        let busy = false
        await page.exposeFunction('openCodeEngine', async (command: string) => {
            if (command === 'check_opencode') return { ...installed, version: '1.19.6' }
            if (++attempts === 1) throw 'releaseUnavailable'
            busy = true
            const reason = await new Promise<string>((resolve) => (finish = resolve))
            busy = false
            throw reason
        })
        await page.exposeFunction('providerRequest', (command: string, args: { action: { type: string } }) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command !== 'manage_opencode') return
            const type = args.action.type
            if (type === 'cancel') finish('cancelled')
            return {
                version: installed.version,
                received: busy ? 35 : 0,
                total: 100,
                busy,
                ready: type === 'import' ? installed : undefined,
            }
        })
        await openAgent(page, async () => installed)
        const setting = page.locator('.agent-toolbar').getByRole('button', { name: '运行环境', exact: true })
        const chat = page.locator('.agent-chat')
        await chat.locator('textarea').fill('保留输入')
        await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled()
        await setting.press('Enter')
        const panel = page.locator('.agent-engine')
        await expect(panel).toBeVisible()
        await expect(panel).toContainText('OpenCode 2.6.7')
        await expect(panel).not.toContainText('1.19.6')
        expect(attempts).toBe(0)
        for (const size of [minimumViewport, { width: 1200, height: 760 }, { width: 1280, height: 900 }]) {
            await page.setViewportSize(size)
            await expect.poll(() => panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
            await page.screenshot({ path: info.outputPath('engine-' + size.width + '.png') })
        }
        const download = panel.getByRole('button', { name: '下载安装', exact: true })
        await download.press('Enter')
        await expect(panel.getByRole('alert')).toContainText('在线下载已暂停')
        await panel.getByRole('button', { name: '重新检测', exact: true }).click()
        await download.click()
        await expect(panel.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '35')
        await panel.getByRole('button', { name: '取消', exact: true }).click()
        await expect(panel.getByRole('status')).toContainText('已取消安装')
        await panel.getByRole('button', { name: '导入离线包', exact: true }).click()
        await expect(panel).toContainText('引擎可用')
        await switchMode(page, '对话')
        await expect(chat.locator('textarea')).toHaveValue('保留输入')
        await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeEnabled()
    },
)

test(
    'select multiple skills for one turn without automatic authorization',
    { tag: ['@agent.extensions', '@agent.chat'] },
    async ({ page }) => {
        const sent: AgentMessage[] = []
        await page.exposeFunction('providerRequest', (cmd: string, args: { request: AgentMessage }) => {
            if (cmd === 'open_agent_provider') return catalog('editor', current)
            if (cmd === 'agent_extensions')
                return ['审查代码', '补充测试'].map((name, i) => ({
                    kind: 'skill',
                    revision: 's' + i,
                    enabled: true,
                    name,
                    instructions: name,
                }))
            if (cmd === 'send_agent_message') {
                sent.push(args.request)
                return { text: 'ok' }
            }
        })
        await openAgent(page, async () => installed)
        const input = page.locator('.agent-chat textarea')
        await input.fill('请审查代码')
        await page.getByRole('button', { name: '技能与工具' }).click()
        const dialog = page.getByRole('dialog', { name: '技能与工具' })
        await expect(dialog).toContainText('匹配本轮')
        await expect(dialog.getByText('本轮使用')).toHaveCount(2)
        await dialog.getByText('本轮使用').first().click()
        await dialog.getByRole('button', { name: '本轮使用', exact: true }).click()
        await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
        await input.press('Enter')
        await expect.poll(() => sent[0]?.extension?.additional).toEqual(['s1'])
    },
)

test(
    'pairing only shares approved task counts and revokes on exit',
    { tag: ['@agent.extensions', '@agent.assistant', '@todos'] },
    async ({ page }, info) => {
        await page.addInitScript(() => {
            Reflect.set(window, 'testWorkspace', (q: { op: string }) =>
                q.op === 'select'
                    ? { id: 'guest', lease: 'pair-test', owner: null, settings: {} }
                    : q.op === 'board'
                      ? { projects: [], revision: 0 }
                      : null,
            )
        })
        const calls: unknown[] = []
        await page.exposeFunction('providerRequest', (cmd: string, args: { action: { type: string } }) => {
            if (cmd === 'open_agent_provider') return catalog('editor', current)
            if (cmd !== 'agent_client') return
            calls.push(args.action)
            return {
                id: 'test',
                host: '127.0.0.1:12345',
                code: 'abcdef01',
                approved: args.action.type === 'approve',
                audit: [],
            }
        })
        await openAgent(page, async () => installed)
        await openRuntime(page)
        await page.setViewportSize(minimumViewport)
        await page.getByRole('button', { name: '临时配对' }).click()
        await expect(page.getByText('abcdef01')).toBeVisible()
        await page.getByRole('button', { name: '授权一次' }).scrollIntoViewIfNeeded()
        await page.screenshot({ path: info.outputPath('client-min.png') })
        await page.getByRole('button', { name: '授权一次' }).click()
        await expect
            .poll(() => calls)
            .toContainEqual({ type: 'approve', id: 'test', code: 'abcdef01', pending: 0, completed: 0 })
        await page.setViewportSize({ width: 1280, height: 900 })
        await agentSidebar(page).getByRole('button', { name: '供应商', exact: true }).click()
        await expect.poll(() => calls).toContainEqual({ type: 'stop', id: 'test' })
    },
)

async function openRuntime(page: Page) {
    await agentSidebar(page).getByRole('button', { name: 'Agent 设置', exact: true }).click()
    const panel = page.locator('.agent-engine')
    await expect(panel).toBeVisible()
    return panel
}

async function openEngine(page: Page, check: () => Promise<AgentEngineInfo>) {
    await openAgent(page, check)
    await agentSidebar(page)
        .getByRole('button', { name: /Agent 设置|Agent settings/ })
        .click()
    return page.locator('.agent-engine')
}

test(
    'chat is the desktop entry and setup stays in the sidebar',
    { tag: ['@agent.chat', '@agent.sidebar'] },
    async ({ page }) => {
        await openAgent(page, async () => installed)
        const panel = page.locator('.agent-chat')
        const heading = page.getByRole('heading', { name: '新对话' })
        await expect(heading).toBeInViewport()
        await expect(heading).toHaveCSS('font-size', '18px')
        await expect(page.locator('.agent-toolbar')).toHaveCSS('min-height', '34px')
        await expect(page.locator('.agent-toolbar')).toHaveCSS('margin-bottom', '12px')
        await expect(panel.getByRole('button', { name: '发送' })).toBeDisabled()
        await expect(panel).toContainText('请先在「供应商」中启用模型服务')
        await expect(panel.getByRole('button', { name: '配置模型服务' })).toHaveCount(0)
        await openServices(page)
        await expect(page.getByLabel('供应商名称')).toBeInViewport()
        await newChat(page).click()
        await expect(panel).toBeVisible()
    },
)

test(
    'Agent workspace and settings open from expanded and collapsed navigation',
    { tag: ['@agent.sidebar', '@agent.engine'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await openAgent(page, async () => installed)
        const sidebar = page.getByRole('navigation', { name: 'Agent 二级导航' })
        const modes = page.getByRole('radiogroup', { name: '工作模式' })
        await expect(modes.locator('.segment-face')).toHaveText(['对话', 'Agent'])
        await expect(modes.locator('.segment-face svg')).toHaveCount(2)
        await expect(page.locator('.agent-toolbar [role=radiogroup], .agent-toolbar [aria-haspopup=menu]')).toHaveCount(
            0,
        )
        await expect(modes.getByRole('radio', { name: '对话' })).toBeChecked()
        await expect(sidebar.getByRole('list', { name: '工程会话' })).toHaveCount(0)
        await expect(sidebar.getByRole('list', { name: '设置' }).getByRole('button')).toHaveText([
            '供应商',
            'Agent 设置',
        ])
        await modes.getByRole('radio', { name: '对话' }).press('ArrowRight')
        await expect(modes.getByRole('radio', { name: 'Agent' })).toBeChecked()
        await expect(sidebar.getByRole('list', { name: '工作台会话' })).toHaveText('暂无工作台会话')
        await expect(chatHistory(page)).toHaveCount(0)
        await expect(page.getByRole('heading', { name: '新工作台会话' })).toBeVisible()
        expect(await modes.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await expect(sidebar.getByText(/记忆与扩展|用量与诊断/)).toHaveCount(0)
        for (const [section, children] of [
            ['对话', '历史对话'],
            ['工程开发', '工程会话'],
            ['工作台', '工作台会话'],
        ]) {
            await switchMode(page, section === '对话' ? '对话' : section === '工程开发' ? '开发' : '工作台')
            await expect(sectionMenu(page, section)).toHaveAttribute('aria-haspopup', 'menu')
            const title = sidebar.getByRole('button', { name: section, exact: true })
            const list = sidebar.getByRole('list', { name: children, exact: true })
            await expect(title).toHaveAttribute('aria-expanded', 'true')
            await expect(list).toBeVisible()
            await title.press('Space')
            await expect(title).toHaveAttribute('aria-expanded', 'false')
            await expect(list).toHaveCount(0)
            await expect(title).toBeFocused()
            await title.press('Enter')
            await expect(list).toBeVisible()
            await expect(title).not.toHaveAttribute('aria-current')
        }
        const assistantToggle = sectionMenu(page, '工作台')
        await chooseSectionAction(page, '工作台', '折叠工作台')
        await expect(sidebar.getByRole('list', { name: '工作台会话' })).toHaveCount(0)
        await expect(sidebar.getByRole('list', { name: '工程会话' })).toBeVisible()
        await expect(assistantToggle).toBeFocused()
        await page.getByRole('button', { name: '收起侧栏' }).click()
        await page.getByRole('button', { name: 'Agent', exact: true }).hover()
        const flyout = page.locator('.rail-flyout:popover-open')
        await flyout.getByRole('button', { name: '工程开发', exact: true }).click()
        await expect(page.getByRole('region', { name: '工程开发', exact: true })).toBeVisible()
        await expect(flyout.getByRole('list', { name: '工程会话' })).toBeVisible()
        await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
        await expect(flyout.getByText(/记忆与扩展|用量与诊断/)).toHaveCount(0)
        const settings = flyout.getByRole('button', { name: 'Agent 设置' })
        await settings.click()
        await expect(flyout).toHaveCount(0)
        await page.getByRole('button', { name: 'Agent', exact: true }).press('ArrowRight')
        await expect(settings).toBeFocused()
        await settings.press('Enter')
        await expect(flyout).toHaveCount(0)
        await expect(page.getByRole('region', { name: 'Agent 设置', exact: true })).toBeFocused()
    },
)

test(
    'open a directory and show Git summary without local project cards or service overrides',
    { tag: ['@agent.sidebar', '@agent.composer', '@agent.project'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const displayPath = 'D:\\本机工程\\示例'
        const project = { id: 'project', path: '\\\\?\\' + displayPath, serviceId: null as string | null }
        const services = [
            { id: 'service', name: '测试服务', enabled: true },
            { id: 'disabled', name: '停用服务', enabled: false },
        ]
        let selected = false
        let picks = 0
        let cancelPicker!: () => void
        const pickerClosed = new Promise<void>((resolve) => {
            cancelPicker = resolve
        })
        const calls: string[] = []
        await page.exposeFunction(
            'providerRequest',
            (command: string, params: { projectId?: string; action?: { type: string; serviceId: string } }) => {
                if (command === 'open_agent_provider') return { editId: 'guest', provider: null, services: [] }
                calls.push(command)
                if (command === 'list_agent_projects') return { projects: selected ? [project] : [], services }
                if (command === 'choose_agent_project') {
                    if (++picks === 1) return pickerClosed.then(() => null)
                    selected = true
                    return project
                }
                if (command === 'read_agent_project') {
                    expect(params.projectId).toBe(project.id)
                    return {
                        state: 'changes',
                        changes: [{ path: 'src/main.ts', staged: true, working: true, untracked: false }],
                        truncated: false,
                    }
                }
                if (command === 'manage_agent_project') {
                    expect(params.projectId).toBe(project.id)
                    if (params.action?.type === 'forget') selected = false
                    if (params.action?.type === 'setService') project.serviceId = params.action.serviceId
                    return { projects: selected ? [project] : [], services }
                }
            },
        )
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        await expect(page.getByRole('region', { name: '本机项目' })).toHaveCount(0)
        const choose = agentSidebar(page).getByRole('button', { name: '添加工程目录' })
        await expect(panel.getByRole('button', { name: '选择目录' })).toBeVisible()
        await choose.press('Enter')
        await expect.poll(() => picks).toBe(1)
        await expect(choose).toBeDisabled()
        cancelPicker()
        await expect(choose).toBeFocused()
        await expect(panel.getByRole('button', { name: '选择目录' })).toBeVisible()
        await choose.press('Enter')
        await expect(agentSidebar(page).getByRole('button', { name: '示例', exact: true })).toBeVisible()
        await expect(page.getByRole('textbox', { name: '任务说明' })).toBeFocused()
        await expect(panel.locator('.work-directory')).toContainText(displayPath)
        await expect(panel.locator('.project-intro')).toContainText('1 项改动')
        await expect(panel.locator('.project-details')).toHaveCount(0)
        await expect(page.locator('.agent-toolbar h1')).toHaveText('工程开发')
        await expect(panel.getByRole('heading', { name: '示例', exact: true })).toBeVisible()
        const routes = await openRuntime(page)
        await expect(routes.getByLabel('项目默认服务')).toHaveCount(0)
        await expect(routes.locator('.chat-settings')).toHaveCount(0)
        expect(calls).not.toContain('manage_agent_project')
        expect(calls).not.toContain('send_agent_message')
    },
)

test(
    'project scans discard a previous account result after switching to the guest workspace',
    { tag: '@agent.project' },
    async ({ page }) => {
        const origin = 'https://aye.example'
        const user = { id: 'one', username: 'reader', nickname: '读者', role: 'member' }
        await page.addInitScript((origin) => {
            localStorage.setItem('aye.account.service-origin', origin)
            localStorage.setItem('aye.account.session', JSON.stringify({ origin, protectedToken: [1, 2] }))
        }, origin)
        let finishScan!: (result: unknown) => void
        const oldScan = new Promise((resolve) => {
            finishScan = resolve
        })
        const project = { id: 'account-project', path: 'D:/账号工程', serviceId: null }
        const guest = { id: 'guest-project', path: 'D:/访客工程', serviceId: null }
        await page.exposeFunction(
            'providerRequest',
            (command: string, args: ProviderRequest & { projectId?: string }) => {
                if (command === 'request_aye_account') {
                    return args.request.operation === 'me' ? { status: 200, data: { user } } : { status: 503, data: {} }
                }
                if (command === 'open_agent_provider') return catalog('editor', null)
                if (command === 'list_agent_projects')
                    return { projects: [args.account ? project : guest], services: [] }
                if (command === 'read_agent_project') {
                    return args.projectId === project.id ? oldScan : { state: 'unavailable', reason: 'notGit' }
                }
            },
        )
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        await expect(panel.locator('.work-directory')).toContainText(project.path)
        await page.evaluate(() =>
            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'aye.account.service-origin',
                    newValue: 'https://new.example',
                }),
            ),
        )
        await expect(panel.getByText(guest.path)).toBeVisible()
        finishScan({ state: 'changes', changes: [{ path: 'old-account.txt', working: true }], truncated: false })
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await expect(panel).not.toContainText('old-account.txt')
        await expect(panel).not.toContainText(project.path)
        await expect(panel).not.toContainText('1 项改动')
    },
)

test(
    'project tasks return to their own approvals and show the applied edit and actual test receipt',
    { tag: ['@agent.project', '@agent.sidebar', '@agent.composer', '@agent.tools', '@agent.permission'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const projects = [
            { id: 'one', path: 'D:/工程 A', serviceId: null },
            { id: 'two', path: 'D:/工程 B', serviceId: null },
        ]
        const work: ProjectWork[] = []
        const decisions: string[] = []
        let deferDetail = false
        let releaseDetail: (() => void) | undefined
        await page.exposeFunction(
            'providerRequest',
            (
                command: string,
                args: ProviderRequest & {
                    input: SoloWorkInput
                    workId: string
                    decision: WorkDecision
                    approval: string | null
                    query?: { detail?: string }
                },
            ) => {
                if (command === 'open_agent_provider') return catalog('editor', { ...current, model: 'fixture' })
                if (command === 'list_agent_project_files') return [{ path: 'number.txt', size: 12 }]
                if (command === 'list_agent_projects') return { projects, services: [] }
                if (command === 'list_agent_project_work') {
                    if (args.query?.detail && deferDetail) {
                        const snapshot = structuredClone(work)
                        return new Promise<ProjectWork[]>((resolve) => {
                            releaseDetail = () => resolve(snapshot)
                        })
                    }
                    return work
                }
                if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
                if (command === 'start_agent_project_work') {
                    const id = 'work-' + args.input.projectId
                    const result: ProjectWork = {
                        ...args.input,
                        id,
                        directory: projects.find((item) => item.id === args.input.projectId)?.path ?? '',
                        service: '测试站',
                        model: 'fixture',
                        status: 'awaitingEdit',
                        approval: id + '-edit',
                        expires: 9999999999,
                        edits: [{ path: 'number.txt', before: '0', after: '1', state: 'pending' }],
                        steps: ['修复预期数值，再运行验证。'],
                        failure: null,
                        checkResult: null,
                    }
                    work.push(result)
                    return result
                }
                if (command === 'decide_agent_project_work') {
                    const selected = work.find((item) => item.id === args.workId)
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
            },
        )
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        const sidebar = page.getByRole('navigation', { name: 'Agent 二级导航' })
        const sessions = sidebar.getByRole('list', { name: '工程会话' })
        const first = sessions.getByRole('button', { name: /^工程 A 的任务/ })
        const second = sessions.getByRole('button', { name: /^工程 B 的任务/ })
        async function launch(objective: string) {
            const input = panel.getByLabel('任务说明')
            await expect(input).toBeInViewport()
            await input.fill(objective)
            await expect(panel.getByText('文件与验证')).toHaveCount(0)
            await panel.getByRole('button', { name: '添加项目文件' }).click()
            await page.getByRole('button', { name: 'number.txt' }).click()
            await page.getByRole('button', { name: '完成选择 · 1' }).click()
            await panel.getByRole('button', { name: '完全访问' }).click()
            await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
            await expect(panel.getByRole('button', { name: '请求批准' })).toBeVisible()
            await expect(panel.getByRole('button', { name: '生成修改计划' })).toBeInViewport()
            await panel.getByRole('button', { name: '生成修改计划' }).press('Enter')
            await expect(panel.getByRole('heading', { name: objective })).toBeVisible()
        }
        await launch('工程 A 的任务')
        await expect(first).toHaveAttribute('aria-current', 'true')
        await expect(panel.getByRole('button', { name: '允许写入一次' })).toBeInViewport()
        await expect(panel.getByText('修复预期数值，再运行验证。')).toBeVisible()
        const diff = panel.getByRole('button', { name: '查看差异' })
        const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await diff.click()
        await expect(page.locator('.review .added')).toHaveText('1')
        work[0].approval = 'second-edit'
        work[0].edits[0].after = '2'
        await refresh()
        await expect(page.locator('.review')).toHaveCount(0)
        await expect(diff).toBeFocused()
        deferDetail = true
        await diff.click()
        await expect.poll(() => !!releaseDetail).toBe(true)
        work[0].approval = 'third-edit'
        work[0].edits[0].after = '3'
        work[0].steps = ['新提案已到达']
        await refresh()
        await expect(panel.getByText('新提案已到达')).toBeVisible()
        releaseDetail!()
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await expect(page.locator('.review')).toHaveCount(0)
        deferDetail = false
        await diff.click()
        await expect(page.locator('.review .added')).toHaveText('3')
        await sessions.getByRole('button', { name: '新增工程任务 · 工程 B' }).press('Enter')
        await expect(page.locator('.review')).toHaveCount(0)
        await expect(panel.getByLabel('任务说明')).toBeFocused()
        await launch('工程 B 的任务')
        await expect(second).toHaveAttribute('aria-current', 'true')
        await switchMode(page, '对话')
        await expect(sidebar.locator('[aria-current]')).toHaveCount(0)
        await expect(sessions).toHaveCount(0)
        await switchMode(page, '开发')
        await first.press('Enter')
        await expect(first).toBeFocused()
        await expect(first).toHaveAttribute('aria-current', 'true')
        await expect(panel.getByRole('heading', { name: '工程 A 的任务' })).toBeInViewport()
        await expect(panel.getByText('D:/工程 A', { exact: true }).last()).toBeVisible()
        await panel.getByRole('button', { name: '运行记录' }).click()
        await expect(page.locator('.review-content')).toContainText('测试站 · fixture')
        await page.keyboard.press('Escape')
        await panel.getByRole('button', { name: '拒绝', exact: true }).press('Enter')
        await expect(panel.getByText('已拒绝', { exact: true })).toBeVisible()
        await expect(panel.locator('.work-title')).toBeFocused()
        const projectB = sessions.getByRole('button', { name: /^(折叠|展开)工程 B$/ })
        await projectB.press('Enter')
        await expect(second).toHaveCount(0)
        await projectB.press('Enter')
        await second.press('Enter')
        await expect(second).toHaveAttribute('aria-current', 'true')
        await panel.getByRole('button', { name: '允许写入一次', exact: true }).press('Enter')
        await expect(panel.getByText('待审批验证', { exact: true })).toBeVisible()
        await expect(panel.getByText('核对写入内容与 JSON 格式')).toBeVisible()
        expect(work[1]).toMatchObject({ paths: ['number.txt'], check: { type: 'written' }, permission: 'ask' })
        await panel.getByRole('button', { name: '允许运行一次验证', exact: true }).press('Enter')
        await expect(panel.getByText('写入核对通过')).toBeVisible()
        await expect(panel.getByText('项目测试未运行')).toBeVisible()
        await expect(panel.getByText(/退出码/)).toHaveCount(0)
        await expect(panel.getByText('sample-test-pass')).toBeVisible()
        expect(decisions).toEqual(['third-edit-deny', 'work-two-edit-allow', 'work-two-check-allow'])
        await panel.getByRole('button', { name: '重新核对文件' }).press('Enter')
        const inspect = panel.getByRole('button', { name: '查看差异' })
        await inspect.click()
        const review = page.locator('.review')
        await expect(review.locator('summary').filter({ hasText: '文件内容有变化' })).toBeVisible()
        await review.getByText('查看写入前的完整原文').click()
        await expect(review.locator('pre').filter({ hasText: 'user edit stays' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(inspect).toBeFocused()
    },
)

test(
    'project context actions target the clicked folder and confirm clearing only its history',
    { tag: ['@agent.sidebar', '@agent.history', '@agent.project'] },
    async ({ page }) => {
        const name = '一个很长的工程目录名称'.repeat(12)
        const a = { id: 'a', path: 'D:/工程甲', serviceId: null }
        const b = { id: 'b', path: 'D:/' + name, serviceId: null, pinned: false }
        let projects = [{ ...a, pinned: false }, b]
        let history: ProjectWork[] = projects.map((project) => ({
            id: 'work-' + project.id,
            projectId: project.id,
            directory: project.path,
            objective: '任务 ' + project.id,
            paths: ['number.txt'],
            check: { type: 'none' },
            service: '测试站',
            model: 'fixture',
            status: 'completed',
            approval: null,
            expires: 0,
            steps: [],
            edits: [],
            failure: null,
            checkResult: null,
        }))
        const actions: string[] = []
        await page.exposeFunction(
            'providerRequest',
            (command: string, args: { projectId: string; action?: { type: string } }) => {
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
                    history = history.filter((item) => item.projectId !== args.projectId)
                }
                if (command === 'manage_agent_project') {
                    actions.push(args.action?.type + ':' + args.projectId)
                    if (args.action?.type === 'forget')
                        projects = projects.filter((project) => project.id !== args.projectId)
                    else
                        projects = projects.map((project) =>
                            project.id === args.projectId
                                ? { ...project, pinned: args.action?.type === 'pin' }
                                : project,
                        )
                    return { projects, services: [] }
                }
            },
        )
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const sidebar = agentSidebar(page)
        const folder = sidebar.getByRole('button', { name, exact: true })
        await expect(folder).toHaveAttribute('title', b.path)
        expect(
            await folder
                .locator('span')
                .evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'),
        ).toBe(true)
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
    },
)

test(
    'starting a fresh task in the same project clears the draft and keeps a late receipt in the sidebar',
    { tag: ['@agent.sidebar', '@agent.composer', '@agent.project'] },
    async ({ page }) => {
        const project = { id: 'project', path: 'D:/工程', serviceId: null }
        const task: ProjectWork = {
            id: 'first-work',
            projectId: project.id,
            objective: '第一个任务',
            directory: project.path,
            paths: ['number.txt'],
            check: { type: 'none' },
            service: '测试站',
            model: 'fixture',
            status: 'denied',
            approval: null,
            expires: 0,
            steps: [],
            edits: [],
            failure: null,
            checkResult: null,
        }
        let finish: (() => void) | undefined
        let saved: ProjectWork[] = []
        await page.exposeFunction('providerRequest', (command: string) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_project_files') return [{ path: 'number.txt', size: 12 }]
            if (command === 'list_agent_projects') return { projects: [project], services: [] }
            if (command === 'list_agent_project_work') return saved
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (command === 'start_agent_project_work') {
                return new Promise<ProjectWork>((resolve) => {
                    finish = () => {
                        saved = [task]
                        resolve(task)
                    }
                })
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const addTask = agentSidebar(page).getByRole('button', { name: '新增工程任务 · 工程' })
        await addTask.press('Enter')
        const objective = page.getByRole('textbox', { name: '任务说明' })
        await objective.fill(task.objective + ' number.txt')
        const paths = page.locator('.file-tags button')
        await expect(paths).toHaveCount(0)
        await page.locator('.suggestions').getByText('number.txt').click()
        await expect(paths).toHaveText('number.txt')
        const send = page.getByRole('button', { name: '开始开发' })
        await send.press('Enter')
        await expect.poll(() => !!finish).toBe(true)
        await addTask.press('Enter')
        await expect(objective).toBeFocused()
        await expect(objective).toHaveValue('')
        await expect(paths).toHaveCount(0)
        await objective.fill('第二个任务')
        finish?.()
        await expect(agentSidebar(page).getByRole('button', { name: /^第一个任务/ })).toBeVisible()
        await expect(objective).toHaveValue('第二个任务')
    },
)

test(
    'reopening engineering discards the old list response and schedules a single refresh',
    { tag: ['@agent.sidebar', '@agent.project'] },
    async ({ page }) => {
        await page.clock.install()
        const task: ProjectWork = {
            id: 'current-work',
            projectId: 'project',
            objective: '当前任务',
            directory: 'D:/示例',
            paths: ['number.txt'],
            check: { type: 'none' },
            service: '测试站',
            model: 'fixture',
            status: 'denied',
            approval: null,
            expires: 0,
            steps: [],
            edits: [],
            failure: null,
            checkResult: null,
        }
        let requests = 0
        let finishFirst!: (result: ProjectWork[]) => void
        await page.exposeFunction('providerRequest', (command: string) => {
            if (command === 'open_agent_provider') return catalog('editor', null)
            if (command === 'list_agent_projects') return { projects: [], services: [] }
            if (command === 'list_agent_project_work') {
                if (++requests === 1)
                    return new Promise<ProjectWork[]>((resolve) => {
                        finishFirst = resolve
                    })
                return [task]
            }
        })
        await openAgent(page, async () => installed)
        const sidebar = page.getByRole('navigation', { name: 'Agent 二级导航' })
        await switchMode(page, '开发')
        await expect.poll(() => requests).toBe(1)
        await switchMode(page, '对话')
        await switchMode(page, '开发')
        await expect(sidebar.getByRole('button', { name: /^当前任务/ })).toBeVisible()
        finishFirst([{ ...task, id: 'old-work', objective: '旧任务' }])
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await expect(sidebar.getByRole('button', { name: /^旧任务/ })).toHaveCount(0)
        await page.clock.fastForward(3100)
        expect(requests).toBe(2)
        await page.clock.fastForward(30000)
        await expect.poll(() => requests).toBe(3)
        await switchMode(page, '对话')
        await page.clock.fastForward(3100)
        expect(requests).toBe(3)
    },
)

test(
    'Agent settings and providers use the same content width and general settings card style',
    { tag: ['@agent.provider', '@agent.engine'] },
    async ({ page }, info) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.exposeFunction('providerRequest', (command: string) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
        })
        const engine = await openEngine(page, async () => installed)
        await expect(page.locator('.agent-routing')).toHaveCount(0)
        await expect(engine.getByRole('heading')).toHaveText('运行环境')
        await expect(engine.getByRole('radio')).toHaveCount(0)

        await expect(engine.locator('.engine-path')).toContainText(installed.version)
        await expect(engine).not.toContainText(installed.path)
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
        for (const width of [1600, compactViewport.width]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await agentSidebar(page).getByRole('button', { name: 'Agent 设置', exact: true }).click()
            await expect(engine).toBeVisible()
            const engineBox = await engine.boundingBox()
            await page.screenshot({ path: info.outputPath('settings-' + width + '.png') })
            await openServices(page)
            await expect(activeCard).toBeVisible()
            const providerBox = await activeCard.boundingBox()
            await page.screenshot({ path: info.outputPath('providers-' + width + '.png') })
            if (!engineBox || !providerBox)
                throw new Error('Expected settings and provider cards to be visible on their pages')
            expect(providerBox.x).toBeCloseTo(engineBox.x)
            expect(providerBox.width).toBeCloseTo(engineBox.width)
        }
        await expect(activeCard.getByText('正在使用', { exact: true })).toBeVisible()
        const collapsedStyle = await activeCard.evaluate(cardStyle)
        await editProvider(providers)
        const expandedStyle = await activeCard.evaluate(cardStyle)
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '设置', exact: true })
            .click()
        const generalStyle = await page.getByRole('region', { name: '界面语言', exact: true }).evaluate(cardStyle)
        for (const style of [engineStyle, collapsedStyle, expandedStyle]) expect(style).toEqual(generalStyle)
    },
)

test('runtime failures are sanitized and retry keeps the current view', { tag: '@agent.engine' }, async ({ page }) => {
    let count = 0
    const panel = await openEngine(page, async () => {
        if (!count++) throw 'private details'
        return installed
    })
    await expect(panel).toContainText('通信失败')
    await expect(panel).not.toContainText('private details')
    await panel.getByRole('button', { name: '重新检测' }).press('Enter')
    await expect(panel).toContainText(installed.version)
})

for (const locale of ['zh-CN', 'en-US']) {
    test(
        `workspace tree labels fit at the largest text size in ${locale}`,
        { tag: '@agent.sidebar' },
        async ({ page }) => {
            await page.addInitScript((language) => {
                localStorage.setItem('aye.settings.language', language)
                localStorage.setItem('aye.settings.appearance', JSON.stringify({ version: 1, options: { size: 18 } }))
            }, locale)
            await openAgent(page, async () => installed)
            const labels = page.locator(
                '.agent-shortcuts h2, .agent-modes .segment-face, .sidebar-nav .nav-item[aria-expanded] .label',
            )
            await expect(labels).toHaveCount(4)
            await page.locator('.agent-modes').getByText('Agent', { exact: true }).click()
            await expect(labels).toHaveCount(5)
            for (const width of [compactViewport.width, 1440]) {
                await page.setViewportSize({ width, height: minimumViewport.height })
                await expect
                    .poll(() =>
                        labels.evaluateAll((items) =>
                            items.filter((item) => item.scrollWidth > item.clientWidth).map((item) => item.textContent),
                        ),
                    )
                    .toEqual([])
            }
        },
    )
}

test('English runtime status hides local paths', { tag: '@agent.engine' }, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('aye.settings.language', 'en-US'))
    const path = 'C:/' + 'very-long-folder-'.repeat(12) + '/opencode.exe'
    const panel = await openEngine(page, async () => ({ ...installed, path }))

    await expect(page.getByRole('heading', { name: 'Agent settings', exact: true, level: 1 })).toBeVisible()
    await expect(panel.getByText('Engine ready', { exact: true })).toBeVisible()
    await expect(panel).not.toContainText(path)
    await expect(panel.getByRole('radio')).toHaveCount(0)

    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

async function openServices(page: Page) {
    await page.getByRole('navigation', { name: 'Agent 二级导航' }).getByRole('button', { name: '供应商' }).click()
    return page.locator('.agent-provider')
}

function service(saved: SavedProvider): Service {
    return {
        ...saved,
        version: 1,
        enabled: true,
        keys: [{ id: saved.credentialId, alias: saved.alias, enabled: true, testedAt: null, latency: null }],
    }
}

function catalog(editId: string, provider: SavedProvider | null) {
    return { editId, provider, services: provider ? [service(provider)] : [] }
}

const editProvider = (panel: ReturnType<Page['locator']>, name = current.name) =>
    panel.getByRole('article', { name, exact: true }).getByRole('button', { name: '编辑', exact: true }).click()
async function manageProviderKeys(panel: ReturnType<Page['locator']>, name = current.name) {
    const card = panel.getByRole('article', { name, exact: true })
    const editor = card.getByRole('button', { name: /^(编辑|收起编辑)$/ })
    if ((await editor.getAttribute('aria-expanded')) !== 'true') await editor.click()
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
    id: 'service',
    revision: 1,
    credentialId: 'saved',
    name: '测试站',
    baseUrl: 'https://models.example/v1',
    model: 'test-model',
    alias: '常用',
}

test(
    'F1 preserves chat focus and appends project drafts only on confirmation',
    {
        tag: ['@home', '@home.composer', '@agent.composer', '@agent.assistant', '@agent.project', '@agent.chat'],
    },
    async ({ page }) => {
        const calls: string[] = []
        const projects = ['Aye', 'Demo'].map((id) => ({ id, path: 'D:/' + id, serviceId: null }))
        await page.exposeFunction('providerRequest', (command: string) => {
            calls.push(command)
            if (command === 'open_agent_provider') return catalog('home', current)
            if (command === 'list_agent_projects') return { projects, services: [] }
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
        })
        await openAgent(page, async () => installed)
        const chat = page.locator('.agent-chat textarea')
        await expect(chat).toBeEditable()
        await chat.fill('原有草稿')
        await chat.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 3))
        const dialog = page.getByRole('dialog', { name: '快速输入' })
        const input = dialog.locator('textarea')
        await page.keyboard.press('F1')
        await input.fill('新内容')
        await input.press('Escape')
        await expect(chat).toBeFocused()
        expect(await chat.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([1, 3])
        await page.keyboard.press('F1')
        await dialog.getByRole('button', { name: '对话', exact: true }).click()
        await input.press('Enter')
        await expect(chat).toHaveValue('原有草稿\n新内容')
        await page.keyboard.press('F1')
        await expect(input).toHaveValue('')
        await dialog.getByRole('button', { name: 'Agent', exact: true }).click()
        await dialog.locator('select').selectOption('Demo')
        await input.fill('初始任务')
        await input.press('Enter')
        const objective = page.getByRole('textbox', { name: '任务说明' })
        await expect(objective).toHaveValue('初始任务')
        await page.keyboard.press('F1')
        await dialog.getByRole('button', { name: 'Agent', exact: true }).click()
        await dialog.locator('select').selectOption('Aye')
        await input.press('Escape')
        await expect(page.locator('.work-directory')).toContainText('D:/Demo')
        await page.keyboard.press('F1')
        await dialog.locator('select').selectOption('Demo')
        await input.fill('a'.repeat(2000))
        await input.press('Enter')
        await expect(dialog.getByRole('alert')).toBeVisible()
        await input.fill('补充内容')
        await input.press('Enter')
        await expect(objective).toHaveValue('初始任务\n补充内容')
        await page.keyboard.press('F1')
        await dialog.getByRole('button', { name: 'Agent', exact: true }).click()
        await expect(dialog.locator('select')).toHaveValue('workbench')
        await input.fill('准备工作台议程')
        await input.press('Enter')
        await expect(chat).toHaveValue('准备工作台议程')
        await expect(page.getByRole('heading', { name: '新工作台会话' })).toBeVisible()
        await switchMode(page, '开发')
        await expect(objective).toHaveValue('初始任务\n补充内容')
        await page.keyboard.press('F1')
        await input.fill('Aye')
        await input.press('Enter')
        await expect(dialog).toHaveCount(0)
        expect(await page.evaluate(() => Reflect.get(window, 'openedLink'))).toBe('https://www.google.com/search?q=Aye')
        expect(calls.filter((call) => call.startsWith('start_') || call.startsWith('send_'))).toEqual([])
    },
)

test(
    'home transfers drafts into new chat and the selected project without running either',
    { tag: ['@home', '@home.composer', '@agent.composer', '@agent.assistant', '@agent.project'] },
    async ({ page }) => {
        const calls: string[] = []
        const projects = ['Aye', 'Demo'].map((id) => ({ id, path: 'D:/' + id, serviceId: null }))
        await page.exposeFunction('providerRequest', (command: string) => {
            calls.push(command)
            if (command === 'open_agent_provider') return catalog('home', current)
            if (command === 'list_agent_projects') return { projects, services: [] }
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (command === 'list_agent_chats')
                return [{ id: 'earlier', title: '之前的记录', providerId: current.id, profile: current }]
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
        await expect(bar.locator('select')).toHaveValue('workbench')
        await draft.fill('拆解本周计划')
        await draft.press('Enter')
        await expect(chat).toHaveValue('拆解本周计划')
        await expect(page.getByRole('heading', { name: '新工作台会话' })).toBeVisible()
        await rail.getByRole('button', { name: '工作台' }).click()
        await bar.getByRole('button', { name: 'Agent', exact: true }).click()
        await bar.locator('select').selectOption('Demo')
        await bar.locator('select').selectOption('choose')
        await expect(bar.locator('select')).toHaveValue('Demo')
        await draft.fill('检查这个项目')
        await draft.press('Enter')
        await expect(page.locator('.work-directory')).toContainText('D:/Demo')
        await expect(page.getByRole('textbox', { name: '任务说明' })).toHaveValue('检查这个项目')
        expect(
            calls.filter((call) => call.startsWith('start_') || call.startsWith('send_') || call === 'read_agent_chat'),
        ).toEqual([])
    },
)

test(
    'home keeps the draft until a project directory has been chosen',
    { tag: ['@home', '@home.composer', '@agent.composer', '@agent.assistant', '@agent.project'] },
    async ({ page }) => {
        const project = { id: 'chosen', path: 'D:/' + '工程目录/'.repeat(20) + 'Aye', serviceId: null }
        await page.exposeFunction('providerRequest', (command: string) => {
            if (command === 'open_agent_provider') return catalog('home', current)
            if (command === 'choose_agent_project') return project
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
        })
        await page.setViewportSize(minimumViewport)
        await startDesktop(page, async () => installed)
        const bar = page.locator('.home-composer')
        await bar.getByRole('button', { name: 'Agent', exact: true }).click()
        await bar.locator('textarea').fill('审查当前变更')
        await expect(bar.locator('select')).toHaveValue('workbench')
        await bar.locator('select').selectOption('choose')
        await expect(bar.locator('select')).toHaveValue('chosen')
        expect(await bar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
        await expect(bar.locator('textarea')).toHaveValue('审查当前变更')
        await bar.getByRole('button', { name: '交给 Agent' }).click()
        await expect(page.locator('.work-directory')).toContainText(project.path)
        await expect(page.getByRole('textbox', { name: '任务说明' })).toHaveValue('审查当前变更')
    },
)

test(
    'model service validates locally, tests on demand and reopens with an opaque credential',
    { tag: '@agent.provider' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        let saved: SavedProvider | null = null
        let entries = 0
        let copies = 0
        let tests = 0
        await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
            switch (command) {
                case 'open_agent_provider':
                    return catalog('guest', saved)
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
                    expect(args.draft).toEqual({
                        name: current.name,
                        baseUrl: current.baseUrl,
                        model: current.model,
                        alias: 'API Key',
                    })
                    tests++
                    return 138
                }
                case 'save_agent_provider': {
                    saved = { ...args.draft, id: 'service', credentialId: args.credentialId, revision: 1 }
                    return { ...saved, catalog: catalog('guest', saved) }
                }
            }
        })
        const engine = await openEngine(page, async () => {
            throw 'missing'
        })
        await expect(engine).toContainText('未找到 OpenCode')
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
        for (const invalid of [
            'http://remote.example',
            'https://user@site.example',
            'https://site.example/v1?x=y',
            'https://site.example/responses',
        ]) {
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
        await newChat(page).click()
        await expect(page.locator('.agent-chat')).toContainText(current.model)
        await expect(page.locator('.agent-chat')).toContainText('未找到 OpenCode')
        await expect(page.locator('.agent-chat').getByRole('button', { name: '发送', exact: true })).toBeDisabled()
        await page.reload()
        await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
        await openServices(page)
        await editProvider(panel)
        await expect(password).toHaveValue('')
        await expect(password).toHaveAttribute('placeholder', '••••••••••••')
        await expect(panel).not.toContainText('已保存密钥。留空沿用，填写可替换。')
        for (const width of [minimumViewport.width, 1280]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await page.evaluate(
                () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
            )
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
        await page.setViewportSize(minimumViewport)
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
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await panel.getByRole('button', { name: '还原' }).click()
        await expect(url).toHaveValue(current.baseUrl)
        await expect(connect).toBeEnabled()
    },
)

test(
    'connection errors stay local to the draft, have safe messages and allow recovery',
    { tag: '@agent.provider' },
    async ({ page }) => {
        const failures = [
            ['authentication', '认证失败'],
            ['rateLimited', '请求受限'],
            ['modelUnavailable', '模型不可用'],
            ['timeout', '连接超时'],
            ['redirect', '重定向'],
            ['incompatible', '支持 Responses API'],
            ['private detail', '操作失败'],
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
    },
)

test(
    'switching Aye service closes the account editor and ignores a late test result',
    { tag: '@agent.provider' },
    async ({ page }) => {
        const origin = 'https://aye.example'
        const user = { id: 'one', username: 'reader', nickname: '读者', role: 'member' }
        await page.addInitScript((origin) => {
            localStorage.setItem('aye.account.service-origin', origin)
            localStorage.setItem('aye.account.session', JSON.stringify({ origin, protectedToken: [1, 2] }))
        }, origin)
        let finish!: (elapsed: number) => void
        const pending = new Promise<number>((resolve) => {
            finish = resolve
        })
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
        await page.evaluate(() =>
            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'aye.account.service-origin',
                    newValue: 'https://new.example',
                }),
            ),
        )
        await expect(panel).toContainText('访客空间')
        await expect.poll(() => closed).toContain('account')
        finish(777)
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await expect(panel.getByLabel('供应商名称')).toHaveValue('')
        await expect(panel).not.toContainText('777')
        await expect(panel.getByRole('button', { name: '测试连接' })).toBeDisabled()
    },
)

async function openChat(page: Page, check = async () => installed) {
    await page.setViewportSize(compactViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(
        ({ saved, demo }) => {
            const requests: { requestId: string; chatId: string; continuing: boolean; text: string }[] = []
            const chat = {
                tools: [] as unknown[],
                call: (_tool: unknown) => {},
                requests,
                stopped: '',
                closed: '',
                resolve: (_text: string) => {},
                reject: (_code: string) => {},
                update: (_sequence: number, _text: string, _replace = false) => {},
            }
            Object.assign(window, {
                chat,
                providerRequest: (
                    command: string,
                    args: {
                        request: (typeof requests)[number]
                        requestId: string
                        chatId: string
                        updates: { onmessage: (data: unknown) => void }
                    },
                ) => {
                    if (command === 'open_agent_provider')
                        return {
                            editId: 'editor',
                            provider: saved,
                            services: [
                                {
                                    ...saved,
                                    version: 1,
                                    enabled: true,
                                    keys: [
                                        {
                                            id: saved.credentialId,
                                            alias: saved.alias,
                                            enabled: true,
                                            testedAt: null,
                                            latency: null,
                                        },
                                    ],
                                },
                            ],
                        }
                    if (command === 'agent_extensions') return [demo]
                    if (command === 'reply_agent_tool') {
                        chat.tools.push(args)
                        return
                    }
                    if (command === 'stop_agent_turn') chat.stopped = args.requestId
                    if (command === 'close_agent_chat') chat.closed = args.chatId
                    if (command === 'send_agent_message') {
                        requests.push(args.request)
                        chat.call = (tool) => args.updates.onmessage({ tool, sequence: 0 })
                        chat.update = (sequence, text, replace = false) =>
                            args.updates.onmessage({ sequence, index: 0, text, replace })
                        return new Promise<string>((resolve, reject) => {
                            chat.resolve = resolve
                            chat.reject = reject
                        })
                    }
                },
            })
        },
        { saved: current, demo: externalDemo },
    )
    await openAgent(page, check)
    const panel = page.locator('.agent-chat')
    await expect(panel).toContainText(current.model)
    return {
        panel,
        input: panel.getByLabel('消息', { exact: true }),
        send: panel.getByRole('button', { name: '发送' }),
    }
}

test(
    'returning to chat keeps the composer in place during engine checks',
    { tag: ['@agent.chat', '@agent.layout', '@agent.composer'] },
    async ({ page }) => {
        let finish!: (engine: AgentEngineInfo) => void
        const pending = new Promise<AgentEngineInfo>((resolve) => (finish = resolve))
        let checks = 0
        const { panel, input, send } = await openChat(page, () =>
            ++checks === 1 ? Promise.resolve(installed) : pending,
        )
        await expect(panel.locator('.agent-ideas button').first()).toBeVisible()
        await page.locator('.rail-settings').click()
        await page.locator('.rail-entry[aria-label="Agent"]').click()
        await expect.poll(() => checks).toBe(2)
        await expect(input).toBeEditable()
        await expect(send).toBeDisabled()
        const top = () => input.evaluate((el) => el.getBoundingClientRect().top)
        const before = await top()
        finish(installed)
        await expect(panel.locator('.agent-ideas button').first()).toBeVisible()
        expect(await top()).toBeCloseTo(before, 0)
    },
)

test(
    'chat keeps only model and effort choices without an engine selector in settings',
    { tag: ['@agent.composer', '@agent.chat', '@agent.model', '@agent.engine', '@agent.layout'] },
    async ({ page }) => {
        const { panel, input, send } = await openChat(page)
        const composer = panel.locator('.chat-composer')
        await expect(composer.getByRole('button', { name: '模型与服务选项' })).toHaveCount(0)
        await expect(composer.locator('.chat-settings, .advanced, select')).toHaveCount(0)
        await expect(panel).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(send).toBeInViewport()
        await input.fill('切换模式时保留草稿')
        const routes = await openRuntime(page)
        await expect(routes.getByRole('radio')).toHaveCount(0)
        await expect(routes.locator('select, .chat-settings')).toHaveCount(0)
        await switchMode(page, '对话')
        await expect(composer.getByRole('button', { name: /切换模型/ })).toBeVisible()
        await switchMode(page, '开发')
        await switchMode(page, '对话')
        await expect(input).toHaveValue('切换模式时保留草稿')
        await expect(send).toBeInViewport()
        const bottom = async () => composer.evaluate((element) => innerHeight - element.getBoundingClientRect().bottom)
        expect(await bottom()).toBeGreaterThan(100)
        await page.setViewportSize({ width: 1440, height: 900 })
        expect(await bottom()).toBeGreaterThan(100)
    },
)

for (const theme of ['default', 'carbon'])
    test(
        'Agent keeps workbench and project navigation together and streams only into the selected session · ' + theme,
        {
            tag: [
                '@shell',
                '@agent.sidebar',
                '@agent.assistant',
                '@agent.project',
                '@agent.composer',
                '@shared.markdown',
            ],
        },
        async ({ page }, info) => {
            if (theme === 'carbon') await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
            const { panel, input } = await openChat(page)
            await input.fill('对话草稿')
            const modes = page.getByRole('radiogroup', { name: '工作模式' })
            const agent = modes.getByText('Agent', { exact: true })
            await agent.click()
            await expect(page.getByRole('heading', { name: '新工作台会话' })).toBeVisible()
            await expect(input).toHaveValue('')
            await expect(agentSidebar(page).getByRole('list', { name: '工程会话' })).toBeVisible()
            await expect(panel.locator('.permission, .work-directory')).toHaveCount(0)
            for (const size of [compactViewport, { width: 1280, height: 900 }]) {
                await page.setViewportSize(size)
                await expect(agentSidebar(page).getByRole('button', { name: '工程开发', exact: true })).toBeInViewport()
                await page.screenshot({ path: info.outputPath('workbench-' + size.width + '.png') })
            }
            await input.fill('把这段话整理成列表')
            await input.press('Enter')
            await expect(panel.locator('.reply-progress')).toHaveText('思考中')
            await page.evaluate(() => Reflect.get(window, 'chat').update(1, '## 计划\n\n- **确认**'))
            await expect(panel.locator('.answer h2')).toHaveText('计划')
            await expect(panel.locator('.md-stream-end')).toHaveCount(1)
            await switchMode(page, '开发')
            await switchMode(page, '对话')
            await expect(input).toHaveValue('对话草稿')
            await page.evaluate(() => Reflect.get(window, 'chat').resolve('## 已整理'))
            await expect(panel.locator('.answer')).toHaveCount(0)
            await agent.click()
            await expect(page.locator('.project-work')).toBeVisible()
            await switchMode(page, '工作台')
            await expect(panel.locator('.answer h2')).toHaveText('已整理')
            await page.setViewportSize(minimumViewport)
            const entry = page.getByRole('button', { name: 'Agent', exact: true })
            await openRailFlyout(entry)
            await expect(agentSidebar(page).getByRole('button', { name: '工作台', exact: true })).toBeVisible()
            await page.screenshot({ path: info.outputPath('workbench-1000.png') })
            await page.keyboard.press('Escape')
            await expect(entry).toBeFocused()
            await page.keyboard.press('Control+Shift+o')
            await expect(page.getByRole('heading', { name: '新工作台会话' })).toBeVisible()
            await expect(input).toBeFocused()
        },
    )

test(
    'chat shows progress before text and renders partial Markdown with a non-copyable caret',
    { tag: ['@agent.chat', '@shared.markdown'] },
    async ({ page }, info) => {
        const { panel, input } = await openChat(page)
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.screenshot({ path: info.outputPath('chat-welcome.png') })
        await input.fill('用 Markdown 演示一个待办清单和 TypeScript 示例。')
        await input.press('Enter')
        const waiting = panel.locator('.turn .reply-progress')
        const caret = panel.locator('.md-stream-end')
        const update = (sequence: number, text: string) =>
            page.evaluate(([n, part]) => Reflect.get(window, 'chat').update(n, part), [sequence, text])
        await expect(waiting).toHaveText('思考中')
        await expect(panel.locator('.composer-status')).toHaveCount(0)
        await expect(waiting.locator('i').first()).toHaveCSS('animation-name', 'none')
        await update(1, '  \n')
        await expect(waiting).toBeInViewport()
        await page.screenshot({ path: info.outputPath('chat-thinking.png') })
        await update(2, '## 今日计划\n\n- 整理**项目')
        await expect(waiting).toHaveCount(0)
        await expect(panel.locator('.answer h2')).toHaveText('今日计划')
        await expect(caret).toHaveCount(1)
        await update(3, '文档**\n- 确认测试范围\n\n~~~ts\nconst done = false')
        await expect(panel.locator('.answer li strong')).toHaveText('项目文档')
        await expect(panel.locator('pre code.md-stream-end')).toContainText('const done = false')
        await expect(panel.getByRole('button', { name: '复制代码' })).toHaveCount(0)
        expect(await caret.evaluate((el) => getComputedStyle(el, '::after').animationName)).toBe('none')
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await update(4, '\n~~~\n\n下一步，运行测试。')
        await expect(caret).toHaveText('下一步，运行测试。')
        expect(await caret.evaluate((el) => getComputedStyle(el, '::after').animationName)).not.toBe('none')
        await page.screenshot({ path: info.outputPath('chat-stream.png') })
        await page.evaluate(() => {
            const chat = Reflect.get(window, 'chat')
            chat.update(5, '尚未确认的增量')
            chat.resolve('## 最终结果\n\n~~~ts\nconst done = true\n~~~')
        })
        await expect(panel.locator('.answer h2')).toHaveText('最终结果')
        await expect(panel.locator('.answer .md-keyword').first()).toBeVisible()
        await expect(panel.getByRole('button', { name: '复制代码' })).toBeVisible()
        await expect(caret).toHaveCount(0)
        await expect(panel).not.toContainText('尚未确认的增量')
        await expect(input).toBeFocused()
    },
)

test(
    'long chat updates keep the selection, table position and a scroll made just before completion',
    { tag: ['@agent.chat', '@shared.markdown'] },
    async ({ page }) => {
        const { panel, input } = await openChat(page)
        await input.fill('阅读计划')
        await input.press('Enter')
        const log = panel.getByRole('log')
        const gap = () => log.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
        const header = '| 周次 '.repeat(16) + '|\n' + '| --- '.repeat(16) + '|'
        const prefix = '## 阅读安排\n\n' + header + '\n\n' + '- [x] 阅读一本书\n- [ ] 整理笔记\n\n'.repeat(80)
        await page.evaluate((text) => Reflect.get(window, 'chat').update(1, text), prefix)
        const table = log.locator('.md-table-scroll')
        await expect(table).toHaveCount(1)
        await expect.poll(gap).toBeLessThan(2)
        await table.evaluate((el) => {
            el.scrollLeft = 72
            window.getSelection()!.selectAllChildren(el.previousElementSibling!)
        })
        await page.evaluate(() => Reflect.get(window, 'chat').update(2, '临时结果'))
        await expect(log.locator('.md-stream-end')).toHaveText('临时结果')
        expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('阅读安排')
        expect(await table.evaluate((el) => el.scrollLeft)).toBe(72)
        await log.evaluate((el, text) => {
            // The browser has not dispatched a scroll event yet when the final receipt arrives.
            el.scrollTop = 100
            Reflect.get(window, 'chat').resolve(text + '正式结果')
        }, prefix)
        await expect(log.locator('.answer')).toContainText('正式结果')
        await expect(log).not.toContainText('临时结果')
        await expect(log.locator('.md-stream-end')).toHaveCount(0)
        expect(await log.evaluate((el) => el.scrollTop)).toBe(100)
        expect(await table.evaluate((el) => el.scrollLeft)).toBe(72)
        await panel.getByRole('button', { name: '回到最新消息' }).press('Enter')
        await expect.poll(gap).toBeLessThan(2)
    },
)

test(
    'streamed Markdown reinterprets earlier references and replaces or removes whole blocks safely',
    { tag: ['@agent.chat', '@shared.markdown'] },
    async ({ page }) => {
        const { panel, input } = await openChat(page)
        await input.fill('检查格式')
        await input.press('Enter')
        const answer = panel.locator('.answer')
        const update = (sequence: number, text: string, replace = false) =>
            page.evaluate(
                ([n, value, reset]) => Reflect.get(window, 'chat').update(n, value, reset),
                [sequence, text, replace],
            )
        await update(1, '[文档][ref]\n\n| 资料 | 状态 |')
        await expect(answer.locator('p')).toHaveCount(2)
        await update(2, '\n| --- | --- |\n| 计划 | 完成 |\n\n[ref]: https://docs.example/')
        await expect(answer.getByRole('link')).toHaveAttribute('href', 'https://docs.example/')
        await expect(answer.locator('td')).toHaveText(['计划', '完成'])
        await update(3, '新内容\n\n<script>示例</script>\n\n![图](https://invalid.example/image)', true)
        await expect(answer).toContainText('<script>示例</script>')
        await expect(answer.locator('a, table, script, img')).toHaveCount(0)
        await update(4, '新内容', true)
        await expect(answer).toHaveText('新内容')
        await page.evaluate(() => {
            const chat = Reflect.get(window, 'chat')
            chat.update(5, '\n\n~~~ts\nconst saved = true')
            chat.reject('stopped')
        })
        await expect(answer.locator('pre code')).toContainText('const saved = true')
        await expect(answer.locator('.md-keyword').first()).toBeVisible()
        await expect(answer.locator('.md-stream-end')).toHaveCount(0)
    },
)

test(
    'chat keeps a single streaming reply across page switches and reconciles the final text',
    { tag: ['@agent.chat', '@agent.composer'] },
    async ({ page }) => {
        const { panel, input, send } = await openChat(page)
        await expect(send).toBeDisabled()
        await input.fill('你好')
        await input.press('Shift+Enter')
        await input.pressSequentially('aye')
        await input.press('Enter')
        await expect(panel.getByRole('button', { name: '停止生成' })).toBeEnabled()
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
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    },
)

test(
    'concurrent first replies route updates, stops, and usage to their own chats',
    { tag: '@agent.chat' },
    async ({ page }) => {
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
            chat.resolve({
                answer: '第二段完成',
                usage: {
                    inputTokens: 27,
                    cachedInputTokens: 7,
                    outputTokens: 3,
                    reasoningOutputTokens: 1,
                    totalTokens: 30,
                },
            })
        })
        await expect(panel.locator('.answer')).toHaveText('第二段完成')
        await expect(panel.locator('.receipt')).toHaveAttribute('title', current.baseUrl + ' · ' + current.model)
        await expect(panel.locator('.receipt span')).toHaveText([/耗时 .+ 秒/, '输入 27 · 输出 3 Token'])
        await selectChat(page, ids[0])
        await expect(panel).toContainText('已停止生成')
        await expect(panel.locator('.receipt span')).toHaveText([/耗时/])
        await expect(panel.locator('.receipt')).not.toContainText('—')
        await expect(panel.locator('.answer')).toHaveText('第一段回复')
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    },
)

test(
    'switching account scope closes every live reply and ignores late success and failure',
    { tag: '@agent.chat' },
    async ({ page }) => {
        const { panel, input } = await openChat(page)
        await page.evaluate(() => {
            const closed: string[] = []
            const handle = Reflect.get(window, 'providerRequest')
            Object.assign(window, {
                closedChats: closed,
                providerRequest: (command: string, args: { chatId: string }) => {
                    if (command === 'close_agent_chat') closed.push(args.chatId)
                    return handle(command, args)
                },
            })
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
        await expect(panel.getByRole('button', { name: '停止生成' })).toBeEnabled()
        await page.evaluate(() =>
            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'aye.account.service-origin',
                    newValue: 'https://next.example',
                }),
            ),
        )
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
    },
)

test(
    'disabling a key during a reply discards its late result and restores the question',
    { tag: ['@agent.chat', '@agent.provider'] },
    async ({ page }) => {
        let finish!: (text: string) => void
        const item = service(current)
        await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'send_agent_message')
                return new Promise<string>((resolve) => {
                    finish = resolve
                })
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
        await expect(chat.getByRole('button', { name: '停止生成' })).toBeEnabled()
        const panel = await openServices(page)
        const keys = await manageProviderKeys(panel)
        await keys.getByRole('button', { name: '停用密钥' }).click()
        await expect(keys.getByRole('button', { name: '启用密钥' })).toBeEnabled()
        await keys.getByRole('button', { name: '关闭弹窗' }).click()
        finish('已撤销的回复')
        await chatHistory(page)
            .getByRole('button', { name: /^仅等待本轮/ })
            .first()
            .click()
        await expect(chat).toContainText('本轮已停止')
        await expect(chat).not.toContainText('已撤销的回复')
        await expect(input).toHaveValue('仅等待本轮')
        await expect(chat.getByRole('button', { name: '发送' })).toBeDisabled()
    },
)

test(
    'chat waits for stop confirmation, preserves partial output and restores a failed draft',
    { tag: ['@agent.chat', '@agent.composer'] },
    async ({ page }) => {
        const { panel, input, send } = await openChat(page)
        await input.fill('开始')
        await send.click()
        await page.evaluate(() => Reflect.get(window, 'chat').update(1, '部分内容'))
        await panel.getByRole('button', { name: '停止生成' }).click()
        await expect(panel).toContainText('正在停止')
        await expect(panel.locator('.reply-progress, .md-stream-end')).toHaveCount(0)
        expect(
            await page.evaluate(() => {
                const chat = Reflect.get(window, 'chat')
                return chat.stopped === chat.requests[0].requestId
            }),
        ).toBe(true)
        await page.evaluate(() => {
            const chat = Reflect.get(window, 'chat')
            chat.update(2, '停止后迟到的正文', true)
            chat.reject('stopped')
        })
        await expect(panel).toContainText('已停止生成')
        await expect(panel.locator('.answer')).toHaveText('部分内容')
        await expect(input).toBeFocused()
        await input.fill('下一次')
        await send.click()
        await page.evaluate(() => Reflect.get(window, 'chat').reject('private detail'))
        await expect(panel).toContainText('回复中断')
        await expect(panel.locator('.reply-progress, .md-stream-end')).toHaveCount(0)
        await expect(panel).not.toContainText('private detail')
        await expect(input).toHaveValue('下一次')
        await expect(send).toBeEnabled()
        await editProvider(await openServices(page))
        await page.locator('.agent-provider').getByLabel('模型 ID').fill('new-model')
        await chatHistory(page)
            .getByRole('button', { name: /^下一次/ })
            .first()
            .click()
        await expect(send).toBeDisabled()
        await expect(panel).toContainText('保存或还原')
        expect(await page.evaluate(() => Reflect.get(window, 'chat').requests.length)).toBe(2)
    },
)

test(
    'chat discards late account results and does not scroll away from earlier text',
    { tag: '@agent.chat' },
    async ({ page }) => {
        const { panel, input } = await openChat(page)
        await input.fill('prior-question')
        await input.press('Enter')
        await page.evaluate(() => Reflect.get(window, 'chat').update(1, '内容\n'.repeat(80)))
        const log = panel.getByRole('log')
        await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
        await log.evaluate((el) => {
            el.scrollTop = 0
            el.dispatchEvent(new Event('scroll'))
        })
        await page.evaluate(() => Reflect.get(window, 'chat').update(2, '更多内容'))
        await expect(log).toContainText('更多内容')
        expect(await log.evaluate((el) => el.scrollTop)).toBe(0)
        await page.evaluate(() =>
            window.dispatchEvent(
                new StorageEvent('storage', {
                    key: 'aye.account.service-origin',
                    newValue: 'https://new.example',
                }),
            ),
        )
        await expect.poll(() => page.evaluate(() => Reflect.get(window, 'chat').closed)).not.toBe('')
        await page.evaluate(() => Reflect.get(window, 'chat').resolve('late-answer'))
        await expect(panel).not.toContainText('late-answer')
        await expect(panel).not.toContainText('prior-question')
        await expect(input).toHaveValue('')
    },
)

test(
    'recent history opens without sending, switches safely and continues the selected thread',
    { tag: ['@agent.chat', '@agent.sidebar', '@agent.history'] },
    async ({ page }) => {
        const calls: AgentMessage[] = []
        const reads: string[] = []
        let finishB: () => void = () => {}
        await page.exposeFunction(
            'providerRequest',
            async (command: string, args: { chatId: string; request: AgentMessage }) => {
                if (command === 'open_agent_provider') return catalog('editor', current)
                if (command === 'list_agent_chats')
                    return ['other', 'old', 'a', 'b', 'missing'].map((id) => ({
                        profile:
                            id === 'old'
                                ? null
                                : {
                                      baseUrl: current.baseUrl,
                                      credentialId: current.credentialId,
                                      model: current.model,
                                  },
                        id,
                        providerId: id === 'other' ? 'other' : current.id,
                        title: '标题'.repeat(20) + id,
                        updated: Date.now(),
                        revision: id === 'old' ? 0 : 1,
                    }))
                if (command === 'read_agent_chat') {
                    reads.push(args.chatId)
                    if (args.chatId === 'b')
                        await new Promise<void>((resolve) => {
                            finishB = resolve
                        })
                    if (args.chatId === 'missing') throw 'historyMissing'
                    return [{ id: 'turn', question: '问题 ' + args.chatId, answer: '回答 ' + args.chatId }]
                }
                if (command === 'send_agent_message') {
                    calls.push(args.request)
                    return '新回复'
                }
            },
        )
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
        expect(calls[0]).toMatchObject({
            chatId: 'a',
            providerId: current.id,
            continuing: true,
            revision: 1,
            text: '继续甲',
        })
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await selectChat(page, 'other')
        await expect(panel.locator('.answer')).toHaveText('回答 other')
        await expect(input).toBeEditable()
        await expect(panel).toContainText('之前的消息和附件仅在本机显示')
        await selectChat(page, 'old')
        await expect(panel.locator('.answer')).toHaveText('回答 old')
        await expect(panel).toContainText('之前的消息和附件仅在本机显示')
        await expect(input).toBeEditable()
        await selectChat(page, 'missing')
        await expect(panel.getByRole('alert')).toContainText('找不到本机历史')
        await expect(input).toBeDisabled()
        await fresh.press('Enter')
        await expect(input).toBeFocused()
        await expect(input).toHaveValue('')
        await expect(panel.getByRole('log')).toBeHidden()
        expect(calls).toHaveLength(1)
    },
)

test(
    'a reply finishing off page refreshes history with the new editor and keeps the answer',
    { tag: ['@agent.chat', '@agent.sidebar', '@agent.history'] },
    async ({ page }) => {
        let editor = 0
        const lists: string[] = []
        let finish: (text: string) => void = () => {}
        await page.exposeFunction('providerRequest', (command: string, args: { editId: string }) => {
            if (command === 'open_agent_provider') return catalog(String(++editor), current)
            if (command === 'list_agent_chats') {
                lists.push(args.editId)
                return []
            }
            if (command === 'send_agent_message')
                return new Promise<string>((resolve) => {
                    finish = resolve
                })
        })
        await openAgent(page, async () => installed)
        const panel = page.locator('.agent-chat')
        const input = panel.getByLabel('消息', { exact: true })
        await expect(chatHistory(page).locator('[data-session-id]')).toHaveCount(0)
        await input.fill('后台生成')
        await panel.getByRole('button', { name: '发送' }).click()
        await expect(panel.getByRole('button', { name: '停止生成' })).toBeEnabled()
        const rail = page.getByRole('navigation', { name: '一级导航' })
        await rail.getByRole('button', { name: '工作台', exact: true }).click()
        await expect(panel).toHaveCount(0)
        finish('后台回复')
        await rail.getByRole('button', { name: 'Agent', exact: true }).click()
        await expect(panel.locator('.answer')).toHaveText('后台回复')
        await expect(input).toBeEditable()
        await expect.poll(() => lists).toEqual(['1', '2'])
    },
)

test(
    'new provider fetches models with its own key, then becomes the explicit chat default',
    { tag: ['@agent.provider', '@agent.model'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const a = service(current)
        const b = service({
            ...current,
            id: 'second',
            name: '备用站',
            alias: '备用',
            model: 'model-b',
            credentialId: 'second-key',
            baseUrl: 'https://second.example/v1',
            effort: 'high',
            models: ['model-c', 'model-d'],
            contextWindow: 32768,
            modelSettings: { 'model-c': { effort: 'low', contextWindow: 8192 }, 'model-d': {} },
        })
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
                expect(args.draft).toMatchObject({
                    model: 'model-b',
                    effort: 'high',
                    alias: 'API Key',
                    models: ['model-c', 'model-d'],
                    contextWindow: 32768,
                    modelSettings: b.modelSettings,
                })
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
        for (const width of [minimumViewport.width, 1280]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            const [dialogBox, cancelBox, addBox] = await Promise.all([
                models.boundingBox(),
                cancel.boundingBox(),
                add.boundingBox(),
            ])
            if (!dialogBox || !cancelBox || !addBox)
                throw new Error('Expected model picker footer buttons to be visible')
            expect(cancelBox.x).toBeGreaterThan(dialogBox.x + dialogBox.width / 2)
            expect(cancelBox.x + cancelBox.width).toBeLessThan(addBox.x)
            expect(addBox.y).toBeCloseTo(cancelBox.y)
            expect(dialogBox.x + dialogBox.width - addBox.x - addBox.width).toBeLessThan(24)
            expect(dialogBox.y + dialogBox.height - addBox.y - addBox.height).toBeLessThan(24)
        }
        await page.setViewportSize(minimumViewport)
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
        await page.getByRole('button', { name: 'Agent', exact: true }).click()
        await newChat(page).click()
        await expect(page.locator('.agent-chat')).toContainText(b.model)
        expect(calls).toEqual(['default'])
        const choices = page.locator('.agent-chat .choice')
        await choices.click()
        await page.locator('.choice-panel:visible .model').click()
        await expect(page.getByRole('menuitemradio').filter({ hasText: /^model-/ })).toHaveText([
            'model-b',
            'model-c',
            'model-d',
        ])
        await page.getByRole('menuitemradio', { name: 'model-c' }).click()
        await expect(choices).toContainText('低')
        await page.getByRole('button', { name: 'Agent', exact: true }).click()
        await openServices(page)
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    },
)

test(
    'a second key can be added, disabled and removed without replacing the first',
    { tag: '@agent.provider' },
    async ({ page }) => {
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
                return {
                    ...current,
                    alias: backup.alias,
                    credentialId: backup.id,
                    catalog: { editId: 'editor', provider: current, services: [provider] },
                }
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
    },
)

test(
    'each provider can choose a default model without mixing its settings',
    { tag: ['@agent.provider', '@agent.model', '@agent.chat'] },
    async ({ page }, info) => {
        let saved: SavedProvider = {
            ...current,
            models: ['other'],
            contextWindow: 32768,
            effort: 'high',
            modelSettings: { other: { effort: 'low', contextWindow: 8192 } },
        }
        await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
            if (command === 'open_agent_provider') return catalog('editor', saved)
            if (command === 'save_agent_provider') {
                expect(args.draft).toMatchObject({
                    model: 'other',
                    effort: 'low',
                    contextWindow: 8192,
                    models: [current.model],
                    modelSettings: { [current.model]: { contextWindow: 32768, effort: 'high' } },
                })
                saved = { ...saved, ...args.draft, revision: 2 }
                return {
                    ...saved,
                    catalog: { editId: 'editor', provider: saved, services: [{ ...service(saved), version: 2 }] },
                }
            }
        })
        await openAgent(page, async () => installed)
        const panel = await openServices(page)
        await editProvider(panel)
        const star = panel.getByRole('button', { name: '将 other 设为默认模型' })
        await expect(star).toHaveAttribute('aria-pressed', 'false')
        await star.press('Enter')
        await expect(star).toHaveAttribute('aria-pressed', 'true')
        for (const width of [1000, 1440]) {
            await page.setViewportSize({ width, height: width === 1000 ? 640 : 900 })
            await star.scrollIntoViewIfNeeded()
            expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
            await page.screenshot({ path: info.outputPath('default-model-' + width + '.png') })
        }
        await panel.getByRole('button', { name: '保存配置' }).click()
        await expect(panel.locator('.model-tags li').first()).toContainText('other · 默认')
        await page.getByRole('button', { name: 'Agent', exact: true }).click()
        await newChat(page).click()
        await expect(page.locator('.agent-chat .choice')).toContainText('other')
        await expect(page.locator('.agent-chat .choice')).toContainText('低')
    },
)

test(
    'cloud provider snapshots require a six-digit PIN and confirm replacement',
    { tag: '@agent.provider' },
    async ({ page }, info) => {
        const origin = 'https://aye.example'
        const user = { id: 'one', username: 'reader', nickname: '读者', role: 'member' }
        const remote = {
            name: '另一台电脑的配置',
            baseUrl: 'https://other.example/v1',
            model: 'remote-model',
            models: ['additional'],
            keyBundle: 'v2.' + 'b'.repeat(84),
        }
        const local = { name: current.name, baseUrl: current.baseUrl, model: current.model }
        await page.addInitScript((origin) => {
            localStorage.setItem('aye.account.service-origin', origin)
            localStorage.setItem('aye.account.session', JSON.stringify({ origin, protectedToken: [1, 2] }))
        }, origin)
        let writes = 0
        const keyBundle = 'v2.' + 'a'.repeat(84)
        const secured = { ...local, keyBundle }
        const passphrase = '012345'
        let restored = 0
        await page.exposeFunction(
            'providerRequest',
            (
                command: string,
                args: ProviderRequest & {
                    request: { body: unknown }
                    password: string
                    selections: ProviderSelection[]
                    input: { draft: ProviderDraft; keyBundle: string; target: ProviderSelection }
                },
            ) => {
                if (command === 'open_agent_provider')
                    return args.account ? catalog('account', current) : catalog('guest', null)
                if (command === 'seal_agent_providers') {
                    expect(args.editId).toBe('account')
                    expect(args.password).toBe(passphrase)
                    expect(args.selections).toEqual([{ id: current.id, version: 1, keyId: current.credentialId }])
                    return [keyBundle]
                }
                if (command === 'restore_agent_provider') {
                    expect(args.input.keyBundle).toBe(keyBundle)
                    expect(args.input.target).toEqual({ id: current.id, version: 1, keyId: current.credentialId })
                    expect(args.input.draft).toEqual({ ...local, alias: 'cloud' })
                    if (args.password !== passphrase) throw Error('invalidKey')
                    restored++
                    return catalog('account', { ...current, credentialId: 'restored' })
                }
                if (command !== 'request_aye_account') return
                if (args.request.operation === 'me') return { status: 200, data: { user } }
                if (args.request.operation === 'readAgentProviders')
                    return { status: 200, data: { revision: 1, providers: [remote] } }
                if (args.request.operation === 'updateAgentProviders') {
                    if (++writes === 1) {
                        expect(args.request.body).toEqual({ revision: 1, providers: [secured] })
                        return {
                            status: 200,
                            data: { status: 'conflict', snapshot: { revision: 2, providers: [remote] } },
                        }
                    }
                    expect(args.request.body).toEqual({ revision: 2, providers: [secured] })
                    return { status: 200, data: { status: 'saved', snapshot: { revision: 3, providers: [secured] } } }
                }
            },
        )
        await page.setViewportSize(compactViewport)
        await openAgent(page, async () => installed)
        const panel = await openServices(page)
        const title = page.getByRole('heading', { name: '供应商', level: 1, exact: true })
        const cloudButton = panel.getByRole('button', { name: '云端配置', exact: true })
        const addButton = panel.getByRole('button', { name: '供应商', exact: true })
        await expect(title).toBeVisible()
        await expect(cloudButton).toBeEnabled()
        await expect(addButton).toBeEnabled()
        for (const width of [minimumViewport.width, 1600]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            // Window resizing and the compact navigation transition can finish on different frames.
            await expect(async () => {
                const [titleBox, cloudBox, addBox, panelBox] = await Promise.all([
                    title.boundingBox(),
                    cloudButton.boundingBox(),
                    addButton.boundingBox(),
                    panel.boundingBox(),
                ])
                if (!titleBox || !cloudBox || !addBox || !panelBox)
                    throw new Error('Expected the supplier heading and actions to be visible')
                expect(cloudBox.x).toBeGreaterThan(titleBox.x + titleBox.width)
                expect(addBox.x).toBeGreaterThan(cloudBox.x + cloudBox.width)
                expect(addBox.x + addBox.width).toBeCloseTo(panelBox.x + panelBox.width)
                expect(cloudBox.y + cloudBox.height / 2).toBeCloseTo(titleBox.y + titleBox.height / 2, 0)
                expect(addBox.y).toBeCloseTo(cloudBox.y)
            }).toPass({ timeout: 2000 })
        }
        await page.setViewportSize(minimumViewport)
        await expect(page.getByRole('button', { name: '返回对话' })).toHaveCount(0)
        await expect(panel.locator('input[type=file]')).toHaveCount(0)
        const card = panel.getByRole('article', { name: current.name })
        await expect(card).toContainText('正在使用')
        await expect(card.getByRole('textbox')).toHaveCount(0)
        await cloudButton.click()
        const cloud = page.getByRole('dialog', { name: '云端配置' })
        await expect(cloud).toContainText(remote.name)
        expect(writes).toBe(0)
        await cloud.getByRole('button', { name: '恢复', exact: true }).click()
        await expect(cloud.locator('.cell')).toHaveCount(6)
        await expect(cloud.getByLabel('6 位数字口令')).toBeFocused()
        await cloud.getByRole('button', { name: '取消' }).click()
        const replace = cloud.getByRole('button', { name: '替换云端' })
        const password = cloud.getByLabel('6 位数字口令', { exact: true })
        const submit = cloud.getByRole('button', { name: '加密上传' })
        for (let i = 0; i < 2; i++) {
            await replace.click()
            await expect(password).toBeFocused()
            await expect(cloud.locator('.cell')).toHaveCount(12)
            await password.fill('01a23')
            await expect(password).toHaveValue('0123')
            await expect(submit).toBeDisabled()
            await password.fill(passphrase)
            const repeat = cloud.getByLabel('确认口令')
            await expect(repeat).toBeFocused()
            await repeat.fill('012346')
            await expect(cloud.getByRole('alert')).toContainText('两次口令不一致')
            await expect(submit).toBeDisabled()
            await repeat.fill(passphrase)
            await page.screenshot({ path: info.outputPath(i ? 'pin-wide.png' : 'pin-small.png') })
            await submit.click()
            if (!i) {
                await expect(cloud.getByRole('alert')).toContainText('云端配置已更新')
                await page.setViewportSize({ width: 1440, height: 900 })
            }
        }
        await expect(cloud.getByRole('status')).toContainText('已保存到云端')
        await cloud.getByRole('button', { name: '恢复', exact: true }).click()
        const confirm = cloud.getByRole('button', { name: '确认替换' })
        await expect(cloud.locator('.cell')).toHaveCount(6)
        await password.fill('012346')
        await confirm.click()
        await expect(cloud.getByRole('alert')).toContainText('恢复失败')
        await expect(password).toHaveValue('')
        expect(restored).toBe(0)
        await expect(password).toBeFocused()
        await password.evaluate((el) => {
            const data = new DataTransfer()
            data.setData('text/plain', '012 345')
            el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        })
        await expect(password).toHaveValue(passphrase)
        await page.screenshot({ path: info.outputPath('pin-restore.png') })
        await password.press('Enter')
        await expect(cloud).toBeHidden()
        expect(restored).toBe(1)
        expect(writes).toBe(2)
        await expect(card).toContainText('正在使用')
    },
)

test(
    'disabling the default retains read-only history until a provider is explicitly chosen',
    { tag: ['@agent.chat', '@agent.history', '@agent.provider'] },
    async ({ page }) => {
        const provider = service(current)
        const actions: string[] = []
        await page.exposeFunction('providerRequest', (command: string, args: ProviderRequest) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_chats')
                return [
                    {
                        id: 'a',
                        title: '历史',
                        providerId: current.id,
                        updated: Date.now(),
                        revision: 1,
                        profile: { baseUrl: current.baseUrl, credentialId: current.credentialId, model: current.model },
                    },
                ]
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
        await selectChat(page, 'a')
        await expect(chat.locator('.answer')).toHaveText('之前的回复')
        await expect(chat.getByLabel('消息', { exact: true })).toBeDisabled()
        await openServices(page)
        await expect(switchControl).not.toBeChecked()
        await switchControl.click()
        await expect(switchControl).toBeChecked()
        await selectChat(page, 'a')
        await expect(chat.getByLabel('消息', { exact: true })).toBeEditable()
        await expect(chat.locator('.answer')).toHaveText('之前的回复')
        expect(actions).toEqual(['toggle', 'default'])
    },
)

test(
    'a running chat keeps its key and model when a new key becomes the default',
    { tag: ['@agent.chat', '@agent.composer', '@agent.model', '@agent.provider'] },
    async ({ page }) => {
        const a = service(current)
        const calls: AgentMessage[] = []
        let finish!: (text: string) => void
        const saved = { ...current, credentialId: 'spare', alias: '备用' }
        const entries: {
            id: string
            title: string
            updated: number
            providerId: string
            revision: number
            profile: object
        }[] = []
        let active = current
        await page.exposeFunction(
            'providerRequest',
            (command: string, args: ProviderRequest & { request: AgentMessage; chatId: string }) => {
                if (command === 'open_agent_provider') return { editId: 'editor', provider: active, services: [a] }
                if (command === 'list_agent_chats') return entries
                if (command === 'read_agent_chat') return [{ id: 't', question: '原问题', answer: '原回复' }]
                if (command === 'send_agent_message') {
                    const req = args.request
                    calls.push(req)
                    if (!req.continuing)
                        entries.unshift({
                            id: req.chatId,
                            updated: Date.now(),
                            title: req.text,
                            providerId: a.id,
                            revision: req.revision,
                            profile: { ...req.choice, baseUrl: a.baseUrl },
                        })
                    if (calls.length === 1)
                        return new Promise<string>((resolve) => {
                            finish = resolve
                        })
                    return '回复 ' + calls.length
                }
                if (command === 'enter_agent_key') return saved.credentialId
                if (command === 'save_agent_provider') {
                    a.keys.push({
                        id: saved.credentialId,
                        alias: saved.alias,
                        enabled: true,
                        testedAt: null,
                        latency: null,
                    })
                    a.version++
                    return { ...saved, catalog: { editId: 'editor', provider: current, services: [a] } }
                }
                if (command === 'manage_agent_provider') {
                    expect(args.action).toBe('default')
                    Object.assign(a, saved, { revision: 2, version: 3 })
                    active = { ...saved, revision: 2 }
                    return { editId: 'editor', provider: active, services: [a] }
                }
            },
        )
        await openAgent(page, async () => installed)
        const chat = page.locator('.agent-chat')
        const input = chat.getByLabel('消息', { exact: true })
        const model = chat.locator('.choice')
        await model.click()
        await page.getByRole('slider', { name: '推理强度' }).press('End')
        await page.keyboard.press('ArrowLeft')
        await page.keyboard.press('Escape')
        await input.fill('原问题')
        await input.press('Enter')
        await expect(model).toBeDisabled()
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
        await chatHistory(page)
            .getByRole('button', { name: /^原问题/ })
            .first()
            .click()
        await expect(chat.getByRole('button', { name: '停止生成' })).toBeEnabled()
        finish('原回复')
        await expect(chat.locator('.answer')).toHaveText('原回复')
        await expect(model).toContainText('高')
        await input.fill('草稿')
        await newChat(page).press('Enter')
        await expect(model).toContainText(current.model)
        await input.fill('新问题')
        await input.press('Enter')
        await expect(chat.locator('.answer')).toHaveText('回复 2')
        await selectChat(page, calls[0].chatId)
        await expect(input).toHaveValue('草稿')
        await expect(model).toContainText('高')
        await input.press('Enter')
        await expect(chat.locator('.answer').last()).toHaveText('回复 3')
        expect(calls[0].choice).toMatchObject({
            credentialId: current.credentialId,
            model: current.model,
            effort: 'high',
            version: 1,
        })
        expect(calls[1].choice).toMatchObject({ credentialId: saved.credentialId, version: 3 })
        expect(calls[2]).toMatchObject({
            chatId: calls[0].chatId,
            continuing: true,
            revision: 2,
            choice: { credentialId: saved.credentialId, model: current.model, effort: 'high', version: 3 },
        })
        expect(await chat.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    },
)

test(
    'assistant shares global routing while keeping separate chats and drafts',
    {
        tag: [
            '@agent.chat',
            '@agent.sidebar',
            '@agent.assistant',
            '@agent.composer',
            '@agent.provider',
            '@agent.engine',
        ],
    },
    async ({ page }) => {
        const sent: AgentMessage[] = []

        const sessions = [false, true].map((assistant) => ({
            assistant,
            id: assistant ? 'assistant' : 'ordinary',
            title: assistant ? '助手历史' : '普通历史',
            providerId: current.id,
            updated: Date.now(),
            profile: current,
            revision: 1,
        }))
        await page.exposeFunction('providerRequest', (cmd: string, args: { request: AgentMessage; chatId: string }) => {
            if (cmd === 'open_agent_provider') return catalog('editor', current)
            if (cmd === 'list_agent_projects') return { projects: [], services: [] }

            if (cmd === 'list_agent_chats') return sessions
            if (cmd === 'read_agent_chat') return [{ id: 'turn', question: 'hello', answer: args.chatId }]
            if (cmd === 'send_agent_message') {
                sent.push(args.request)
                return 'received'
            }
        })
        await openAgent(page, async () => installed)
        const input = page.locator('.agent-chat textarea')
        await expect(page.locator('.answer')).toHaveText('ordinary')
        await input.fill('普通草稿')
        await switchMode(page, '工作台')
        await expect(page.locator('.answer')).toHaveText('assistant')
        await expect(agentSidebar(page)).not.toContainText('普通历史')
        await expect(input).toHaveValue('')
        await input.fill('助手请求')
        await input.press('Enter')
        await expect(page.locator('.answer').last()).toHaveText('received')
        expect(sent[0]).toMatchObject({
            assistant: true,
            chatId: 'assistant',
            providerId: current.id,
        })

        await switchMode(page, '对话')
        await expect(input).toHaveValue('普通草稿')
        await input.press('Enter')
        await expect.poll(() => sent.length).toBe(2)
        expect(sent[1]).toMatchObject({ assistant: false, chatId: 'ordinary' })
        await switchMode(page, '工作台')
        await page.keyboard.press('Control+Shift+o')
        await expect(page.getByRole('heading', { name: '新工作台会话' })).toBeVisible()
        await input.fill('助手新请求')
        await input.press('Enter')
        await expect.poll(() => sent.length).toBe(3)
        expect(sent[2]).toMatchObject({ assistant: true, continuing: false })
    },
)

test(
    'global routes update existing chats and projects without moving drafts, files or old provider overrides',
    {
        tag: [
            '@agent.chat',
            '@agent.sidebar',
            '@agent.composer',
            '@agent.model',
            '@agent.project',
            '@agent.provider',
            '@agent.engine',
        ],
    },
    async ({ page }) => {
        const b = {
            ...current,
            id: 'b',
            baseUrl: 'https://b.example/v1',
            credentialId: 'b-key',
            name: '第二站',
            model: 'model-b',
        }
        const project = { id: 'project', path: 'D:/project', serviceId: current.id }
        const messages: AgentMessage[] = []
        const tasks: SoloWorkInput[] = []

        let provider = current
        await page.exposeFunction(
            'providerRequest',
            (
                cmd: string,
                args: {
                    input: SoloWorkInput
                    request: AgentMessage
                    selection: ProviderSelection
                },
            ) => {
                if (cmd === 'list_agent_projects') return { projects: [project], services: [] }

                if (cmd === 'manage_agent_provider') provider = args.selection.id === b.id ? b : current
                if (cmd === 'open_agent_provider' || cmd === 'manage_agent_provider')
                    return {
                        editId: 'editor',
                        provider,
                        services: [service(current), service(b)],
                    }
                if (cmd === 'list_agent_chats')
                    return [
                        {
                            id: 'history',
                            title: '历史',
                            providerId: current.id,
                            revision: 1,
                            profile: { ...current },
                            updated: Date.now(),
                        },
                    ]
                if (cmd === 'read_agent_chat') return [{ id: 'one', question: '原站问题', answer: '原站记录' }]
                if (cmd === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
                if (cmd === 'send_agent_message') {
                    messages.push(args.request)
                    return '新回复'
                }
                if (cmd === 'start_agent_project_work') {
                    tasks.push(args.input)
                    return {
                        ...args.input,
                        id: 'turn',
                        directory: project.path,
                        service: b.name,
                        model: b.model,
                        status: 'completed',
                        steps: ['OK'],
                        edits: [],
                        checkResult: null,
                        approval: null,
                        expires: 0,
                        failure: null,
                    }
                }
            },
        )
        await openAgent(page, async () => installed)
        const chat = page.locator('.agent-chat')
        const input = chat.locator('textarea')
        await expect(chat.locator('.answer')).toHaveText('原站记录')
        await input.fill('保留在原站')
        await chat
            .locator('input[type=file]')
            .setInputFiles({ name: 'private.txt', mimeType: 'text/plain', buffer: Buffer.from('private draft') })
        await expect(chat.locator('.file')).toHaveCount(1)
        const services = await openServices(page)
        await services.getByRole('switch', { name: '启用供应商 第二站' }).click()
        await expect(services.getByRole('article', { name: b.name })).toContainText('正在使用')

        await switchMode(page, '对话')
        await expect(chat.locator('.choice')).toContainText('model-b')
        await expect(input).toHaveValue('')
        await expect(chat.locator('.file')).toHaveCount(0)
        await expect(chat).toContainText('之前的消息和附件仅在本机显示')
        expect(messages).toHaveLength(0)
        await input.fill('新问题')
        await input.press('Enter')
        await expect(chat.locator('.answer').last()).toHaveText('新回复')
        expect(messages[0]).toMatchObject({
            providerId: 'b',
            chatId: 'history',
            continuing: true,
            choice: { credentialId: 'b-key', model: 'model-b' },
            attachments: [],
        })
        expect(JSON.stringify(messages)).not.toMatch(/原站问题|private draft/)
        await switchMode(page, '开发')
        await expect(page.locator('.project-dock .choice')).toContainText('model-b')
        await page.getByLabel('任务说明').fill('检查代码')
        await page.getByLabel('任务说明').press('Enter')
        await expect.poll(() => tasks.length).toBe(1)
        expect(tasks[0]).toMatchObject({
            access: 'develop',
            choice: { providerId: 'b', model: 'model-b' },
        })
        await openServices(page)
        await services.getByRole('switch', { name: '启用供应商 测试站' }).click()
        await switchMode(page, '对话')
        await expect(input).toHaveValue('保留在原站')
        await expect(chat.locator('.file')).toHaveCount(1)
    },
)

async function openLibrary(page: Page, secondTitle = 'beta', extraIds: string[] = []) {
    await page.setViewportSize(compactViewport)
    const entries = ['alpha', 'beta', ...extraIds].map((id) => ({
        id,
        group: '',
        archived: false,
        version: 0,
        head: id,
        pinned: false,
        title: id === 'beta' ? secondTitle : id,
        providerId: current.id,
        revision: 1,
        updated: Date.now(),
        profile: { baseUrl: current.baseUrl, credentialId: current.credentialId, model: current.model },
    }))
    let finish!: () => void
    let delivered = false
    const changes: ChatChange[] = []
    await page.exposeFunction(
        'providerRequest',
        (command: string, args: { chatId: string; version: number; change: ChatChange }) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_chats') return entries
            if (command === 'read_agent_chat') {
                const answer = args.chatId === 'alpha' ? '段落\n\n'.repeat(80) : '其他会话'
                const turns = [{ id: 'first', question: args.chatId, answer }]
                if (args.chatId === 'alpha' && delivered)
                    turns.push({ id: 'second', question: '追问', answer: '后台完成' })
                return turns
            }
            if (command === 'manage_agent_chat') {
                const item = entries.find((item) => item.id === args.chatId)!
                expect(args.version).toBe(item.version)
                item.version++
                const change = args.change
                changes.push(change)
                if (change.action === 'delete') entries.splice(entries.indexOf(item), 1)
                else if (change.action === 'edit') Object.assign(item, { title: change.title, group: change.group })
                else if (change.action === 'pin' || change.action === 'unpin') item.pinned = change.action === 'pin'
                else item.archived = change.action === 'archive'
            }
            if (command === 'send_agent_message')
                return new Promise<string>((resolve) => {
                    finish = () => {
                        delivered = true
                        resolve('后台完成')
                    }
                })
        },
    )
    await openAgent(page, async () => installed)
    const chat = page.locator('.agent-chat')
    const input = chat.getByLabel('消息', { exact: true })
    const library = sectionMenu(page, '对话')
    await expect(chat.locator('.question')).toHaveText('alpha')
    return { chat, input, library, changes, finish: () => finish() }
}

for (const action of ['新对话', '搜索会话']) {
    test(
        'desktop Agent flyout starts ' + action + ' before the first preview returns',
        { tag: ['@shell', '@agent.sidebar'] },
        async ({ page }) => {
            let finish!: () => void
            const preview = new Promise<void>((resolve) => {
                finish = resolve
            })
            await page.exposeFunction('providerRequest', async (command: string) => {
                if (command === 'preview_agent_chats') {
                    await preview
                    return [{ id: 'old', title: '迟到的预览' }]
                }
                if (command === 'open_agent_provider') return catalog('editor', current)
                if (command === 'list_agent_chats')
                    return [{ id: 'latest', title: '正式记录', providerId: current.id, profile: current, updated: 1 }]
                if (command === 'read_agent_chat') return [{ id: 'first', question: '旧问题', answer: '回复' }]
            })
            await page.setViewportSize(minimumViewport)
            await startDesktop(page, async () => installed)
            const entry = page
                .getByRole('navigation', { name: '一级导航' })
                .getByRole('button', { name: 'Agent', exact: true })
            await entry.click()
            const menu = page.locator('.rail-flyout:popover-open')
            await expect(menu).toContainText('正在读取本机对话')
            await menu.locator('.agent-shortcuts').getByRole('button', { name: action, exact: true }).click()
            await expect(menu).toHaveCount(0)
            if (action === '搜索会话') {
                const dialog = page.getByRole('dialog', { name: '会话管理' })
                await expect(dialog.getByRole('searchbox')).toBeFocused()
                await expect(dialog).toContainText('正式记录')
                await page.keyboard.press('Escape')
            } else {
                await expect(page.locator('.agent-chat').getByLabel('消息', { exact: true })).toBeFocused()
                await expect(page.locator('.agent-chat .question')).toHaveCount(0)
            }
            finish()
            await entry.press('Enter')
            await expect(chatHistory(page)).toContainText('正式记录')
            await expect(chatHistory(page)).not.toContainText('迟到的预览')
        },
    )
}

test(
    'desktop Agent flyout previews history without opening an editor and shares projects and drafts',
    { tag: ['@shell', '@agent.sidebar', '@agent.chat'] },
    async ({ page }) => {
        const entries = Array.from({ length: 24 }, (_, i) => ({
            id: String(i),
            title: '本地会话 ' + i,
            providerId: current.id,
            profile: current,
            updated: 100 - i,
        }))
        const calls: string[] = []
        await page.exposeFunction('providerRequest', (command: string, args: { chatId: string }) => {
            calls.push(command)
            if (command === 'preview_agent_chats' || command === 'list_agent_chats') return entries
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'read_agent_chat') return [{ id: 'turn', question: '问题 ' + args.chatId, answer: '回答' }]
            if (command === 'list_agent_projects') return { projects: [{ id: 'p', path: 'D:/Aye' }], services: [] }
        })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.setViewportSize(minimumViewport)
        await startDesktop(page, async () => installed)
        const agent = page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: 'Agent', exact: true })
        const menu = page.locator('.rail-flyout:popover-open')
        await agent.hover()
        await expect(chatHistory(page).locator('.session-link')).toHaveCount(24)
        expect(calls).not.toContain('open_agent_provider')
        expect(calls).not.toContain('read_agent_chat')
        await expect(agent).not.toHaveAttribute('aria-current')
        await expect(menu.getByRole('button', { name: 'Agent 设置' })).toBeInViewport()
        expect(await chatHistory(page).evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
        await selectChat(page, '20')
        await expect(menu).toHaveCount(0)
        const chat = page.locator('.agent-chat')
        const input = chat.getByLabel('消息', { exact: true })
        await expect(chat.locator('.question')).toHaveText('问题 20')
        await input.fill('保留草稿')
        await agent.press('Enter')
        const selected = chatHistory(page).locator('[aria-current]')
        await expect(selected).toHaveAttribute('data-session-id', '20')
        await selected.press('Shift+F10')
        await expect(page.getByRole('menu')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(selected).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(agent).toBeFocused()
        await page.keyboard.press('Control+k')
        await expect(page.getByRole('dialog', { name: '会话管理' }).getByRole('searchbox')).toBeFocused()
        await page.keyboard.press('Escape')
        await agent.click()
        await switchMode(page, '开发')
        await expect(menu.getByRole('list', { name: '工程会话' })).toBeVisible()
        await menu.getByText('Aye', { exact: true }).click()
        await expect(menu).toHaveCount(0)
        await expect(page.getByRole('region', { name: '工程开发', exact: true })).toBeVisible()
        await page.setViewportSize(compactViewport)
        await switchMode(page, '对话')
        await expect(input).toHaveValue('保留草稿')
        await page.setViewportSize(minimumViewport)
        await expect(page.locator('.sidebar-toggle')).toHaveCount(0)
        await page.keyboard.press('Control+Shift+o')
        await expect(input).toBeFocused()
        await expect(input).toHaveValue('')
        expect(calls.filter((command) => command === 'open_agent_provider')).toHaveLength(1)
    },
)

test(
    'workspace headers select and fold, while chat selection, drafts and search stay independent',
    { tag: ['@agent.sidebar', '@agent.chat', '@agent.history'] },
    async ({ page }) => {
        const { input } = await openLibrary(page)
        await page.setViewportSize(compactViewport)
        const sidebar = agentSidebar(page)
        const current = sidebar.locator('[aria-current]')
        const title = (name: string) => sidebar.getByRole('button', { name, exact: true })
        const search = page.getByRole('button', { name: '搜索会话', exact: true })
        const fresh = page.locator('[aria-keyshortcuts="Control+Shift+O"]')
        await expect(page.locator('.agent-shortcuts h2')).toHaveText('工作区')
        const searchBox = (await search.boundingBox())!
        const freshBox = (await fresh.boundingBox())!
        expect(freshBox.y).toBeCloseTo(searchBox.y, 0)
        expect(freshBox.x).toBeGreaterThan(searchBox.x)
        await expect(current).toHaveAttribute('data-session-id', 'alpha')
        await input.fill('保留草稿')
        await switchMode(page, '开发')
        await expect(title('对话')).toHaveCount(0)
        await switchMode(page, '工作台')
        await expect(title('工程开发')).toBeVisible()
        await switchMode(page, '对话')
        await title('对话').click()
        await expect(current).toHaveCount(0)
        await expect(input).toHaveValue('保留草稿')
        await search.click()
        const dialog = page.getByRole('dialog', { name: '会话管理' })
        await dialog.getByRole('button', { name: /^beta/ }).click()
        await expect(title('对话')).toHaveAttribute('aria-expanded', 'true')
        await expect(current).toHaveAttribute('data-session-id', 'beta')
        await expect(title('工程开发')).toHaveCount(0)
        await expect(current.locator('.session-check')).toBeVisible()
        await expect(chatHistory(page).locator('.session-check')).toHaveCount(1)
        await expect(current).toHaveText('beta')
        await selectChat(page, 'alpha')
        await expect(input).toHaveValue('保留草稿')
        await title('对话').click()
        await fresh.press('Enter')
        await expect(input).toBeFocused()
        await expect(title('对话')).toHaveAttribute('aria-expanded', 'true')
        await expect(current).toHaveCount(0)
        await input.fill('还没发出的新对话')
        await expect(current).toContainText('草稿')
        await openServices(page)
        await expect(chatHistory(page).locator('[aria-current]')).toHaveCount(0)
        await selectChat(page, '')
        await expect(input).toBeVisible()
        await expect(input).toHaveValue('还没发出的新对话')
        await expect(current).toHaveCount(1)
    },
)

test(
    'sidebar chat menus use the clicked session, preserve keyboard focus and confirm deletion',
    { tag: ['@agent.sidebar', '@agent.chat', '@agent.history'] },
    async ({ page }) => {
        const title = '一段很长的对话名称'.repeat(12)
        const { changes } = await openLibrary(page, title)
        const list = agentSidebar(page).getByRole('list', { name: '历史对话' })
        const alpha = list.getByRole('button', { name: 'alpha', exact: true })
        const beta = list.getByRole('button', { name: title, exact: true })
        await expect(beta).toHaveAttribute('title', title)
        const text = beta.locator('.session-title')
        expect(
            await text.evaluate(
                (el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
            ),
        ).toBe(true)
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
        expect(changes.map((item) => item.action)).toEqual(['pin', 'unpin', 'archive', 'delete'])
    },
)

async function expectTranscriptAlignment(log: Locator, message: Locator, composer: Locator) {
    const edge = await log.evaluate((el) => {
        const panel = el.closest('.workspace-page-content')!
        return {
            gap: panel.getBoundingClientRect().right - el.getBoundingClientRect().right,
            overflow: el.scrollWidth - el.clientWidth,
        }
    })
    expect(Math.abs(edge.gap)).toBeLessThan(1)
    expect(edge.overflow).toBe(0)
    const body = await message.boundingBox()
    const dock = await composer.boundingBox()
    expect(body!.x).toBeCloseTo(dock!.x, 0)
    expect(body!.width).toBeCloseTo(dock!.width, 0)
}

test(
    'the transcript is the only page scroll area and uses a narrow scrollbar without arrows',
    { tag: ['@agent.layout', '@agent.chat', '@agent.composer'] },
    async ({ page }, info) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const { chat, input } = await openLibrary(page)
        const pageRegion = page.getByRole('main').getByRole('region', { name: '对话', exact: true }).first()
        const log = chat.getByRole('log')
        const composer = chat.locator('.chat-composer')
        const heading = page.locator('.agent-toolbar').getByRole('heading', { name: 'alpha', exact: true })
        const documentOverflow = () =>
            page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)

        for (const [width, height] of [
            [minimumViewport.width, minimumViewport.height],
            [1200, 760],
            [1280, 900],
            [1920, 1080],
        ]) {
            await page.setViewportSize({ width, height })
            await expect.poll(() => log.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100)
            await expect.poll(() => pageRegion.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
            await expect.poll(documentOverflow).toBe(0)
            expect(
                await log.evaluate((el) => ({
                    width: getComputedStyle(el, '::-webkit-scrollbar').width,
                    buttons: getComputedStyle(el, '::-webkit-scrollbar-button').display,
                    style: getComputedStyle(el).scrollbarWidth,
                })),
            ).toEqual({ width: '6px', buttons: 'none', style: 'auto' })

            await expectTranscriptAlignment(log, log.locator('.turn').first(), composer)
            await page.screenshot({ path: info.outputPath('scroll-' + width + '.png') })
            const headerBox = await heading.boundingBox()
            const composerBox = await composer.boundingBox()
            await log.press('Home')
            await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(0)
            // The return-to-latest control occupies space above the composer at the same bottom edge.
            expect(await heading.boundingBox()).toEqual(headerBox)
            expect(await composer.boundingBox()).toEqual(composerBox)
            await log.hover()
            await page.mouse.wheel(0, 300)
            await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
            await expect(log).toBeFocused()
            expect(await pageRegion.evaluate((el) => el.scrollTop)).toBe(0)
        }

        await page.setViewportSize(minimumViewport)
        await input.fill('较长的草稿\n'.repeat(30))
        const options = chat.locator('.choice')
        await expect(options).toBeInViewport()
        await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeInViewport()
        await expect.poll(() => pageRegion.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
        expect(await log.evaluate((el) => el.clientHeight)).toBeGreaterThan(0)
        await expect.poll(documentOverflow).toBe(0)
        await options.press('Enter')
        await page.keyboard.press('Escape')
        await expect(options).toBeFocused()

        const files = Array.from({ length: 4 }, (_, index) => ({
            name: `${index}-${'long-filename-'.repeat(10)}.txt`,
            mimeType: 'text/plain',
            buffer: Buffer.from('attachment'),
        }))
        await chat.locator('input[type="file"]').setInputFiles(files)
        await expect(chat.locator('.file')).toHaveCount(4)
        const removeButtons = chat.locator('.file').getByRole('button')
        await removeButtons.nth(2).press('Tab')
        await expect(removeButtons.last()).toBeFocused()
        await expect(removeButtons.last()).toBeInViewport()
        await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeInViewport()
        await expect.poll(() => pageRegion.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
        await expect.poll(documentOverflow).toBe(0)
    },
)

test(
    'chat library searches, groups, archives and confirms deletion in a centered dialog',
    { tag: ['@agent.sidebar', '@agent.chat', '@agent.history'] },
    async ({ page }) => {
        const { chat, input, changes } = await openLibrary(page)
        await input.fill('草稿正文')
        await chooseSectionAction(page, '对话', '会话管理')
        await page.setViewportSize(minimumViewport)
        const dialog = page.getByRole('dialog', { name: '会话管理' })
        await expect(dialog).toBeInViewport()
        await expect(dialog.getByRole('searchbox')).toBeFocused()
        await expect(dialog.getByRole('combobox', { name: '分组' })).toHaveCount(0)
        const box = (await dialog.boundingBox())!
        expect(box.x + box.width / 2).toBeCloseTo(minimumViewport.width / 2, 0)
        expect(box.y + box.height / 2).toBeCloseTo(minimumViewport.height / 2, 0)
        expect(box.height).toBeLessThan(400)
        await dialog.getByRole('searchbox').fill('ALPHA')
        await expect(dialog.locator('.entry')).toHaveCount(1)
        await expect(dialog).toContainText('草稿')
        await dialog.getByRole('button', { name: '编辑' }).click()
        await expect(dialog.getByLabel('会话标题')).toBeFocused()
        await dialog.getByLabel('会话标题').fill('方案整理')
        await dialog.locator('form').getByLabel('分组').fill('收件箱')
        await dialog.getByRole('button', { name: '保存' }).click()
        await dialog.getByRole('searchbox').fill('')
        await dialog.getByLabel('分组').selectOption('收件箱')
        await expect(dialog.locator('.entry')).toHaveCount(1)
        await dialog.getByRole('button', { name: '归档', exact: true }).click()
        await expect(dialog).toContainText('没有匹配的会话')
        await dialog.getByText('已归档', { exact: true }).click()
        await dialog.getByRole('button', { name: '恢复' }).click()
        await dialog.getByText('最近对话', { exact: true }).click()
        await dialog.getByRole('button', { name: '删除对话' }).click()
        const confirm = page.getByRole('dialog', { name: '删除对话' })
        await expect(confirm).toContainText('全部历史分支')
        await confirm.getByRole('button', { name: '取消' }).click()
        await expect(dialog).toContainText('方案整理')
        await dialog.getByRole('button', { name: '删除对话' }).click()
        await confirm.getByRole('button', { name: '确认删除' }).click()
        await expect(dialog).not.toContainText('方案整理')
        await page.keyboard.press('Escape')
        await expect(page.getByRole('button', { name: 'Agent', exact: true })).toBeFocused()
        expect(changes.map((c) => c.action)).toEqual(['edit', 'archive', 'restore', 'delete'])
        await expect(input).toHaveValue('')
        await expect(chat.getByRole('log')).toBeHidden()
    },
)

test(
    'chat library scrolls results independently and keeps search in place while filtering',
    { tag: ['@agent.chat', '@agent.sidebar', '@agent.history'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'sodium'))
        const title = '项目内的长会话标题'.repeat(12)
        await openLibrary(
            page,
            title,
            Array.from({ length: 30 }, (_, i) => 'history-' + i),
        )
        const history = chatHistory(page)
        const settings = agentSidebar(page).getByRole('list', { name: '设置' })
        await expect(settings).toBeInViewport()
        const beforeScroll = await settings.boundingBox()
        await history.evaluate((list) => {
            list.scrollTop = list.scrollHeight
        })
        expect(await history.evaluate((list) => list.scrollTop)).toBeGreaterThan(0)
        await expect(history.getByText('history-29')).toBeInViewport()
        expect(await settings.boundingBox()).toEqual(beforeScroll)
        await page.keyboard.press('Control+k')
        const dialog = page.getByRole('dialog', { name: '会话管理' })
        const search = dialog.getByRole('searchbox')
        await expect(search).toBeFocused()
        const position = await search.boundingBox()
        const list = dialog.locator('.results')
        expect(
            await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth === el.clientWidth),
        ).toBe(true)
        await expect(dialog.getByTitle(title)).toBeInViewport()
        await expect(
            dialog.getByRole('region', { name: title }).getByRole('button', { name: '归档', exact: true }),
        ).toBeInViewport()
        await list.evaluate((el) => {
            el.scrollTop = el.scrollHeight
        })
        await expect(list.locator('.entry').last()).toBeInViewport()
        await expect(search).toBeInViewport()
        await search.fill('history-29')
        await expect(list.locator('.entry')).toHaveCount(1)
        expect(await search.boundingBox()).toEqual(position)
        await search.fill('')
        await expect(list.locator('.entry').first()).toBeInViewport()
    },
)

test(
    'sidebar chat sessions restore scroll, drafts and unread state without losing focus',
    { tag: ['@agent.sidebar', '@agent.chat', '@agent.history'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const { chat, input, library, finish } = await openLibrary(page)
        const sessions = page
            .getByRole('navigation', { name: 'Agent 二级导航' })
            .getByRole('list', { name: '历史对话' })
        const alpha = sessions.locator('[data-session-id=alpha]')
        const beta = sessions.locator('[data-session-id=beta]')
        const log = chat.getByRole('log')
        await log.evaluate((el) => {
            el.scrollTop = 126
            el.dispatchEvent(new Event('scroll'))
        })
        await expect(chat.getByRole('button', { name: '回到最新消息' })).toBeVisible()
        await input.fill('已存草稿')
        await beta.press('Enter')
        await expect(beta).toHaveAttribute('aria-current', 'true')
        await expect(beta).toBeFocused()
        await expect(chat.locator('.answer')).toHaveText('其他会话')
        await alpha.press('Enter')
        await expect(input).toHaveValue('已存草稿')
        await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBe(126)
        await input.fill('追问')
        await input.press('Enter')
        await expect(chat.getByRole('button', { name: '停止生成' })).toBeEnabled()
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
        await expect(page.locator('.agent-toolbar').getByRole('heading', { name: 'alpha', exact: true })).toBeVisible()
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
    },
)

test(
    'chat Markdown keeps remote images inert and copies code and the complete answer',
    { tag: ['@agent.chat', '@shared.markdown'] },
    async ({ page }) => {
        await page.addInitScript(() =>
            localStorage.setItem(
                'aye.settings.appearance',
                JSON.stringify({
                    version: 1,
                    options: { size: 18, font: 'serif', leading: 2 },
                }),
            ),
        )
        await page.addInitScript(() =>
            Object.defineProperty(navigator, 'clipboard', {
                value: { writeText: async (text: string) => Reflect.set(window, 'copied', text) },
            }),
        )
        const { panel, input } = await openChat(page)
        await input.fill('例子')
        await input.press('Enter')
        await expect(panel.getByRole('button', { name: '停止生成' })).toBeEnabled()
        const reply =
            '## 示例\n\n~~~js\nconst value = 1\n~~~\n\n![示意图](https://invalid.example/a.png)\n\n<b>文字</b> [文档](https://docs.example/)\n\n- [x] 记录\n\n> **重点** 和 `[ ]`'
        await page.evaluate((text) => Reflect.get(window, 'chat').resolve(text), reply)
        await expect(panel.locator('.answer h2')).toHaveText('示例')
        await expect(panel.locator('.answer li')).toHaveText('记录')
        await expect(panel.locator('.answer').getByRole('img', { name: '已完成' })).toHaveCount(1)
        await expect(panel.locator('.answer blockquote strong')).not.toHaveCSS('background-image', 'none')
        await expect(panel.locator('.answer blockquote code')).toHaveText('[ ]')
        await expect(panel.locator('.answer h2')).toHaveCSS('font-size', '25px')
        await expect(panel.locator('.answer p').first()).toHaveCSS('font-size', '19px')
        await expect(panel.locator('.answer p').first()).toHaveCSS('line-height', '38px')
        await expect(panel.locator('.answer p').first()).toHaveCSS('font-family', /SimSun/)
        await expect(panel.locator('.answer pre')).toHaveCSS('font-family', /Consolas.*Zhijian Rounded SC/)
        await expect(panel.locator('.answer img,.answer b')).toHaveCount(0)
        await panel.getByRole('link', { name: '文档' }).click()
        expect(await page.evaluate(() => Reflect.get(window, 'openedLink'))).toBe('https://docs.example/')
        await panel.getByRole('button', { name: '复制代码' }).click()
        await expect.poll(() => page.evaluate(() => Reflect.get(window, 'copied'))).toContain('const value = 1')
        const replyArea = panel.locator('.reply').first()
        await expect(panel.getByText('本轮详情')).toHaveCount(0)
        await replyArea.press('Shift+F10')
        await page.getByRole('menuitem', { name: '复制回复' }).click()
        await expect.poll(() => page.evaluate(() => Reflect.get(window, 'copied'))).toBe(reply)
        await replyArea.press('Shift+F10')
        await page.getByRole('menuitem', { name: '再次提问' }).click()
        await expect(input).toHaveValue('例子')
        await replyArea.press('Shift+F10')
        await page.getByRole('menuitem', { name: '引用', exact: true }).click()
        await expect(input).toHaveValue('例子\n\n> ' + reply + '\n\n')
        await expect(input).toBeFocused()
        expect(await page.evaluate(() => Reflect.get(window, 'chat').requests.length)).toBe(1)
    },
)

test(
    'chat attachments bind image checks to the current model and provider',
    { tag: ['@agent.composer', '@agent.chat', '@agent.model', '@agent.provider'] },
    async ({ page }) => {
        const requests: AgentMessage[] = []
        const checks: object[] = []
        const b = service({ ...current, id: 'b', name: '第二站', baseUrl: 'https://b.example/v1' })
        await page.exposeFunction(
            'providerRequest',
            (command: string, args: { request: AgentMessage; image: boolean }) => {
                if (command === 'list_agent_projects') return { projects: [], services: [] }
                if (command === 'open_agent_provider')
                    return {
                        editId: 'editor',
                        provider: current,
                        services: [service({ ...current, models: ['another-model'] }), b],
                    }
                if (command === 'manage_agent_provider')
                    return { editId: 'editor', provider: b, services: [service(current), b] }
                if (command === 'test_agent_provider') {
                    checks.push(args)
                    return 12
                }
                if (command === 'send_agent_message') {
                    requests.push(args.request)
                    return '回答'
                }
            },
        )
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
        await upload.setInputFiles([
            { name: 'sample.md', mimeType: 'text/plain', buffer: Buffer.from('只给当前站') },
            { name: 'swatch.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
        ])
        await expect(chat.locator('.file')).toHaveCount(2)
        await expect(send).toBeDisabled()
        await testImage.click()
        await expect(send).toBeEnabled()
        expect(checks[0]).toMatchObject({ image: true, credentialId: current.credentialId })
        expect(JSON.stringify(checks)).not.toMatch(/swatch|只给当前站/)
        await chat.locator('.choice').click()
        await page.locator('.choice-panel:visible .model').click()
        await page.getByRole('menuitemradio', { name: 'another-model' }).click()
        await expect(send).toBeDisabled()
        await testImage.click()
        await send.click()
        await expect(chat.locator('.answer')).toHaveText('回答')
        expect(requests[0].attachments?.map((item) => item.name)).toEqual(['sample.md', 'swatch.png'])
        await chat.locator('.choice').click()
        await page.locator('.choice-panel:visible .model').click()
        await page.getByRole('menuitemradio', { name: 'test-model' }).click()
        await input.fill('只追问文字')
        await expect(testImage).toHaveCount(0)

        await expect(send).toBeEnabled()
        const providers = await openServices(page)
        await providers.getByRole('switch', { name: '启用供应商 第二站' }).click()
        await switchMode(page, '对话')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(chat.locator('.file')).toHaveCount(0)
        expect(requests).toHaveLength(1)
    },
)

test(
    'chat and project selectors keep independent drafts and bind the chosen route and permission to each turn',
    {
        tag: [
            '@agent.composer',
            '@agent.project',
            '@agent.chat',
            '@agent.model',
            '@agent.permission',
            '@agent.provider',
        ],
    },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const provider = { ...current, models: ['reader'], modelSettings: { reader: { effort: 'low' as const } } }
        const project = { id: 'one', path: 'D:/工程', serviceId: null }
        const history: ProjectWork[] = []
        const messages: SoloWorkInput[] = []
        await page.exposeFunction('providerRequest', (command: string, args: { input: SoloWorkInput }) => {
            if (command === 'open_agent_provider') return catalog('editor', provider)
            if (command === 'list_agent_projects') return { projects: [project], services: [provider] }
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (command === 'list_agent_project_files')
                return ['src/main.ts', 'docs/main.ts', 'components/Task.vue'].map((path) => ({ path, size: 50 }))
            if (command === 'list_agent_project_work') return history
            if (command === 'start_agent_project_work') {
                messages.push(args.input)
                const receipt: ProjectWork = {
                    ...args.input,
                    id: 'work-' + messages.length,
                    directory: project.path,
                    service: provider.name,
                    model: args.input.choice!.model,
                    steps: ['检查完成'],
                    edits: [],
                    status: 'completed',
                    approval: null,
                    expires: 0,
                    failure: null,
                    checkResult: null,
                }
                history.unshift(receipt)
                return receipt
            }
        })
        await openAgent(page, async () => installed)
        const modes = page.getByRole('radiogroup', { name: '工作模式' })
        const chat = page.locator('.agent-chat')
        const model = chat.getByRole('button', { name: /切换模型/ })
        const radio = (name: string) => page.getByRole('menuitemradio', { name: new RegExp('^' + name) })
        await model.press('Enter')
        await expect(page.getByRole('slider', { name: '推理强度' })).toBeFocused()
        await page.locator('.choice-panel:visible .model').press('Enter')
        await radio('reader').press('Enter')
        await expect(model).toBeFocused()
        await expect(chat.getByRole('button', { name: '切换推理 · 低' })).toBeVisible()
        await chat.getByRole('button', { name: '帮我写作' }).click()
        const chatDraft = chat.getByRole('textbox', { name: '消息', exact: true })
        await expect(chatDraft).toBeFocused()
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        const objective = panel.getByLabel('任务说明')
        await objective.fill('检查 main.ts')
        await expect(panel.locator('.file-tags button')).toHaveCount(0)
        await objective.press('End')
        await page.keyboard.type(' @')
        const picker = page.getByRole('dialog', { name: '添加项目文件' })
        await expect(picker.getByRole('searchbox')).toBeFocused()
        await picker.getByRole('searchbox').fill('src/')
        await picker.getByRole('button', { name: 'src/main.ts' }).click()
        await picker.getByRole('button', { name: '完成选择 · 1' }).click()
        await expect(panel.locator('.file-tags button')).toHaveText('src/main.ts')
        await panel.getByRole('button', { name: '切换模型 · test-model' }).click()
        await panel.locator('.choice-panel .model').click()
        await radio('reader').click()
        await panel.getByRole('button', { name: '切换推理 · 低' }).click()
        const strength = page.getByRole('slider', { name: '推理强度' })
        await strength.press('End')
        await expect(strength).toHaveAttribute('aria-valuetext', '极高')
        await page.getByRole('button', { name: '恢复当前模型的默认推理强度' }).click()
        await expect(strength).toHaveAttribute('aria-valuetext', '低')
        await strength.press('ArrowRight')
        await strength.press('ArrowRight')
        await strength.press('Escape')
        await expect(panel.locator('.chat-composer .work-directory')).toBeVisible()
        await expect(panel.locator('.chat-composer .permission')).toBeVisible()
        await panel.getByRole('button', { name: '完全访问' }).click()
        await radio('Agent 决定').click()
        await switchMode(page, '工作台')
        await expect(chatDraft).toHaveValue('')
        await modes.getByText('对话').click()
        await expect(chatDraft).toHaveValue('帮我起草一份')
        await expect(chat.getByRole('button', { name: '切换推理 · 低' })).toBeVisible()
        await switchMode(page, '开发')
        await expect(objective).toHaveValue('检查 main.ts ')
        await expect(panel.getByRole('button', { name: 'Agent 决定' })).toBeVisible()
        await panel.getByRole('button', { name: '生成修改计划' }).click()
        await expect(panel.getByText('检查完成')).toBeVisible()
        expect(messages[0]).toMatchObject({
            access: 'develop',
            permission: 'agent',
            paths: ['src/main.ts'],
            check: { type: 'written' },
            choice: { providerId: provider.id, version: 1, model: 'reader', effort: 'high' },
        })
        await panel.getByRole('button', { name: 'Agent 决定' }).click()
        await radio('项目内自动').click()
        await objective.fill('不要发送 src/main.ts，只查看 Task.vue')
        await expect(panel.locator('.file-tags button')).toHaveCount(0)
        const suggestions = panel.locator('.suggestions')
        await suggestions.getByText('src/main.ts').click()
        await panel.locator('.file-tags').getByText('src/main.ts').click()
        await suggestions.getByText('components/Task.vue').click()
        await expect(panel.locator('.file-tags button')).toHaveText('components/Task.vue')
        await objective.press('Enter')
        await expect(panel.locator('.work-receipt')).toHaveCount(2)
        expect(messages[1]).toMatchObject({
            permission: 'full',
            parentId: 'work-1',
            paths: ['components/Task.vue'],
        })
        await expect(agentSidebar(page).locator('.project-links .session-row')).toHaveCount(1)
        await expect(agentSidebar(page).locator('[aria-current]')).toHaveAttribute('data-session-id', 'work-2')
        await expect(agentSidebar(page).locator('.project-links .session-check')).toBeVisible()
        await expect(agentSidebar(page).locator('.project-links .agent-branch')).toHaveCSS(
            'border-inline-start-width',
            '1px',
        )
        await agentSidebar(page).getByRole('button', { name: '工程', exact: true }).click()
        await expect(agentSidebar(page).locator('[aria-current]')).toHaveCount(0)
        await expect(panel.getByRole('button', { name: '完全访问' })).toBeVisible()
        await expect(panel.getByRole('button', { name: /检查 main.ts/ })).toHaveCount(0)
        await agentSidebar(page)
            .getByRole('button', { name: /^检查 main.ts/ })
            .click()
        await expect(panel.locator('.work-receipt')).toHaveCount(2)
        expect(await panel.evaluate((el) => el.clientWidth >= el.scrollWidth)).toBe(true)
        await page.keyboard.press('Control+k')
        const search = page.getByRole('dialog', { name: '会话管理' })
        await expect(search.getByRole('searchbox')).toBeFocused()
        await search.getByRole('searchbox').fill('工程')
        await expect(search.getByRole('button', { name: /检查 main.ts/ })).toBeVisible()
        await search.getByRole('searchbox').press('Escape')
        await expect(search.getByRole('searchbox')).toHaveValue('')
        await page.keyboard.press('Escape')
        await expect(search).toBeHidden()
        await agentSidebar(page).getByRole('button', { name: '折叠工程', exact: true }).click()
        const development = agentSidebar(page).getByRole('button', { name: '工程开发', exact: true })
        await development.click()
        await development.click()
        await expect(agentSidebar(page).getByRole('button', { name: '展开工程', exact: true })).toBeVisible()
        await development.click()
        await switchMode(page, '对话')
        await page.keyboard.press('Control+k')
        await search.getByRole('button', { name: /检查 main.ts/ }).click()
        await expect(agentSidebar(page).locator('[aria-current]')).toHaveAttribute('data-session-id', 'work-2')
        await expect(agentSidebar(page).locator('[aria-current]')).toBeVisible()
        await page.keyboard.press('Control+Shift+o')
        await expect(objective).toBeFocused()
        await expect(objective).toHaveValue('')
        expect(messages).toHaveLength(2)
    },
)

test(
    'rapid project switches serialize Git scans, skip stale choices and refresh on return',
    { tag: ['@agent.project', '@agent.sidebar'] },
    async ({ page }) => {
        const projects = ['A', 'B', 'C'].map((id) => ({ id, path: 'D:/工程 ' + id, serviceId: null }))
        const scans: string[] = []
        let finish!: () => void
        const first = new Promise<void>((resolve) => {
            finish = resolve
        })
        let branch = 'current'
        await page.exposeFunction('providerRequest', async (command: string, args: { projectId: string }) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_projects') return { projects, services: [] }
            if (command === 'list_agent_project_work' || command === 'list_agent_project_files') return []
            if (command === 'read_agent_project') {
                scans.push(args.projectId)
                if (args.projectId === 'A') await first
                return { state: 'changes', branch: args.projectId + '-' + branch, changes: [], truncated: false }
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        await expect.poll(() => scans).toEqual(['A'])
        const intro = page.locator('.project-intro')
        for (const id of ['B', 'C']) {
            await agentSidebar(page)
                .getByRole('button', { name: '新增工程任务 · 工程 ' + id })
                .press('Enter')
            await expect(intro).toContainText('工程 ' + id)
        }
        expect(scans).toEqual(['A'])
        finish()
        await expect(intro).toContainText('C-current')
        expect(scans).toEqual(['A', 'C'])
        await switchMode(page, '对话')
        branch = 'updated'
        await switchMode(page, '开发')
        await expect(intro).toContainText('C-updated')
    },
)

test(
    'project development opens directly, reports read lines and keeps drafts under narrow and wide reviews',
    { tag: ['@agent.project', '@agent.composer', '@agent.tools', '@agent.layout'] },
    async ({ page }, info) => {
        const project = { id: 'demo', path: 'D:/Aye', serviceId: null }
        const history: ProjectWork[] = []
        await page.exposeFunction('providerRequest', (command: string, args: { input: SoloWorkInput }) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_projects') return { projects: [project], services: [current] }
            if (command === 'read_agent_project')
                return {
                    state: 'changes',
                    branch: history.length ? 'sample-after' : 'sample-main',
                    changes: [],
                    truncated: false,
                }
            if (command === 'list_agent_project_work') return history
            if (command === 'start_agent_project_work') {
                const work: ProjectWork = {
                    ...args.input,
                    id: 'scope-turn',
                    directory: project.path,
                    service: current.name,
                    model: current.model,
                    activity: [{ tool: 'read', references: ['src/task.ts:42-44'] }],
                    steps: ['先保存，再更新视图。'],
                    edits: [],
                    status: 'completed',
                    approval: null,
                    expires: 0,
                    failure: null,
                    checkResult: null,
                }
                history.push(work)
                return work
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        await page.setViewportSize(minimumViewport)
        const panel = page.locator('.project-work')
        await expect(panel.getByText(/sample-main/)).toBeVisible()
        await expect(panel.getByRole('button', { name: '开发功能' })).toHaveCount(0)
        const input = panel.getByLabel('任务说明')
        await panel.getByRole('button', { name: '完全访问', exact: true }).click()
        await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
        await panel.getByRole('button', { name: '审查变更' }).press('Enter')
        await expect(input).toBeFocused()
        await expect(input).toHaveValue(/未提交的改动/)
        await expect(panel.getByRole('button', { name: '请求批准' })).toBeEnabled()
        await expect(panel.locator('.project-dock')).not.toContainText(/发送至|本轮禁止写入|只读分析/, {
            useInnerText: true,
        })
        expect(history).toHaveLength(0)
        await input.fill('检查保存逻辑')
        await input.press('Enter')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(panel.getByText('src/task.ts:42-44')).toBeVisible()
        expect(history[0]).toMatchObject({
            objective: '检查保存逻辑',
            access: 'develop',
            paths: [],
            check: { type: 'written' },
        })
        expect(history[0].permission).toBe('ask')
        await expect(panel.getByRole('button', { name: '请求批准' })).toBeVisible()
        const projectArea = page.locator('.project-area')
        await projectArea.evaluate((element) => {
            element.style.maxInlineSize = '720px'
        })
        await expect(projectArea).toContainClass('compact')
        await input.fill('下一轮草稿')
        const log = panel.getByRole('button', { name: '运行记录' })
        await log.click()
        const review = page.locator('.review')
        await expect(review.getByText('src/task.ts:42-44')).toBeVisible()
        await expect(input).toBeHidden()
        await page.keyboard.press('Escape')
        await expect(log).toBeFocused()
        await expect(input).toHaveValue('下一轮草稿')
        await projectArea.evaluate((element) => {
            element.style.removeProperty('max-inline-size')
        })
        await page.setViewportSize({ width: 1440, height: 900 })
        await log.click()
        await expect(review).toBeInViewport()
        await expect(input).toBeInViewport()
        const transcript = await panel.locator('.work-transcript').boundingBox()
        const sidebar = await review.boundingBox()
        expect(transcript!.x + transcript!.width).toBeCloseTo(sidebar!.x, 0)
        await page.screenshot({ path: info.outputPath('review-wide.png') })
        await page.keyboard.press('Escape')
        await expect(log).toBeFocused()
        await page.locator('.crumb button').click()
        await expect(panel.locator('.project-intro')).toContainText('sample-after')
    },
)

test(
    'project search retrieves older turns independently of the first summary page',
    { tag: ['@agent.sidebar', '@agent.history', '@agent.project'] },
    async ({ page }) => {
        const project = { id: 'old', path: 'D:/Demo', serviceId: null }
        const summary = {
            id: 'end',
            rootId: '0',
            projectId: project.id,
            directory: project.path,
            objective: '起始标题',
            status: 'completed',
        }
        const turns = Array.from({ length: 100 }, (_, index) => ({
            ...summary,
            id: index === 99 ? 'end' : String(index),
            parentId: index ? String(index - 1) : undefined,
            objective: index ? '历史第' + (index + 1) + '轮' : summary.objective,
            paths: [],
            edits: [],
            steps: ['回复' + index],
            service: current.name,
            model: current.model,
            check: { type: 'written' },
        }))
        await page.exposeFunction(
            'providerRequest',
            (command: string, args: { query: { search?: string; selected?: string } }) => {
                if (command === 'open_agent_provider') return catalog('editor', current)
                if (command === 'list_agent_projects') return { projects: [project], services: [current] }
                if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
                if (command === 'list_agent_project_work') {
                    const hit = args.query.search === '历史第53轮' || args.query.selected === 'end'
                    return { sessions: hit ? [summary] : [], thread: args.query.selected ? turns : [], more: [] }
                }
            },
        )
        await openAgent(page, async () => installed)
        await expect(page.locator('.agent-chat textarea')).toBeEditable()
        await page.keyboard.press('Control+k')
        const dialog = page.getByRole('dialog', { name: '会话管理' })
        await dialog.getByRole('radiogroup').getByText('项目').click()
        await dialog.getByRole('searchbox').fill('历史第53轮')
        await dialog.getByRole('button', { name: /起始标题/ }).click()
        await expect(page.locator('.work-receipt')).toHaveCount(100)
        await expectTranscriptAlignment(
            page.locator('.work-transcript'),
            page.locator('.work-receipt').last(),
            page.locator('.project-dock'),
        )
        await expect(page.locator('.work-receipt').last()).toBeInViewport()
        await expect(agentSidebar(page).locator('[aria-current]')).toContainText('起始标题')
    },
)

for (const theme of ['default', 'carbon']) {
    test(
        'native OpenCode streams real tool events, keeps the next turn native and resets new work · ' + theme,
        {
            tag: [
                '@agent.project',
                '@agent.composer',
                '@agent.permission',
                '@agent.tools',
                '@shared.markdown',
                '@agent.memory',
                '@agent.extensions',
            ],
        },
        async ({ page }, info) => {
            if (theme === 'carbon') await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
            const project = { id: 'one', path: 'D:/工程/购物车', serviceId: null }
            const tasks: ProjectWork[] = []
            let grant: SoloWorkInput['memory']
            await page.exposeFunction('providerRequest', (cmd: string, args: { input: SoloWorkInput }) => {
                if (cmd === 'agent_extensions')
                    return [
                        externalDemo,
                        { kind: 'skill', name: '检查代码', instructions: '先测试', enabled: true, revision: 'code' },
                    ]
                if (cmd === 'agent_memory')
                    return [
                        { revision: 'personal', enabled: true, text: '个人偏好', projectId: null },
                        {
                            revision: 'other',
                            enabled: true,
                            text: '另一个项目',
                            projectId: 'two',
                            directory: 'C:/购物车',
                        },
                        {
                            revision: 'one',
                            enabled: true,
                            text: '先运行测试',
                            projectId: 'one',
                            directory: project.path,
                        },
                    ]
                if (cmd === 'open_agent_provider') return catalog('editor', current)
                if (cmd === 'list_agent_projects') return { projects: [project], services: [current] }
                if (cmd === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
                if (cmd === 'list_agent_project_files') return []
                if (cmd === 'list_agent_project_work') return tasks
                if (cmd === 'start_agent_project_work') {
                    grant = args.input.memory
                    const task: ProjectWork = {
                        ...args.input,
                        id: String(tasks.length + 1),
                        directory: project.path,
                        service: current.name,
                        model: current.model,
                        status: 'planning',
                        steps: [],
                        edits: [],
                        approval: null,
                        expires: 0,
                        failure: null,
                        checkResult: null,
                    }
                    tasks.push(task)
                    return task
                }
            })
            await openAgent(page, async () => installed)
            await switchMode(page, '开发')
            const panel = page.locator('.project-work')
            const field = panel.getByLabel('任务说明')
            const full = panel.getByRole('button', { name: '完全访问', exact: true })
            await expect(full).toBeEnabled()
            await expect(panel.locator('.project-intro')).not.toContainText('0 项改动')
            await expect(panel.locator('.agent-ideas button')).toHaveText(['了解项目', '审查变更'])
            for (const width of [1280, 1200, 1000]) {
                await page.setViewportSize({ width, height: width === 1280 ? 900 : width === 1200 ? 760 : 640 })
                await expect(field).toBeInViewport()
                await expect(panel.getByRole('button', { name: '审查变更' })).toBeInViewport()
                expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
                await page.screenshot({ path: info.outputPath('hub-' + width + '-' + theme + '.png') })
            }
            await page.setViewportSize({ width: 1280, height: 900 })
            await full.click()
            await expect(page.getByRole('menuitemradio', { name: /^完全访问/ })).toHaveAttribute('aria-checked', 'true')
            await expect(page.getByRole('menuitemradio', { name: /^项目内自动/ })).toBeVisible()
            await page.keyboard.press('Escape')
            await panel.getByRole('button', { name: '了解项目' }).click()
            await expect(field).toHaveValue(/项目用途/)
            await expect(field).toBeFocused()
            await expect(full).toBeEnabled()
            await expect(panel.locator('.file-tags,.overview')).toHaveCount(0)
            expect(tasks).toHaveLength(0)
            await page.screenshot({ path: info.outputPath('prompt-' + theme + '.png') })
            await expect(panel.locator('.project-dock')).not.toContainText(/发送至|项目外文件|取消不会撤销/, {
                useInnerText: true,
            })
            await expect(full).toHaveAttribute('title', /项目外文件/)
            await expect(panel.locator('.agent-ideas button')).toHaveCount(0)
            await expect(panel.locator('.overview')).toHaveCount(0)
            await page.getByRole('button', { name: '本机记忆' }).click()
            const memory = page.getByRole('dialog', { name: '本机记忆' })
            await expect(memory).toContainText('先运行测试')
            await expect(memory).not.toContainText(/个人偏好|另一个项目/)
            await memory.getByText('本轮引用', { exact: true }).click()
            await memory.getByRole('button', { name: '本轮引用 1 条' }).click()
            await page.getByRole('button', { name: '技能与工具' }).click()
            const extensions = page.getByRole('dialog', { name: '技能与工具' })
            await expect(extensions).not.toContainText('MCP 工具')
            await extensions.getByRole('button', { name: '本轮使用' }).click()
            await field.fill('修改购物车数量计算逻辑，保留数量为 0 的商品，运行相关测试')
            await panel.getByRole('button', { name: '开始开发' }).press('Enter')
            const log = panel.locator('.native-log')
            await expect(log.locator('.reply-progress')).toBeVisible()
            expect(grant?.revisions).toEqual(['one'])
            expect(tasks[0]).toMatchObject({ extension: { kind: 'skill', revision: 'code' } })
            expect(tasks[0]).toMatchObject({ permission: 'native', access: 'develop', paths: [] })
            expect(tasks[0].overview).toBeUndefined()
            const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
            const command = {
                id: 'first',
                kind: 'commandExecution' as const,
                title: 'node --test tests/basket.test.mjs',
                output: 'Expected 0, received 10',
                exitCode: 1,
                durationMs: 306,
                status: 'failed',
            }
            tasks[0].nativeItems = [
                command,
                {
                    ...command,
                    id: 'edit',
                    kind: 'fileChange',
                    status: 'completed',
                    title: 'src/basket.js',
                    output: '- price\n+ price * (quantity ?? 1)',
                    exitCode: null,
                },
                { ...command, id: 'retry', status: 'inProgress', output: 'TAP version 13', exitCode: null },
            ]
            tasks[0].nativeProgress = {
                startedAt: Math.floor(Date.now() / 1000) - 130,
                requests: 6,
                compacting: false,
                compactions: 0,
                window: 64000,
                inputTokens: 12400,
                omitted: 2,
            }
            await refresh()
            await expect(log.locator('.progress')).toContainText(/执行中 2:\d\d/)
            await expect(log.locator('.progress')).toContainText('模型请求 6 次')
            await expect(log.locator('.progress')).toContainText('12,400 / 64,000')
            await expect(log.getByText('TAP version 13')).toBeVisible()
            await expect(log.locator('.reply-progress')).toHaveCount(0)
            await expect(panel.getByRole('button', { name: '取消任务' })).toBeEnabled()
            await page.screenshot({ path: info.outputPath('native-running-' + theme + '.png') })
            const terminal = log.locator('details[open] pre')
            tasks[0].nativeItems[2].output += '\nline'.repeat(60) + '\nstep 1'
            await refresh()
            await expect(terminal).toContainText('step 1')
            expect(await terminal.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
            await terminal.evaluate((el) => {
                el.scrollTop = 0
            })
            tasks[0].nativeItems[2].output += '\nstep 2'
            await refresh()
            await expect(terminal).toContainText('step 2')
            expect(await terminal.evaluate((el) => el.scrollTop)).toBe(0)
            tasks[0].nativeProgress.compacting = true
            tasks[0].nativeProgress.compactions = 1
            await refresh()
            await expect(log.getByText('正在压缩上下文')).toBeVisible()
            tasks[0].nativeProgress.compacting = false
            tasks[0].nativeItems[2] = { ...command, id: 'retry', status: 'completed', output: '4 passed', exitCode: 0 }
            tasks[0].nativeItems.push({
                ...command,
                id: 'reply',
                kind: 'agentMessage',
                title: '',
                output: '已修复 **数量计算**，4 项测试通过。',
                exitCode: null,
                status: 'inProgress',
            })
            await refresh()
            await expect(log.locator('strong')).toHaveText('数量计算')
            await expect(log.locator('strong')).not.toHaveCSS('background-image', 'none')
            await expect(log.locator('.md-stream-end')).toBeVisible()
            tasks[0].nativeItems[3].status = 'completed'
            await panel.getByRole('button', { name: '查看差异' }).click()
            const review = page.locator('.review')
            await expect(review.locator('.patch .added')).toHaveText('+ price * (quantity ?? 1)')
            await expect(review.locator('.patch .removed')).toHaveText('- price')
            await expect(review).toContainText('已省略 2 条')
            tasks[0].nativeItems.push(
                {
                    ...tasks[0].nativeItems[1],
                    id: 'edit-again',
                    title: project.path + '/src/basket.js',
                    output: '@@ -1 +1 @@\n- previous\n+ next',
                    truncated: true,
                },
                { ...tasks[0].nativeItems[1], id: 'edit-readme', title: 'README.md', output: '+ Documentation' },
            )
            const reads = ['README.md', 'src/basket.js', 'tests/basket.test.mjs', 'package.json'].map(
                (path, index) => ({
                    ...command,
                    id: 'read-' + index,
                    title: 'Get-Content ' + path,
                    output: 'source ' + path,
                    exitCode: 0,
                    status: 'completed',
                }),
            )
            tasks[0].nativeItems.unshift(
                ...['test.js', 'price.js', 'report.js', 'price.js', 'report.js'].map((file, index) => ({
                    ...command,
                    id: 'lookup-' + index,
                    kind: 'inspection' as const,
                    status: 'completed' as const,
                    title: 'C:\\Temp\\Aye Agent 验收\\' + file,
                    exitCode: null,
                    output: '',
                })),
                ...reads,
                ...['src/basket.js', '/alpha/index.ts', '/beta/index.ts', 'missing.ts'].map((title, index) => ({
                    ...command,
                    id: 'lookup-extra-' + index,
                    kind: 'inspection' as const,
                    title,
                    exitCode: null,
                    output: '',
                    status: index === 3 ? 'failed' : 'completed',
                })),
            )
            tasks[0].status = 'completed'
            tasks[0].steps = ['已修复 **数量计算**，4 项测试通过。']
            await refresh()
            await expect(review.locator('.patch')).toHaveCount(2)
            await expect(review.locator('.patch').first()).toContainText('× 2')
            await expect(review).toContainText('内容已截断')
            await expect(review.locator('.patch pre')).toHaveCount(3)
            await page.screenshot({ path: info.outputPath('changes-wide-' + theme + '.png') })
            await page.keyboard.press('Escape')
            await expect(panel.getByRole('button', { name: '查看差异' })).toBeFocused()
            const lookups = log.locator('.inspection-group')
            await expect(lookups).toHaveCount(3)
            await expect(lookups.nth(1).locator('summary bdi')).toHaveText([
                'src/basket.js',
                'alpha/index.ts',
                'beta/index.ts',
            ])
            await expect(lookups.last().locator('.unsuccessful')).toBeVisible()
            const lookup = lookups.first()
            await expect(lookup.locator('summary')).toContainText('price.js×2')
            await expect(lookup.locator('summary')).not.toContainText('Temp')
            await lookup.locator('summary').press('Enter')
            await expect(lookup.locator('li')).toHaveCount(5)
            await expect(lookup.locator('li').first()).toContainText('C:\\Temp\\Aye Agent 验收\\test.js')
            await expect(lookup.locator('summary')).toContainText('report.js×2')
            await lookup.locator('summary').press('Enter')
            await lookup.screenshot({ path: info.outputPath('inspection-' + theme + '.png') })
            await panel.getByRole('button', { name: '记为偏好' }).click()
            await expect(memory.locator('textarea')).not.toHaveValue('')
            await page.keyboard.press('Escape')
            await expect(panel.locator('.project-answer,.md-stream-end,.reading')).toHaveCount(0)
            await expect(full).toBeEnabled()
            await page.setViewportSize(minimumViewport)
            await page.keyboard.press('Escape')
            const batch = log.locator('summary').filter({ hasText: '已成功执行 4 条命令' })
            await expect(batch).toBeVisible()
            await expect(log.getByText('Get-Content README.md')).toBeHidden()
            await batch.press('Enter')
            await log.locator('summary').filter({ hasText: 'Get-Content README.md' }).press('Enter')
            await expect(log.getByText('source README.md')).toBeVisible()
            await batch.press('Enter')
            await log.locator('summary').filter({ hasText: '退出码 1' }).press('Enter')
            await expect(log.getByText('Expected 0, received 10')).toBeVisible()
            await expect(field).toBeInViewport()
            await page.screenshot({ path: info.outputPath('native-small-' + theme + '.png') })
            await page.locator('.agent-toolbar').getByRole('button', { name: '变更', exact: true }).click()
            await expect(page.locator('.review pre').first()).toContainText('quantity ?? 1')
            await page.screenshot({ path: info.outputPath('changes-small-' + theme + '.png') })
            expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
            await page.keyboard.press('Escape')
            await expect(page.locator('.review')).toHaveCount(0)
            tasks[0].status = 'cancelled'
            await refresh()
            await expect(log.getByText(/不会自动撤销/)).toBeVisible()
            const resume = panel.getByRole('button', { name: '准备续做' })
            await resume.click()
            await expect(field).toHaveValue(/先核对当前文件.*[\s\S]+修改购物车数量/)
            await expect(field).toBeFocused()
            expect(tasks).toHaveLength(1)
            await field.fill('我正在写的内容')
            await expect(resume).toHaveCount(0)
            await field.fill('')
            await full.click()
            await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
            await expect(panel.getByRole('button', { name: '请求批准' })).toBeEnabled()
            await expect(resume).toHaveCount(0)
            await page.locator('.crumb button').click()
            await expect(full).toBeEnabled()
            tasks.push({
                ...tasks[0],
                id: 'legacy',
                objective: '旧版受限任务',
                permission: 'full',
                status: 'completed',
                nativeItems: [],
                steps: ['上次已完成'],
            })
            await refresh()
            await page.setViewportSize({ width: 1280, height: 900 })
            await agentSidebar(page)
                .getByRole('button', { name: /^旧版受限任务/ })
                .click()
            await expect(panel.getByRole('button', { name: '项目内自动' })).toBeEnabled()
            await expect(panel.getByRole('checkbox', { name: '读取项目概览' })).toHaveCount(0)
            tasks[1].steps = ['长'.repeat(16001)]
            await refresh()
            const action = panel.getByRole('button', { name: theme === 'carbon' ? '转为待办' : '写开发日志' })
            await action.click()
            await expect(panel.getByText(/无法转交/)).toBeVisible()
            tasks[1].permission = 'native'
            tasks[1].nativeItems = tasks[0].nativeItems
            await refresh()
            await action.click()
            const draft = page.locator('.agent-chat textarea')
            await expect(draft).toHaveValue(theme === 'carbon' ? /整理为待办/ : /Markdown 开发日志/)
            await expect(draft).toHaveValue(/已修复 \*\*数量计算\*\*，4 项测试通过。$/)
            await expect(draft).not.toHaveValue(/Get-Content|README|quantity|旧版受限任务/)
            await expect(page.locator('.agent-chat .question')).toHaveCount(0)
        },
    )
}

test(
    'project progress follows the selected work from submission through partial Markdown and completion',
    { tag: ['@agent.project', '@agent.composer', '@shared.markdown'] },
    async ({ page }, info) => {
        await page.setViewportSize(minimumViewport)
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const project = { id: 'one', path: 'D:/演示项目', serviceId: null }
        const tasks: ProjectWork[] = []
        let accept!: () => void
        const submitted = new Promise<void>((resolve) => {
            accept = resolve
        })
        await page.exposeFunction('providerRequest', async (cmd: string, args: { input: SoloWorkInput }) => {
            if (cmd === 'open_agent_provider') return catalog('editor', current)
            if (cmd === 'list_agent_projects') return { projects: [project], services: [current] }
            if (cmd === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (cmd === 'list_agent_project_work') return tasks
            if (cmd === 'start_agent_project_work') {
                await submitted
                tasks.push({
                    ...args.input,
                    id: 'job',
                    directory: project.path,
                    service: current.name,
                    model: current.model,
                    status: 'planning',
                    steps: [],
                    edits: [],
                    approval: null,
                    expires: 0,
                    failure: null,
                    checkResult: null,
                })
                return tasks[0]
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        await page.keyboard.press('Escape')
        await expect(page.locator('.rail-flyout:popover-open')).toHaveCount(0)
        await panel.getByLabel('任务说明').fill('读取下当前项目，为后续开发做准备。')
        await expect(panel.getByRole('checkbox', { name: '读取项目概览' })).toHaveCount(0)
        await panel.getByRole('button', { name: '完全访问' }).click()
        await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
        await panel.getByRole('button', { name: '生成修改计划' }).press('Enter')
        try {
            await expect(panel.getByText('正在提交任务…')).toBeVisible()
        } finally {
            accept()
        }
        const waiting = panel.locator('.reply-progress')
        await expect(waiting).toBeInViewport()
        await expect(panel.locator('.changes')).toHaveCount(0)
        await expect(panel.getByText('正在提交任务…')).toHaveCount(0)
        expect(tasks[0]).toMatchObject({ access: 'develop', paths: [] })
        expect(tasks[0].overview).toBeUndefined()
        await page.screenshot({ path: info.outputPath('project-thinking.png') })
        const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
        tasks[0].steps = ['## 项目结构\n\n- **前端** 位于 `src/`\n- **服务端** 位于 `server/`']
        await refresh()
        await expect(panel.locator('.project-answer strong')).toHaveText(['前端', '服务端'])
        await expect(panel.locator('.project-answer strong').first()).not.toHaveCSS('background-image', 'none')
        await expect(waiting).toHaveCount(0)
        await expect(panel.locator('.md-stream-end')).toHaveText('服务端 位于 server/')
        await expect(panel.getByRole('button', { name: '取消任务' })).toBeEnabled()
        await page.screenshot({ path: info.outputPath('project-stream.png') })
        tasks[0].status = 'completed'
        await refresh()
        await expect(panel.locator('.md-stream-end, .reply-progress')).toHaveCount(0)
        await expect(panel.locator('.project-answer h2')).toHaveText('项目结构')
        await expect(panel.getByLabel('任务说明')).toBeEditable()
    },
)

test(
    'queuing needs confirmation and cancellation targets only the waiting turn',
    { tag: ['@agent.project', '@agent.composer', '@agent.permission'] },
    async ({ page }) => {
        const project = { id: 'project', path: 'D:/Test', serviceId: null }
        const tasks: ProjectWork[] = [
            {
                id: 'busy',
                projectId: project.id,
                directory: project.path,
                objective: '第一轮',
                paths: [],
                service: current.name,
                model: current.model,
                status: 'planning',
                approval: null,
                expires: 0,
                failure: null,
                checkResult: null,
                edits: [],
                steps: [],
                check: { type: 'written' },
            },
        ]
        await page.exposeFunction(
            'providerRequest',
            (command: string, args: { input: SoloWorkInput; workId: string; decision: string }) => {
                if (command === 'open_agent_provider') return catalog('editor', current)
                if (command === 'list_agent_projects') return { projects: [project], services: [current] }
                if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
                if (command === 'list_agent_project_work') return tasks
                if (command === 'start_agent_project_work') {
                    const queued: ProjectWork = { ...tasks[0], ...args.input, id: 'later', status: 'queued' }
                    tasks.push(queued)
                    return queued
                }
                if (command === 'decide_agent_project_work' && args.decision === 'cancel' && args.workId === 'later') {
                    tasks[1].status = 'cancelled'
                    return tasks[1]
                }
            },
        )
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        await panel.getByLabel('任务说明').fill('后续任务')
        await expect(panel).toContainText('最多等待 10 分钟')
        await panel.getByRole('button', { name: '加入队列' }).click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(panel.getByText('正在排队')).toBeVisible()
        await expect(panel.locator('.reply-progress')).toHaveCount(0)
        await expect(panel.getByRole('button', { name: '取消任务' })).toBeVisible()
        expect(tasks[1]).toMatchObject({ enqueue: true, paths: [] })
        await panel.getByRole('button', { name: '取消任务' }).click()
        await expect(panel.getByText('已取消')).toBeVisible()
        expect(tasks[0].status).toBe('planning')
    },
)

test(
    'isolated tests show actual output and prepare a retry without resending the log',
    { tag: ['@agent.project', '@agent.composer', '@agent.tools'] },
    async ({ page }) => {
        const project = { id: 'wasm', path: 'D:/Fixture', serviceId: null }
        const history: ProjectWork[] = []
        await page.exposeFunction('providerRequest', (command: string, args: { input: SoloWorkInput }) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_projects') return { projects: [project], services: [current] }
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (command === 'list_agent_project_files')
                return [
                    { path: 'sample.txt', size: 11 },
                    { path: 'tests/test.wasm', size: 68 },
                ]
            if (command === 'list_agent_project_work') return history
            if (command === 'start_agent_project_work') {
                const work: ProjectWork = {
                    ...args.input,
                    id: 'test-run',
                    directory: project.path,
                    service: current.name,
                    model: current.model,
                    steps: ['检查示例'],
                    edits: [],
                    status: 'failed',
                    approval: null,
                    expires: 0,
                    failure: null,
                    checkResult: { exitCode: 3, output: 'testFailed', detail: 'local-only-output' },
                }
                history.push(work)
                return work
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        await expect(panel.locator('.scope')).toHaveCount(0)
        await panel.getByLabel('任务说明').fill('运行测试')
        await panel.getByRole('button', { name: '完全访问', exact: true }).click()
        await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
        await panel.getByRole('button', { name: '添加项目文件' }).click()
        await page.getByRole('button', { name: 'sample.txt' }).click()
        await page.getByRole('button', { name: 'tests/test.wasm' }).click()
        await page.getByRole('button', { name: '完成选择 · 1' }).click()
        await expect(panel).toContainText('tests/test.wasm → sample.txt')
        await panel.getByLabel('任务说明').press('Enter')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(panel.getByText('测试失败 · 退出码 3')).toBeVisible()
        await expect(panel.getByText('local-only-output')).toBeVisible()
        await panel.getByRole('button', { name: '继续修复并复测' }).click()
        await expect(panel.getByLabel('任务说明')).toHaveValue(/退出码 3/)
        await expect(panel.getByLabel('任务说明')).not.toHaveValue(/local-only-output/)
        await expect(panel.locator('.file-tags button')).toHaveText('sample.txt')
        expect(history).toHaveLength(1)
        expect(history[0].check).toEqual({ type: 'wasm', module: 'tests/test.wasm', path: 'sample.txt' })
    },
)

test(
    'OpenCode installs on request, retries failed downloads and preserves drafts and permissions',
    { tag: ['@agent.project', '@agent.engine'] },
    async ({ page }, info) => {
        const site = { ...current, name: 'Local service' }
        const project = { id: 'p', path: 'D:/工具目录', serviceId: null }
        const history: ProjectWork[] = []
        const calls: string[] = []
        await page.exposeFunction('openCodeEngine', (command: string) => {
            calls.push(command)
            if (command === 'check_opencode') throw 'missing'
            if (calls.length === 2) throw 'manifestUnavailable'
            return installed
        })
        await page.exposeFunction('providerRequest', (cmd: string, args: { input: SoloWorkInput }) => {
            if (cmd === 'open_agent_provider') return catalog('editor', site)
            if (cmd === 'list_agent_projects') return { projects: [project], services: [site] }

            if (cmd === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (cmd === 'list_agent_project_work') return history
            if (cmd === 'start_agent_project_work') {
                const work: ProjectWork = {
                    ...args.input,
                    id: String(history.length + 1),
                    directory: project.path,
                    service: site.name,
                    model: args.input.choice!.model,
                    status: 'completed',
                    steps: ['**OK**'],
                    edits: [],
                    checkResult: null,
                    approval: null,
                    expires: 0,
                    failure: null,
                }
                history.unshift(work)
                return work
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        const field = panel.getByLabel('任务说明')
        const longTitle = 'review ' + '请检查当前项目的入口和相关定义。'.repeat(8)
        await field.fill(longTitle)
        await expect(panel.getByText(/未找到 OpenCode/)).toBeVisible()
        expect(calls).toEqual(['check_opencode'])
        await expect(panel.getByRole('button', { name: '开始开发' })).toBeDisabled()
        await expect(panel.getByLabel('任务说明')).toHaveValue(longTitle)

        await expect(panel.locator('.project-engine')).toHaveCount(0)
        await expect(panel.getByRole('button', { name: /下载 1.19.6/ })).toHaveCount(0)
        await expect(panel.getByRole('button', { name: '前往 Agent 设置' })).toHaveCount(0)
        const selector = await openRuntime(page)
        await expect(selector.getByRole('radio')).toHaveCount(0)
        await selector.getByRole('button', { name: '下载安装', exact: true }).click()
        await expect(selector.getByRole('alert')).toContainText('暂时无法验证下载清单')
        await selector.getByRole('button', { name: '下载安装', exact: true }).click()
        await expect(selector).toContainText('引擎可用')

        await switchMode(page, '开发')
        await expect(field).toHaveValue(longTitle)
        await panel.getByRole('button', { name: '完全访问', exact: true }).click()
        await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
        await panel.getByRole('button', { name: '生成修改计划' }).click()
        await expect(panel.locator('.project-answer')).toBeVisible()
        await expect(panel.locator('.project-answer strong')).toHaveText('OK')
        const crumb = page.locator('.agent-toolbar .crumb button span')
        await expect(crumb).toHaveText('工具目录')
        for (const [name, size] of [
            ['wide', { width: 1280, height: 900 }],
            ['small', minimumViewport],
        ] as const) {
            await page.setViewportSize(size)
            await expect(crumb).toBeInViewport()
            expect(await crumb.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)

            await page.screenshot({ path: info.outputPath('steps-' + name + '.png') })
        }
        await page.setViewportSize({ width: 1280, height: 900 })

        await agentSidebar(page)
            .getByRole('button', { name: /^review/ })
            .first()
            .click()
        await field.fill('continue')
        await field.press('Enter')
        await expect(panel.locator('.work-receipt')).toHaveCount(2)
        expect(history[0]).toMatchObject({ parentId: '1' })
        await agentSidebar(page)
            .getByRole('button', { name: /新增工程任务/ })
            .click()
        await field.fill('another task')
        await field.press('Enter')
        await expect.poll(() => history.length).toBe(3)

        expect(history.map((item) => item.permission)).toEqual(['native', 'ask', 'ask'])
        expect(history.every((item) => !('engine' in item))).toBe(true)
        expect(history[0].parentId).toBeUndefined()
        await expect(panel.locator('.work-receipt')).toHaveCount(1)
        expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await agentSidebar(page).getByRole('button', { name: 'Agent 设置' }).click()
        await expect(page.locator('.agent-engine')).toContainText(installed.version)
        expect(calls).toEqual(['check_opencode', 'install_opencode', 'install_opencode'])
    },
)

test(
    'project shortcuts fill only the editable draft and failed reads retry without preselecting files',
    { tag: ['@agent.project', '@agent.composer', '@agent.tools'] },
    async ({ page }, info) => {
        const project = { id: 'demo', path: 'D:/项目/样例', serviceId: null }
        const history: ProjectWork[] = []
        const files = [
            { path: 'README.md', size: 40000, hint: { root: '', kind: 'readme' } },
            { path: '前端/package.json', size: 88, hint: { root: '前端', kind: 'manifest' } },
            { path: '前端/src/main.ts', size: 88, hint: { root: '前端', kind: 'entry' } },
            { path: '后端/Cargo.toml', size: 88, hint: { root: '后端', kind: 'manifest' } },
        ]
        await page.exposeFunction('providerRequest', (command: string, args: { input: SoloWorkInput }) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_projects') return { projects: [project], services: [current] }
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (command === 'list_agent_project_files') return files
            if (command === 'list_agent_project_work') return history
            if (command === 'start_agent_project_work') {
                const work: ProjectWork = {
                    ...args.input,
                    id: 'overview-turn',
                    directory: project.path,
                    service: current.name,
                    model: current.model,
                    activity: [
                        { tool: 'overview', references: ['README.md:1-12'] },
                        { tool: 'overview', references: ['前端/src/main.ts'], failure: 'fileUnavailable' },
                    ],
                    steps: ['项目说明见 README.md:1-12。'],
                    edits: [],
                    status: 'completed',
                    approval: null,
                    expires: 0,
                    failure: null,
                    checkResult: null,
                }
                history.push(work)
                return work
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        const input = panel.getByLabel('任务说明')
        await input.fill('现有草稿')
        await expect(panel.getByRole('button', { name: '了解项目' })).toHaveCount(0)
        await input.clear()
        await panel.getByRole('button', { name: '完全访问', exact: true }).click()
        await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
        await panel.getByRole('button', { name: '了解项目' }).click()
        await expect(input).toHaveValue(/项目用途/)
        await expect(input).toBeFocused()
        await expect(panel.locator('.overview, .file-tags, [role=checkbox]')).toHaveCount(0)
        await expect(panel.getByLabel('子项目')).toHaveCount(0)
        await expect(panel.getByRole('button', { name: '请求批准' })).toBeEnabled()
        await expect(panel.locator('.project-dock')).not.toContainText(/发送至|本轮禁止写入|只读分析/, {
            useInnerText: true,
        })
        expect(history).toHaveLength(0)
        await page.setViewportSize(minimumViewport)
        await page.keyboard.press('Escape')
        await expect(panel.getByRole('button', { name: '生成修改计划' })).toBeEnabled()
        await page.screenshot({ path: info.outputPath('prompt-small.png') })
        await input.press('Enter')
        await expect(panel.locator('.reading')).toContainText('README.md:1-12')
        await expect(panel.locator('.reading')).toContainText('文件不可读')
        expect(history[0]).toMatchObject({ permission: 'ask', access: 'develop', paths: [] })
        expect(history[0].overview).toBeUndefined()
        await panel.getByRole('button', { name: '只读重试' }).click()
        await expect(input).toBeFocused()
        await expect(input).toHaveValue(history[0].objective)
        await expect(panel.getByRole('button', { name: '开始分析' })).toBeEnabled()
        await expect(panel.locator('.overview, .file-tags')).toHaveCount(0)
        expect(history).toHaveLength(1)
    },
)

test(
    'automatic project access reads ordinary tasks across turns without a separate grant and stops on permission change',
    { tag: ['@agent.project', '@agent.composer', '@agent.permission', '@agent.tools'] },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const history: ProjectWork[] = []
        const project = { id: 'one', path: 'D:/工程/示例', serviceId: null }
        const list = () => ({ projects: [project], services: [current] })
        await page.exposeFunction('providerRequest', (command: string, args: { input: SoloWorkInput }) => {
            if (command === 'open_agent_provider') return catalog('editor', current)
            if (command === 'list_agent_projects') return list()
            if (command === 'read_agent_project') return { state: 'changes', changes: [], truncated: false }
            if (command === 'list_agent_project_files')
                return ['web', 'server'].map((root) => ({
                    path: root + '/package.json',
                    size: 42,
                    hint: { root, kind: 'manifest' },
                }))
            if (command === 'list_agent_project_work') return history
            if (command === 'start_agent_project_work') {
                const task: ProjectWork = {
                    ...args.input,
                    id: 'read-' + history.length,
                    directory: project.path,
                    service: current.name,
                    model: current.model,
                    status: 'completed',
                    steps: ['已处理'],
                    edits: [],
                    checkResult: null,
                    approval: null,
                    expires: 0,
                    failure: null,
                    activity:
                        args.input.permission === 'full'
                            ? [
                                  { tool: 'automatic', references: ['web/package.json:1-10'] },
                                  { tool: 'search', references: ['web/src/login.ts:9'] },
                                  { tool: 'read', references: [], failure: 'fileUnavailable' },
                                  { tool: 'read', references: ['web/src/login.ts:1-19'] },
                              ]
                            : [],
                }
                history.push(task)
                return task
            }
        })
        await openAgent(page, async () => installed)
        await switchMode(page, '开发')
        const panel = page.locator('.project-work')
        const input = panel.getByLabel('任务说明')
        await panel.getByRole('button', { name: '完全访问' }).click()
        await expect(page.getByRole('menuitemradio', { name: /^完全访问/ })).toBeChecked()
        await page.getByRole('menuitemradio', { name: /^项目内自动/ }).click()
        const enabled = panel.getByRole('button', { name: '项目内自动' })
        await expect(panel.getByText('允许自动读取')).toHaveCount(0)
        await expect(panel.locator('.overview')).toHaveCount(0)
        await expect(panel.getByRole('checkbox', { name: '读取项目概览' })).toHaveCount(0)
        await expect(enabled).toBeVisible()
        await input.fill('登录流程在哪里？')
        await expect(panel.getByLabel('子项目')).toHaveCount(0)
        await expect(panel.locator('.overview-files')).toHaveCount(0)
        await input.press('Enter')
        await expect(panel.locator('.reading')).toContainText('web/src/login.ts:1-19')
        await expect(panel.locator('.reading')).not.toContainText('文件不可读')
        await expect(enabled).toBeVisible()
        await page.screenshot({ path: info.outputPath('automatic-wide.png') })
        await page.setViewportSize(minimumViewport)
        await page.keyboard.press('Escape')
        await input.fill('接下来解释一下调用顺序')
        await expect(enabled).toBeInViewport()
        await page.screenshot({ path: info.outputPath('automatic-small.png') })
        await input.press('Enter')
        await expect(panel.locator('.work-receipt')).toHaveCount(2)
        for (const task of history) {
            expect(task).toMatchObject({ paths: [], access: 'develop', permission: 'full' })
            expect(task.overview).toBeUndefined()
        }
        await enabled.click()
        await page.getByRole('menuitemradio', { name: /^请求批准/ }).click()
        await expect(enabled).toHaveCount(0)
        await input.fill('只讨论一般问题')
        await input.press('Enter')
        await expect(panel.locator('.work-receipt')).toHaveCount(3)
        expect(history[2].permission).toBe('ask')
        expect(history[2].autoRead).toBeUndefined()
    },
)

async function selectWorkbenchMode(page: Page, permission: Locator, mode: 'read' | 'ask' | 'auto') {
    const labels = { read: '只读', ask: '请求批准', auto: '自动执行' }
    await permission.click()
    await page.getByRole('menuitemradio', { name: labels[mode], exact: true }).click()
}

async function openWorkbenchTools(page: Page) {
    await page.addInitScript(installNoteReads)
    await page.addInitScript(installHabitEdits)
    await page.addInitScript(() => {
        let board: ProjectBoard = { revision: 0, projects: [] }
        const modules = new Map<string, { version: number; data: unknown }>()
        const fixture = {
            writes: 0,
            lost: false,
            conflict: false,
            failAt: 0,
            get board() {
                return board
            },
            get bookmarks() {
                return modules.get('bookmarks')?.data
            },
            get reminders() {
                return modules.get('reminders')?.data
            },
            seedNotes(data: unknown) {
                modules.set('notes', { version: 1, data })
            },
            loseReceipt: '',
            failModule: '',
            get habits() {
                return modules.get('habits')?.data
            },
            seedHabits(data: object) {
                const version = (modules.get('habits')?.version ?? 0) + 1
                modules.set('habits', { version, data: { ...data, version } })
            },
            get notes() {
                return modules.get('notes')?.data
            },
        }
        Object.assign(window, {
            fixture,
            testWorkspace: (q: {
                op: string
                kind: string
                board?: ProjectBoard
                command?: ProjectTodoCommand
                expected: number
                version: number
                data: unknown
                edit?: unknown
            }) => {
                if (q.op === 'select') return { id: 'guest', lease: 'fixture', owner: null, settings: {} }
                if (q.op === 'board') return structuredClone(board)
                if (q.op === 'save') {
                    if (fixture.conflict) throw 'conflict'
                    fixture.writes++
                    if (fixture.failAt === fixture.writes) throw 'full'
                    if (q.expected !== board.revision) throw 'conflict'
                    const change = q.command
                    if (q.board) board = structuredClone(q.board)
                    else if (change?.type === 'task.complete' || change?.type === 'task.edit') {
                        const task = board.projects
                            .find((p) => p.id === change.projectId)
                            ?.tasks.find((t) => t.id === change.id)
                        if (!task) throw 'conflict'
                        if (change.type === 'task.edit') task.dueDate = change.dueDate
                        else {
                            task.completed = change.completed
                            if (change.completed) task.completedOn = change.completedOn
                            else delete task.completedOn
                        }
                        board.revision++
                    } else throw 'invalid'
                    if (fixture.lost) {
                        fixture.lost = false
                        throw 'busy'
                    }
                    return true
                }
                if (q.op === 'readObject') return Reflect.get(window, 'readTestObject')(q, modules.get(q.kind))
                if (q.op === 'writeObject') {
                    if (fixture.failModule === q.kind && q.version > 0) {
                        fixture.failModule = ''
                        throw 'full'
                    }
                    const data =
                        q.kind === 'habits' && q.edit
                            ? Reflect.get(window, 'applyTestCheckIn')(modules.get(q.kind)?.data, q.edit)
                            : structuredClone(q.data)
                    modules.set(q.kind, { version: q.version + 1, data })
                    if (fixture.loseReceipt === q.kind && q.version > 0) {
                        fixture.loseReceipt = ''
                        throw 'busy'
                    }
                    if (q.kind === 'notes' && fixture.lost && q.version > 0) {
                        fixture.lost = false
                        throw 'busy'
                    }
                    return q.version + 1
                }
                if (q.op === 'archive') return 0
                return null
            },
        })
    })
    const { panel, input } = await openChat(page)
    await switchMode(page, '工作台')
    const permission = panel.getByRole('button', { name: /工作台权限/ })
    await expect(permission).toContainText('请求批准')
    const ask = async (text: string) => {
        await input.fill(text)
        await input.press('Enter')
        await expect(panel.locator('.reply-progress')).toBeVisible()
    }
    const call = async (id: string, name: string, args: unknown, review = true) =>
        page.evaluate((tool) => Reflect.get(window, 'chat').call(tool), { id, name, args, review })
    const result = async (id: string) => {
        const get = () =>
            page.evaluate(
                (id) =>
                    Reflect.get(window, 'chat').tools.find(
                        (r: { callId: string; result?: unknown }) => r.callId === id && r.result,
                    )?.result,
                id,
            )
        await expect.poll(get).toBeTruthy()
        return get()
    }
    const finish = async () => {
        await page.evaluate(() => Reflect.get(window, 'chat').resolve('处理结束'))
        await expect(input).toBeEditable()
    }
    const writes = () => page.evaluate(() => Reflect.get(window, 'fixture').writes)
    const card = panel.locator('.tool-review').last()
    return { panel, permission, ask, call, result, finish, writes, card }
}

test(
    'workbench permission chooser matches project controls at wide and minimum widths',
    { tag: ['@agent.assistant', '@agent.permission', '@agent.composer'] },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const { permission } = await openWorkbenchTools(page)
        const composer = page.locator('.agent-chat .chat-composer')
        const attachment = composer.locator('.agent-attach')
        const model = composer.locator('.choice')
        const send = composer.getByRole('button', { name: '发送', exact: true })
        await expect(permission).toHaveAttribute('aria-haspopup', 'menu')
        await expect(permission).toContainText('请求批准')

        for (const [name, viewport] of [
            ['wide', { width: 1280, height: 900 }],
            ['minimum', minimumViewport],
        ] as const) {
            await page.setViewportSize(viewport)
            await expect(permission).toBeVisible()
            await expect(attachment).toBeVisible()
            await expect(model).toBeVisible()
            await expect(send).toBeVisible()
            const centers = await Promise.all(
                [attachment, permission, model, send].map((control) =>
                    control.evaluate((element) => {
                        const bounds = element.getBoundingClientRect()
                        return bounds.top + bounds.height / 2
                    }),
                ),
            )
            expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1)
            expect(await composer.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
            await page.screenshot({ path: info.outputPath('workbench-composer-' + name + '.png') })
        }
        await expect(permission).toHaveAccessibleName(/工作台权限/)
        await permission.press('Enter')
        const choices = page.getByRole('menuitemradio')
        await expect(choices).toHaveCount(3)
        await expect(choices.nth(1)).toHaveAttribute('aria-checked', 'true')
        await page.getByRole('menuitemradio', { name: '自动执行' }).click()
        await expect(permission).toContainText('自动执行')
        await permission.press('Enter')
        await page.getByRole('menuitemradio', { name: '请求批准' }).click()
        await expect(permission).toContainText('请求批准')
        const width = await page.evaluate(() => ({
            viewport: innerWidth,
            document: document.documentElement.scrollWidth,
        }))
        expect(width.document).toBeLessThanOrEqual(width.viewport)
    },
)

test(
    'external MCP always asks for exact arguments even in auto mode',
    { tag: ['@agent.extensions', '@agent.assistant', '@agent.permission'] },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const { permission, ask, call, result, card, writes, finish } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'auto')
        await page.getByRole('button', { name: '技能与工具' }).click()
        const dialog = page.getByRole('dialog', { name: '技能与工具' })
        await dialog.getByText('MCP 工具', { exact: true }).click()
        await dialog.getByRole('button', { name: '本轮使用' }).click()
        await ask('读取摘要')
        expect(await page.evaluate(() => Reflect.get(window, 'chat').requests[0].extension)).toMatchObject({
            kind: 'mcp',
            revision: 'tool',
        })
        const args = { name: 'demo', url: externalDemo.url, preview: '{"query":"摘要","id":9007199254740993}' }
        await call('cancel', 'external', args)
        await expect(card).toContainText(externalDemo.url)
        await expect(card.locator('pre')).toContainText('摘要')
        await expect(card.locator('pre')).toContainText('9007199254740993')
        await page.setViewportSize(minimumViewport)
        await page.screenshot({ path: info.outputPath('ext-review.png') })
        await card.getByText('取消', { exact: true }).click()
        await expect(card.getByRole('button')).toHaveCount(0)
        expect(await result('cancel')).toEqual({ error: 'cancelled' })
        await call('confirm', 'external', args)
        await card.getByText('确认', { exact: true }).click()
        expect(await result('confirm')).toEqual({ approved: true })
        await expect(card).toContainText('已批准调用')
        expect(await writes()).toBe(0)
        await finish()
    },
)

const taskData = (title: string) => ({ title, projectId: null, dueDate: '2026-12-21' })
const listTasks = { query: null, projectId: null, from: null, to: null, status: 'all', offset: 0 }
const weeklyAlarm = { title: '晨练', date: null, time: '07:30', repeat: 'weekly', weekdays: [1, 2, 3, 4, 5] }

test(
    'workbench failed stop cannot reauthorize a delayed claim or later automatic writes',
    { tag: ['@agent.assistant', '@agent.permission', '@agent.chat'] },
    async ({ page }) => {
        const { panel, permission, ask, call, writes, card } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('停止时不再保存')
        await page.evaluate(() => {
            const request = Reflect.get(window, 'providerRequest')
            const chat = Reflect.get(window, 'chat')
            Reflect.set(window, 'providerRequest', (command: string, args: { callId: string }) => {
                if (command === 'stop_agent_turn' && !chat.failed) {
                    chat.failed = true
                    throw 'unavailable'
                }
                const answer = request(command, args)
                if (command === 'reply_agent_tool' && args.callId === 'waiting' && !chat.release)
                    return new Promise<void>((resolve) => {
                        chat.release = resolve
                    })
                return answer
            })
        })
        await call('waiting', 'create_tasks', { tasks: [taskData('尚未写入')] }, false)
        await expect.poll(() => page.evaluate(() => !!Reflect.get(window, 'chat').release)).toBe(true)
        const stop = panel.getByRole('button', { name: '停止生成' })
        await stop.click()
        await expect(panel).toContainText('停止请求失败')
        await expect(card.getByText('已取消')).toBeVisible()
        await page.evaluate(() => Reflect.get(window, 'chat').release())
        await call('after', 'create_tasks', { tasks: [taskData('迟到写入')] }, false)
        await expect(panel.locator('.tool-review')).toHaveCount(1)
        expect(await writes()).toBe(0)
        expect(await page.evaluate(() => Reflect.get(window, 'chat').tools)).toHaveLength(1)
        await stop.press('Enter')
        await expect(panel).toContainText('正在停止')
        await page.evaluate(() => Reflect.get(window, 'chat').reject('stopped'))
        await expect(panel).toContainText('已停止生成')
    },
)

test(
    'workbench provider revocation cancels approval but keeps confirmed receipts in the same workspace',
    { tag: ['@agent.assistant', '@agent.permission', '@agent.provider'] },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const { panel, ask, call, result, writes, card } = await openWorkbenchTools(page)
        await ask('保存第一条后撤销授权')
        await call('first', 'create_tasks', { tasks: [taskData('已存待办')] })
        await card.getByText('确认', { exact: true }).click()
        expect((await result('first')).items[0].local).toBe('saved')
        await call('pending', 'create_tasks', { tasks: [taskData('待审批事项')] })
        await expect(card.getByText('确认', { exact: true })).toBeVisible()
        await page.evaluate(() => {
            const request = Reflect.get(window, 'providerRequest')
            Reflect.set(window, 'providerRequest', (command: string, args: unknown) => {
                if (command !== 'manage_agent_provider') return request(command, args)
                const catalog = request('open_agent_provider')
                const item = catalog.services[0]
                item.keys[0].enabled = false
                item.credentialId = ''
                item.version++
                return { ...catalog, provider: null }
            })
        })
        const keys = await manageProviderKeys(await openServices(page))
        await keys.getByRole('button', { name: '停用密钥' }).click()
        await expect(keys.getByRole('button', { name: '启用密钥' })).toBeEnabled()
        await keys.getByRole('button', { name: '关闭弹窗' }).click()
        await expect.poll(() => page.evaluate(() => Reflect.get(window, 'chat').stopped)).toBeTruthy()
        await call('late', 'create_tasks', { tasks: [taskData('撤权后')] }, false)
        await page.evaluate(() => Reflect.get(window, 'chat').resolve('撤权后的回复'))
        await agentSidebar(page)
            .getByRole('button', { name: /^保存第一条后撤销授权/ })
            .first()
            .click()
        await expect(panel).toContainText('本轮已停止')
        await expect(panel).not.toContainText('撤权后')
        await expect(panel.locator('.tool-actions')).toHaveCount(0)
        await expect(panel.locator('.tool-result')).toHaveText([/已存待办.*已保存到本机/, /待审批事项.*已取消/])
        expect(await writes()).toBe(1)
        for (const size of [{ width: 1280, height: 900 }, minimumViewport]) {
            await page.setViewportSize(size)
            await expect(card.getByText('已取消')).toBeInViewport()
            await page.screenshot({ path: info.outputPath('revoked-' + size.width + '.png') })
        }
        await page.evaluate(() =>
            window.dispatchEvent(
                new StorageEvent('storage', { key: 'aye.account.service-origin', newValue: 'https://next.example' }),
            ),
        )
        await expect(panel.locator('.tool-review')).toHaveCount(0)
        await expect(panel.getByLabel('消息', { exact: true })).toHaveValue('')
        await expect(panel).not.toContainText('已存待办')
    },
)

test(
    'workbench stops between batch items and keeps the first local receipt without forwarding it',
    { tag: ['@agent.assistant', '@agent.permission', '@todos'] },
    async ({ page }, info) => {
        const { panel, ask, call, writes, card } = await openWorkbenchTools(page)
        await ask('分批写入')
        await page.evaluate(() => {
            const run = Reflect.get(window, 'testWorkspace')
            const fixture = Reflect.get(window, 'fixture')
            Reflect.set(window, 'testWorkspace', (request: { op: string }) => {
                const result = run(request)
                if (request.op !== 'save' || fixture.release) return result
                return new Promise((resolve) => {
                    fixture.release = () => resolve(result)
                })
            })
        })
        await call('batch', 'create_tasks', { tasks: [taskData('已提交'), taskData('应跳过')] })
        await card.getByText('确认', { exact: true }).click()
        await expect.poll(writes).toBe(1)
        await panel.getByRole('button', { name: '停止生成' }).press('Enter')
        await page.evaluate(() => {
            Reflect.get(window, 'fixture').release()
            Reflect.get(window, 'chat').reject('stopped')
        })
        await expect(card.locator('.tool-result')).toHaveText([/已提交.*已保存到本机/, /应跳过.*已取消/])
        await expect(panel.getByLabel('消息', { exact: true })).toBeFocused()
        expect(await writes()).toBe(1)
        expect(await page.evaluate(() => Reflect.get(window, 'chat').tools)).toHaveLength(1)
        for (const size of [{ width: 1280, height: 900 }, minimumViewport]) {
            await page.setViewportSize(size)
            await expect(card.getByText('已取消')).toBeInViewport()
            await page.screenshot({ path: info.outputPath('stopped-' + size.width + '.png') })
        }
    },
)

test(
    'workbench lists all tasks, links reminders and combines calendar entries',
    { tag: ['@agent.assistant', '@agent.permission', '@todos', '@calendar', '@reminders'] },
    async ({ page }, info) => {
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        const { ask, call, result, card, finish, permission } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('查待办，安排提醒')
        await call('add', 'create_tasks', { tasks: [taskData('周会')] }, false)
        const { id: taskId, projectId } = (await result('add')).items[0]
        await call('undated', 'create_tasks', { tasks: [{ ...taskData('待定'), dueDate: null }] }, false)
        const undated = (await result('undated')).items[0]
        await call(
            'independent',
            'set_task_reminder',
            { taskId: undated.id, projectId, date: '2026-12-20', time: '11:00' },
            false,
        )
        expect((await result('independent')).items[0].local).toBe('saved')
        await call('all', 'list_tasks', listTasks, false)
        expect((await result('all')).data.total).toBe(2)
        await call('filter', 'list_tasks', { ...listTasks, query: '周', projectId, status: 'open' }, false)
        expect((await result('filter')).data.items).toEqual([expect.objectContaining({ id: taskId, title: '周会' })])
        await call('link', 'set_task_reminder', { taskId, projectId, date: null, time: '09:00' }, false)
        expect((await result('link')).items[0]).toMatchObject({ local: 'saved', date: '2026-12-21', schedule: '09:00' })
        await finish()
        await selectWorkbenchMode(page, permission, 'ask')
        await ask('每周一到周五早上七点半晨练，帮我看下周一的日程')
        await call('weekly', 'create_alarm', weeklyAlarm)
        await expect(card).toContainText('07:30')
        await expect(card).toContainText('周五')
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.screenshot({ path: info.outputPath('weekly.png') })
        await card.getByText('确认', { exact: true }).click()
        expect((await result('weekly')).items[0].local).toBe('saved')
        await call('rules', 'list_reminders', { kind: 'all', offset: 0 }, false)
        expect((await result('rules')).data.items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ kind: 'alarm', nextLocal: '2026-12-15 07:30' }),
                expect.objectContaining({ kind: 'task', nextLocal: '2026-12-21 09:00' }),
            ]),
        )
        await call('agenda', 'calendar', { from: '2026-12-20', to: '2026-12-21', offset: 0 }, false)
        expect((await result('agenda')).data.items).toEqual([
            { kind: 'taskReminder', title: '待定', date: '2026-12-20', time: '11:00' },
            expect.objectContaining({ kind: 'task', title: '周会', reminder: '2026-12-21 09:00' }),
            { kind: 'reminder', date: '2026-12-21', title: '晨练', time: '07:30' },
        ])
        await call('past', 'create_alarm', { ...weeklyAlarm, repeat: 'once', weekdays: [], date: '2026-12-14' })
        expect((await result('past')).error).toBe('invalidOrUnavailable')
        await call('stale', 'set_task_reminder', { taskId, projectId, date: null, time: '10:00' })
        await expect(card).toContainText('10:00')
        await page.evaluate(() => (Reflect.get(window, 'fixture').board.projects[0].tasks[0].title = '变更中'))
        await card.getByText('确认', { exact: true }).click()
        expect((await result('stale')).items[0].local).toBe('conflict')
        await finish()
        await ask('再添加一次')
        await call('duplicateAlarm', 'create_alarm', weeklyAlarm)
        await card.getByText('确认', { exact: true }).click()
        expect((await result('duplicateAlarm')).items[0].local).toBe('exists')
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').reminders.rules)).toHaveLength(3)
        await finish()
    },
)

test(
    'workbench bookmark approvals, private URL parts, duplicates and read-only mode',
    { tag: ['@agent.assistant', '@agent.permission', '@bookmarks', '@reminders'] },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const { ask, call, result, card, finish, permission } = await openWorkbenchTools(page)
        const bookmark = { title: '参考文档', url: 'https://example.org/private?q=' + 'x'.repeat(100) + '#demo' }
        await selectWorkbenchMode(page, permission, 'read')
        await ask('只做查询')
        for (const [name, args] of [
            ['create_bookmark', bookmark],
            ['create_alarm', weeklyAlarm],
            ['set_task_reminder', {}],
        ] as const) {
            await call(name, name, args, false)
            expect(await result(name)).toEqual({ error: 'readOnly' })
        }
        await finish()
        await selectWorkbenchMode(page, permission, 'ask')
        await ask('保存书签')
        await call('bad', 'create_bookmark', { ...bookmark, url: 'https://user:pwd@example.org' })
        expect((await result('bad')).error).toBe('invalidOrUnavailable')
        await call('cancel', 'create_bookmark', { ...bookmark, url: 'https://example.net' })
        await card.getByText('取消', { exact: true }).click()
        expect(await result('cancel')).toEqual({ error: 'cancelled' })
        await call('mark', 'create_bookmark', bookmark)
        await page.setViewportSize(minimumViewport)
        await expect(card).toContainText(bookmark.url)
        expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        await page.screenshot({ path: info.outputPath('bookmark.png') })
        await card.getByText('确认', { exact: true }).press('Enter')
        expect((await result('mark')).items).toEqual([{ title: bookmark.title, local: 'saved' }])
        await call('search', 'list_bookmarks', { query: 'EXAMPLE', offset: 0 }, false)
        expect((await result('search')).data).toEqual({
            items: [{ title: '参考文档', site: 'example.org', folders: [] }],
            total: 1,
            nextOffset: null,
        })
        await finish()
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('保存同一网址')
        await call('again', 'create_bookmark', bookmark, false)
        expect((await result('again')).items[0].local).toBe('exists')
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').bookmarks.bookmarks)).toEqual([
            expect.objectContaining(bookmark),
        ])
        await finish()
    },
)

test(
    'workbench inventory follows offsets and detects task changes between pages',
    { tag: ['@agent.assistant', '@todos'] },
    async ({ page }) => {
        const { ask, call, result, permission, finish } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'read')
        await ask('列出所有任务')
        await page.evaluate(() => {
            Reflect.get(window, 'fixture').board.projects = [
                {
                    id: 'p',
                    title: '项目',
                    archived: false,
                    tasks: Array.from({ length: 65 }, (_, i) => ({
                        id: String(i),
                        title: '事项' + i,
                        completed: i === 64,
                        dueDate: null,
                        description: '不应发送',
                    })),
                },
                { id: 'old', title: '归档', archived: true, tasks: [{ id: 'x' }] },
            ]
        })
        await call('first', 'list_tasks', listTasks, false)
        const first = (await result('first')).data
        expect(first).toMatchObject({ total: 65, nextOffset: 64 })
        expect(JSON.stringify(first)).not.toContain('不应发送')
        await call('last', 'list_tasks', { ...listTasks, offset: first.nextOffset }, false)
        expect((await result('last')).data).toMatchObject({ items: [{ title: '事项64' }], nextOffset: null })
        await page.evaluate(() => Reflect.get(window, 'fixture').board.projects[0].tasks.pop())
        await call('changed', 'list_tasks', { ...listTasks, offset: first.nextOffset }, false)
        expect((await result('changed')).error).toBe('catalogChanged')
        await finish()
    },
)

test(
    'workbench approval cancels safely and recovers a lost receipt only once',
    { tag: ['@agent.assistant', '@agent.permission', '@todos', '@home-tasks', '@calendar'] },
    async ({ page }, info) => {
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        const { panel, ask, call, result, finish, writes, card } = await openWorkbenchTools(page)
        await panel.getByRole('button', { name: '今日安排', exact: true }).click()
        await expect(panel.locator('textarea')).toHaveValue(/今天的待办/)
        await expect(panel.locator('textarea')).toBeFocused()
        await expect(panel.locator('.question')).toHaveCount(0)
        await ask('下周一整理需求')
        const args = { tasks: [taskData('整理需求')] }
        await call('reject', 'create_tasks', args)
        await expect(card.getByLabel('标题')).toHaveValue('整理需求')
        await expect(card.locator('input[type=date]')).toHaveValue('2026-12-21')
        await page.screenshot({ path: info.outputPath('approve.png') })
        await card.getByText('取消', { exact: true }).click()
        expect(await result('reject')).toEqual({ error: 'cancelled' })
        expect(await writes()).toBe(0)
        await finish()
        await ask('确认下周一整理需求')
        await page.evaluate(() => (Reflect.get(window, 'fixture').lost = true))
        await call('create', 'create_tasks', args)
        await card.getByText('确认', { exact: true }).click()
        const saved = await result('create')
        expect(saved.items[0].local).toBe('saved')
        await call('duplicate', 'create_tasks', args)
        expect(await result('duplicate')).toEqual({ error: 'alreadyHandled', previous: saved })
        expect(await writes()).toBe(1)
        await call('today', 'today', {}, false)
        expect((await result('today')).data.items).toHaveLength(0)
        await call('range', 'range', { from: '2026-12-21', to: '2026-12-21' }, false)
        const items = (await result('range')).data.items
        expect(items).toHaveLength(1)
        expect(items[0].title).toBe('整理需求')
        await page.clock.setFixedTime(new Date(2026, 11, 21, 12))
        await call('later', 'today', {}, false)
        expect((await result('later')).data.items[0].id).toBe(items[0].id)
        await finish()
        await expect(panel.getByText('已保存到本机')).toBeVisible()
        await card.getByText('打开', { exact: true }).click()
        await expect(page.getByText('整理需求', { exact: true }).first()).toBeVisible()
        await page.keyboard.press('Escape')
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        await expect(calendar.locator('.calendar-task')).toHaveCount(1)
        await expect(calendar.locator('[data-day="2026-12-21"]').locator('..')).toContainText('整理需求')
        await page.getByRole('button', { name: '首页', exact: true }).click()
        const home = page.getByRole('region', { name: '首页', exact: true })
        await expect(home).toBeVisible()
        await expect(home.getByText('整理需求', { exact: true })).toHaveCount(0)
        await page.clock.setFixedTime(new Date(2026, 11, 21, 12))
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(home.getByText('整理需求', { exact: true })).toHaveCount(1)
    },
)

test(
    'workbench keeps the approved completion date when retrying after midnight',
    { tag: ['@agent.assistant', '@todos.sync'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 31, 23, 59, 45))
        const { permission, ask, call, result, card, writes } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('完成跨年核对')
        await call('new', 'create_tasks', { tasks: [taskData('跨年核对')] }, false)
        const task = (await result('new')).items[0]
        await call('done', 'complete_task', { taskId: task.id, projectId: task.projectId })
        await page.evaluate(() => (Reflect.get(window, 'fixture').failAt = 2))
        await card.getByText('确认', { exact: true }).click()
        await expect(card.getByText('保存失败')).toBeVisible()
        await page.clock.setFixedTime(new Date(2027, 0, 1, 0, 0, 5))
        await page.evaluate(() => (Reflect.get(window, 'fixture').lost = true))
        await card.getByText('仅重试失败项').click()
        expect((await result('done')).items[0]).toMatchObject({ local: 'saved', completed: true })
        expect(await writes()).toBe(3)
        const board = await page.evaluate(() => Reflect.get(window, 'fixture').board)
        expect(board.revision).toBe(2)
        expect(board.projects[0].tasks[0].completedOn).toBe('2026-12-31')
    },
)

test(
    'workbench limits read only and auto mode and reviews batches and Markdown notes',
    { tag: ['@agent.assistant', '@agent.permission', '@notes.editor', '@todos'] },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const { permission, ask, call, result, finish, writes, card } = await openWorkbenchTools(page)
        const args = { tasks: [taskData('A')] }
        await selectWorkbenchMode(page, permission, 'read')
        await ask('列出项目')
        await call('read', 'create_tasks', args, false)
        expect(await result('read')).toEqual({ error: 'readOnly' })
        expect(await writes()).toBe(0)
        await finish()
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('创建 A')
        await call('auto', 'create_tasks', args, false)
        const task = (await result('auto')).items[0]
        expect(task).toMatchObject({ local: 'saved', completed: false })
        await call(
            'move',
            'reschedule_task',
            { taskId: task.id, projectId: task.projectId, dueDate: '2026-12-22' },
            false,
        )
        expect((await result('move')).items[0].date).toBe('2026-12-22')
        await call('done', 'complete_task', { taskId: task.id, projectId: task.projectId }, false)
        expect((await result('done')).items[0]).toMatchObject({ local: 'saved', completed: true })
        await call('batch', 'create_tasks', { tasks: [taskData('B'), taskData('C'), taskData('D')] })
        await page.setViewportSize(minimumViewport)
        await card.getByLabel('标题').first().fill('C')
        await expect(card.getByText('确认', { exact: true })).toBeDisabled()
        await card.getByLabel('标题').first().fill('B edited')
        await card.getByRole('checkbox').last().uncheck()
        await page.screenshot({ path: info.outputPath('batch.png') })
        await page.evaluate(() => (Reflect.get(window, 'fixture').failAt = 5))
        await card.getByText('确认', { exact: true }).click()
        await expect(card.getByText('保存失败')).toBeVisible()
        await card.getByText('仅重试失败项').click()
        expect((await result('batch')).items.map((i: { local: string }) => i.local)).toEqual([
            'saved',
            'saved',
            'cancelled',
        ])
        for (const title of ['B', 'B edited', 'C', 'D']) {
            await call('duplicate' + title, 'create_tasks', { tasks: [taskData(title)] }, false)
            expect((await result('duplicate' + title)).error).toBe('alreadyHandled')
        }
        expect(await writes()).toBe(6)
        await finish()
        await selectWorkbenchMode(page, permission, 'ask')
        await ask('保存讨论为笔记')
        await call('note', 'create_note', { title: '讨论', markdown: '## 开发记录' })
        await expect(card.locator('pre')).toHaveText('## 开发记录')
        await page.evaluate(() => {
            const fixture = Reflect.get(window, 'fixture')
            fixture.notes.drafts.push({
                id: crypto.randomUUID(),
                documentId: crypto.randomUUID(),
                title: '未保存',
                markdown: '草稿保留',
                baseHash: '0'.repeat(64),
                updatedAt: Date.now(),
            })
            fixture.lost = true
        })
        await card.getByText('确认', { exact: true }).click()
        expect((await result('note')).items[0].local).toBe('saved')
        await call('duplicateNote', 'create_note', { title: '讨论', markdown: '## 开发记录' })
        expect((await result('duplicateNote')).error).toBe('alreadyHandled')
        const notes = await page.evaluate(() => Reflect.get(window, 'fixture').notes)
        expect(notes.library.entries).toHaveLength(1)
        expect(notes.drafts).toMatchObject([{ markdown: '草稿保留' }])
        expect(Object.values(notes.bodies)).toEqual(['## 开发记录'])
        await finish()
        await card.getByRole('button', { name: '打开', exact: true }).click()
        await expect(page.getByLabel('Markdown 正文')).toContainText('开发记录')
    },
)

test(
    'workbench deletion releases the matching approvals and provider changes cancel pending reviews',
    { tag: ['@agent.assistant', '@agent.history', '@agent.permission'] },
    async () => {
        const { createAgentChat } = await import('../../app/src/features/agent/chat')
        const { reactive } = await import('vue')
        const approved: boolean[] = []
        const replies: string[] = []
        const chat = createAgentChat(
            {
                list: async () => [],
                read: async () => [],
                manage: async () => {},
                send: async () => '',
                stop: async () => {},
                close: async () => {},
                replyTool: async (requestId) => {
                    replies.push(requestId)
                },
            },
            true,
            () => ({
                available: () => true,
                start: (mode) => ({
                    grant: { lease: 'guest', mode, today: '2026-12-25' },
                    async call(_call, review) {
                        const accepted = await review(
                            reactive({ items: [], projects: [], duplicate: () => false, open: () => {} }),
                        )
                        approved.push(accepted)
                        return {}
                    },
                }),
            }),
        )
        chat.bind(catalog('test', current))
        const wb = chat.workbench!
        function start(id: string) {
            wb.modes.set(id, 'read')
            const session = wb.start(id, id, () => true)!
            return { session, done: session.handle({ id, name: 'read_note', args: {}, review: true }) }
        }
        const first = start('one')
        wb.cards.get('one')![0].decide!(true)
        await first.done
        const second = start('two')
        await chat.manage(
            {
                id: 'one',
                title: 'one',
                profile: null,
                head: null,
                assistant: true,
                revision: 1,
                providerId: current.id,
                group: '',
                archived: false,
                hasImages: false,
                hasAttachments: false,
                version: 1,
                updated: 1,
            },
            { action: 'delete' },
        )
        expect([...wb.cards.keys()]).toEqual(['two'])
        expect([...wb.modes.keys()]).toEqual(['two'])
        chat.bind(catalog('changed', { ...current, id: 'other' }))
        expect(wb.cards.size).toBe(0)
        await second.done
        await second.session.handle({ id: 'late', name: 'read_note', args: {}, review: true })
        expect(approved).toEqual([true, false])
        expect(replies).toEqual(['one'])
        expect(wb.modes.size).toBe(0)
    },
)

test(
    'workbench drops an in-flight guest note read when the workspace changes',
    { tag: ['@agent.assistant', '@agent.permission', '@notes.sync'] },
    async () => {
        const { createWorkspace } = await import('../../app/src/shared/workspace')
        const { createNoteTools } = await import('../../app/src/features/notes/note-tools')
        const entry = { kind: 'document', id: 'note', hash: 'body', title: '测试', parentId: null, deletedAt: null }
        const result = { data: { library: { entries: [entry] }, drafts: [], bodies: { body: 'private' } } }
        let waiting = false
        let resume = () => {}
        const workspace = createWorkspace(async <T>(request: Record<string, unknown>) => {
            if (request.op === 'select')
                return {
                    id: request.mode,
                    lease: request.mode,
                    owner: request.mode === 'local' ? null : 'account',
                    settings: {},
                } as T
            if (waiting)
                await new Promise<void>((resolve) => {
                    resume = resolve
                })
            return result as T
        })
        await workspace.select('local')
        const tools = createNoteTools(
            {
                storage: workspace,
                volatileDrafts: new Map(),
                queueEditorWrite: async () => {
                    throw new Error('unexpected write')
                },
                committed: () => {},
                refresh: async () => {},
            },
            () => true,
        )
        const found = await tools.search('测试')
        const selected = tools.resolve(found.data!.items[0].reference)
        waiting = true
        const pending = tools.read(selected, 0)
        const resumeRead = resume
        const listing = tools.list(0)
        await workspace.select('copy')
        resumeRead()
        resume()
        await Promise.all([expect(pending).rejects.toThrow(), expect(listing).rejects.toThrow()])
        expect(() => tools.resolve(found.data!.items[0].reference)).toThrow()
    },
)

const readingPlan = {
    title: '晚间阅读',
    period: 'week',
    unit: 'times',
    target: 3,
    start: '2026-12-14',
    weeks: 8,
    weekdays: [1, 3, 5],
    activities: ['阅读', '摘抄', '复盘'],
    time: '20:30',
    markdown: '# 晚间阅读\n\n## 本周安排\n\n每周一、三、五各读一章。\n\n## 读书手记\n\n写下一句最想记住的话。',
}
test(
    'workbench creates a habit only after approval with a linked note and reminder',
    {
        tag: ['@agent.assistant', '@agent.permission', '@habits', '@notes.editor', '@reminders'],
    },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'bamboo'))
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        const { panel, permission, ask, call, result, finish, card, writes } = await openWorkbenchTools(page)
        await expect(panel.getByRole('button', { name: '创建习惯', exact: true })).toBeVisible()
        await page.screenshot({ path: info.outputPath('welcome.png') })
        await panel.getByRole('button', { name: '创建习惯', exact: true }).click()
        await expect(panel.locator('textarea').first()).toHaveValue('帮我创建一个习惯计划：')
        await selectWorkbenchMode(page, permission, 'read')
        await ask('查看阅读计划')
        await call('blocked', 'create_habit', readingPlan, false)
        expect(await result('blocked')).toEqual({ error: 'readOnly' })
        await finish()
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('帮我创建一个晚间阅读计划，每周一三五晚上八点半提醒，持续八周，附一份读书手记。')
        await call('bad', 'create_habit', { ...readingPlan, start: '2026-02-30' }, false)
        expect((await result('bad')).error).toBe('invalidOrUnavailable')
        await call('cancel', 'create_habit', { ...readingPlan, title: '取消的计划' }, false)
        await card.getByText('取消', { exact: true }).click()
        expect(await result('cancel')).toEqual({ error: 'cancelled' })
        await call('habit', 'create_habit', readingPlan, false)
        await expect(card).toContainText('每周 3 次')
        await expect(card).toContainText('周一 · 周三 · 周五')
        await expect(card).toContainText('20:30')
        await expect(card.locator('pre')).toHaveText(readingPlan.markdown)
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').habits.habits)).toHaveLength(0)
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').notes.library.entries)).toHaveLength(0)
        for (const size of [{ width: 1280, height: 900 }, minimumViewport]) {
            await page.setViewportSize(size)
            await card.getByText('确认', { exact: true }).scrollIntoViewIfNeeded()
            await expect(card.getByText('确认', { exact: true })).toBeInViewport()
            await expect(card.locator('.habit-summary')).toBeInViewport({ ratio: 0.98 })
            expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
            await page.screenshot({ path: info.outputPath('draft-' + size.width + '.png') })
        }
        await card.getByText('确认', { exact: true }).press('Enter')
        const saved = (await result('habit')).items[0]
        expect(saved).toMatchObject({
            title: readingPlan.title,
            local: 'saved',
            note: 'saved',
            plan: 'saved',
            reminder: 'saved',
        })
        expect(saved).not.toHaveProperty('id')
        expect(saved).not.toHaveProperty('markdown')
        await call('again', 'create_habit', { ...readingPlan, activities: [] }, false)
        expect((await result('again')).error).toBe('alreadyHandled')
        await finish()
        await ask('重复创建同名计划')
        await call('same', 'create_habit', readingPlan)
        await card.getByText('确认', { exact: true }).click()
        expect((await result('same')).items[0].local).toBe('exists')
        await finish()
        expect(await writes()).toBe(0)
        const data = await page.evaluate(() => {
            const { habits, notes, reminders } = Reflect.get(window, 'fixture')
            return {
                habits: habits.habits,
                notes: notes.library.entries,
                bodies: Object.values(notes.bodies),
                rules: reminders.rules,
            }
        })
        expect(data.notes).toHaveLength(1)
        expect(data.bodies).toEqual([readingPlan.markdown])
        expect(data.habits).toEqual([
            expect.objectContaining({
                title: readingPlan.title,
                plan: expect.objectContaining({
                    weeks: 8,
                    noteId: data.notes[0].id,
                    activities: readingPlan.activities,
                    weekdays: readingPlan.weekdays,
                }),
            }),
        ])
        expect(data.rules).toContainEqual(
            expect.objectContaining({ kind: 'habit', time: '20:30', target: data.habits[0].id }),
        )
        await panel.locator('.tool-review').getByRole('button', { name: '打开', exact: true }).first().click()
        await expect(page.locator('.plans-page .reading')).toContainText('本周安排')
        await expect(page.locator('.plans-page .habit-card')).toContainText('20:30')
    },
)
test(
    'workbench retries only the failed habit step and reuses the note after a lost receipt',
    {
        tag: ['@agent.assistant', '@habits', '@notes.sync', '@reminders'],
    },
    async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const { ask, call, result, finish, card } = await openWorkbenchTools(page)
        for (const failed of ['habits', 'reminders']) {
            await ask('创建阅读习惯')
            await call(failed, 'create_habit', { ...readingPlan, title: '阅读' + failed, markdown: null })
            await expect(card.locator('pre')).toContainText('阶段回顾')
            await page.evaluate((kind) => {
                const fixture = Reflect.get(window, 'fixture')
                fixture.failModule = kind
                fixture.loseReceipt = kind === 'habits' ? 'reminders' : 'habits'
                fixture.lost = true
            }, failed)
            await card.getByText('确认', { exact: true }).click()
            await expect(card).toContainText('笔记 · 已保存到本机')
            await expect(card).toContainText((failed === 'habits' ? '计划' : '提醒') + ' · 保存失败')
            await card.getByText('仅重试失败项').click()
            expect((await result(failed)).items[0]).toMatchObject({
                local: 'saved',
                plan: 'saved',
                note: 'saved',
                reminder: 'saved',
            })
            await finish()
        }
        const counts = await page.evaluate(() => {
            const { habits, notes, reminders } = Reflect.get(window, 'fixture')
            return [habits.habits.length, notes.library.entries.length, reminders.rules.length]
        })
        expect(counts).toEqual([2, 2, 2])
    },
)
test(
    'workbench shares only habit aggregates within the requested dates and current cycle',
    { tag: ['@agent.assistant', '@habits'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        const { permission, ask, call, result, finish } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'read')
        await ask('统计最近一个月阅读打卡')
        await page.evaluate(() => {
            const habit = {
                id: 'private',
                title: '阅读',
                period: 'week',
                unit: 'minutes',
                target: 60,
                paused: true,
                plan: {
                    start: '2026-11-30',
                    weeks: 0,
                    weekdays: [0, 1, 2, 3, 4, 5, 6],
                    noteId: 'reading-note',
                    sections: ['', '', '', '', '', '', ''],
                    activities: ['阅读'],
                    pinned: false,
                    archived: false,
                },
                records: [
                    ['2026-11-30', 5],
                    ['2026-12-13', 10],
                    ['2026-12-14', 20],
                    ['2026-12-14', 15],
                    ['2026-12-15', 42],
                    ['2026-12-14', 77],
                ].map(([date, amount], i) => ({ date, amount, id: String(i) })),
            }
            Reflect.get(window, 'fixture').seedHabits({
                habits: [habit, { ...habit, id: 'hidden', title: '已删除' }],
                deletedIds: ['hidden'],
                removedCheckIns: ['private/5'],
            })
        })
        const args = { from: '2026-11-30', to: '2026-12-31', query: null }
        await call('stats', 'habit_stats', args, false)
        expect((await result('stats')).data.items).toEqual([
            {
                title: '阅读',
                unit: 'minutes',
                activities: ['阅读'],
                paused: true,
                days: 3,
                amount: 50,
                currentCycle: { period: 'week', target: 60, start: '2026-12-14', amount: 35 },
            },
        ])
        await call('bad', 'habit_stats', { ...args, from: '2026-02-30' }, false)
        expect(await result('bad')).toEqual({ error: 'invalidRange' })
        await call('empty', 'habit_stats', { ...args, query: '跑步' }, false)
        expect((await result('empty')).data.items).toEqual([])
        await finish()
    },
)

test(
    'workbench previews and saves one approved check-in with the user summary',
    { tag: ['@agent.assistant', '@agent.permission', '@habits'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        const { permission, ask, call, result, finish, card } = await openWorkbenchTools(page)
        await page.evaluate(() => {
            Reflect.get(window, 'fixture').seedHabits({
                habits: [
                    {
                        id: 'fitness-plan',
                        title: '健身',
                        period: 'week',
                        unit: 'times',
                        target: 3,
                        paused: false,
                        plan: {
                            start: '2026-12-14',
                            weeks: 0,
                            weekdays: [0, 1, 2, 3, 4, 5, 6],
                            noteId: 'fitness-note',
                            sections: ['', '', '', '', '', '', ''],
                            activities: ['力量训练'],
                            pinned: false,
                            archived: false,
                        },
                        records: [],
                    },
                ],
            })
        })
        const args = {
            title: '健身',
            amount: 1,
            activity: '力量训练',
            reflection: '饮食：燕麦和鸡蛋。运动消耗：320 千卡。',
        }
        await selectWorkbenchMode(page, permission, 'read')
        await ask('记录今天健身和饮食，运动消耗 320 千卡')
        await call('read-only', 'check_in_habit', args, false)
        expect(await result('read-only')).toEqual({ error: 'readOnly' })
        await finish()

        await selectWorkbenchMode(page, permission, 'auto')
        await ask('帮我记今天的健身打卡')
        await call('cancel-check-in', 'check_in_habit', args)
        await expect(card.locator('pre')).toHaveText(args.reflection)
        await expect(card).toContainText('2026-12-14')
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').habits.habits[0].records)).toEqual([])
        await card.getByText('取消', { exact: true }).click()
        expect(await result('cancel-check-in')).toEqual({ error: 'cancelled' })
        await finish()

        await ask('我今天吃了燕麦和鸡蛋，健身消耗 320 千卡，帮我打卡')
        await page.evaluate(() => (Reflect.get(window, 'fixture').loseReceipt = 'habits'))
        await call('check-in', 'check_in_habit', args)
        await expect(card.locator('pre')).toHaveText(args.reflection)
        await expect(card).toContainText('力量训练')
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').habits.habits[0].records)).toEqual([])
        await card.getByText('确认', { exact: true }).click()
        expect((await result('check-in')).items[0]).toMatchObject({ title: '健身', date: '2026-12-14', local: 'saved' })
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').habits.habits[0].records)).toEqual([
            expect.objectContaining({
                date: '2026-12-14',
                amount: 1,
                activity: '力量训练',
                reflection: args.reflection,
            }),
        ])
        await call('repeat', 'check_in_habit', args, false)
        expect((await result('repeat')).error).toBe('alreadyHandled')
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').habits.habits[0].records)).toHaveLength(1)
        await finish()
    },
)

test(
    'workbench refuses ambiguous and paused plans and records stated minutes',
    { tag: ['@agent.assistant', '@habits'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        const { ask, call, result, finish, card } = await openWorkbenchTools(page)
        const plan = {
            title: '跑步',
            period: 'week',
            unit: 'minutes',
            target: 120,
            paused: false,
            plan: {
                start: '2026-12-14',
                weeks: 0,
                weekdays: [0, 1, 2, 3, 4, 5, 6],
                noteId: 'run-note',
                sections: ['', '', '', '', '', '', ''],
                activities: ['户外跑步'],
                pinned: false,
                archived: false,
            },
            records: [],
        }
        const args = { title: '跑步', amount: 35, activity: '户外跑步', reflection: '完成 35 分钟慢跑。' }
        await ask('帮我记录跑步打卡')
        await page.evaluate((value) => {
            Reflect.get(window, 'fixture').seedHabits({
                habits: [
                    { ...value, id: 'one' },
                    { ...value, id: 'two' },
                ],
            })
        }, plan)
        await call('ambiguous', 'check_in_habit', args, false)
        expect(await result('ambiguous')).toEqual({ error: 'ambiguousHabit' })

        await page.evaluate((value) => {
            Reflect.get(window, 'fixture').seedHabits({ habits: [{ ...value, id: 'paused', paused: true }] })
        }, plan)
        await call('paused', 'check_in_habit', args, false)
        expect(await result('paused')).toEqual({ error: 'habitUnavailable' })

        await page.evaluate((value) => {
            Reflect.get(window, 'fixture').seedHabits({ habits: [{ ...value, id: 'active' }] })
        }, plan)
        await call('minutes', 'check_in_habit', args, false)
        await expect(card).toContainText('35 分钟')
        await card.getByText('确认', { exact: true }).click()
        expect((await result('minutes')).items[0].local).toBe('saved')
        expect(await page.evaluate(() => Reflect.get(window, 'fixture').habits.habits[0].records)).toEqual([
            expect.objectContaining({
                date: '2026-12-14',
                amount: 35,
                activity: '户外跑步',
                reflection: args.reflection,
            }),
        ])
        await finish()
    },
)

test(
    'workbench lists note titles across folders and pages without granting body access',
    { tag: ['@agent.assistant', '@agent.permission', '@notes.editor', '@notes.sync'] },
    async ({ page }) => {
        const { permission, ask, call, result, finish, card } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'read')
        await ask('查看所有笔记，给出文件夹和对应笔记的分类建议，不要修改')
        const list = async (id: string, offset: number) => {
            await call(id, 'list_notes', { offset }, false)
            return result(id)
        }
        expect(await list('empty', 0)).toEqual({ data: { total: 0, nextOffset: null, items: [] } })
        await page.evaluate(() => {
            const base = { parentId: null, deletedAt: null, updatedAt: 1 }
            const folder = { ...base, kind: 'folder', hash: null }
            const entries = Array.from({ length: 42 }, (_, rank) => ({
                ...base,
                id: 'doc-' + rank,
                kind: 'document',
                hash: 'body',
                rank,
                title: rank < 2 ? '计划' : '笔记' + rank,
                parentId: rank === 1 ? 'child' : null,
            }))
            Reflect.get(window, 'fixture').seedNotes({
                library: {
                    entries: [
                        ...entries,
                        { ...folder, id: 'root', title: '学习' },
                        { ...folder, id: 'child', parentId: 'root', title: '项目' },
                        { ...folder, id: 'trash', title: '回收站', deletedAt: 1 },
                        { ...entries[0], id: 'gone', parentId: 'trash', title: '已删除' },
                        { ...entries[0], id: 'missing', hash: 'missing', title: '未下载' },
                    ],
                },
                drafts: [],
                bodies: { body: '不应发送的正文' },
            })
        })
        expect((await list('negative', -1)).error).toBe('invalidOffset')
        const first = (await list('first', 0)).data
        expect(first).toEqual({
            total: 42,
            nextOffset: 40,
            items: Array.from({ length: 40 }, (_, rank) => ({
                title: rank < 2 ? '计划' : '笔记' + rank,
                folder: rank === 1 ? ['学习', '项目'] : [],
            })),
        })
        expect(await list('last', first.nextOffset)).toEqual({
            data: {
                total: 42,
                nextOffset: null,
                items: [
                    { title: '笔记40', folder: [] },
                    { title: '笔记41', folder: [] },
                ],
            },
        })
        await call('no-ref', 'read_note', { reference: 'doc-1', offset: 0 })
        expect((await result('no-ref')).error).toBe('invalidOrUnavailable')
        await expect(card).toHaveCount(0)
        await page.evaluate(() => Reflect.get(window, 'fixture').notes.drafts.push({ documentId: 'doc-2' }))
        expect((await list('changed', 40)).error).toBe('catalogChanged')
        expect((await list('restart', 0)).data.total).toBe(41)
        await finish()
        await ask('重新查看目录')
        expect((await list('another-turn', 40)).error).toBe('invalidOffset')
        await finish()
    },
)

test(
    'workbench note references expire each turn and never share drafts, trash or protected notes',
    { tag: ['@agent.assistant', '@agent.permission', '@notes.editor', '@notes.sync'] },
    async ({ page }, info) => {
        const { permission, ask, call, result, finish, card } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('准备测试笔记')
        const markdown = '字'.repeat(7999) + '🧪末尾'
        await call('seed', 'create_note', { title: '验收日志', markdown }, false)
        expect((await result('seed')).items[0].local).toBe('saved')
        await finish()
        await page.evaluate(() => {
            const data = Reflect.get(window, 'fixture').notes
            const base = data.library.entries[0]
            for (const name of ['加密', '废纸篓', '草稿', '子项']) {
                data.library.entries.push({
                    ...base,
                    title: '验收' + name,
                    id: name,
                    hash: name,
                    deletedAt: name === '废纸篓' ? 1 : null,
                    parentId: name === '子项' ? '废纸篓' : null,
                })
                data.bodies[name] = name === '加密' ? 'aye:encrypted-note:1:x:y:z:k' : 'secret'
            }
            data.drafts.push({ documentId: '草稿', markdown: 'secret' })
        })
        await selectWorkbenchMode(page, permission, 'read')
        await ask('查找验收日志并读取正文')
        await call('inventory', 'list_notes', { offset: 0 }, false)
        expect(await result('inventory')).toEqual({
            data: { items: [{ title: '验收日志', folder: [] }], total: 1, nextOffset: null },
        })
        await call('search', 'search_notes', { query: '验收' }, false)
        const results = await result('search')
        expect(results).toEqual({
            data: { items: [{ title: '验收日志', reference: expect.any(String) }], truncated: false },
        })
        const reference = results.data.items[0].reference
        await call('forged', 'read_note', { reference: '加密', offset: 0 })
        expect(await result('forged')).toEqual({ error: 'invalidOrUnavailable' })
        await call('read', 'read_note', { reference, offset: 0 })
        await expect(card).toContainText('将笔记正文发送给当前供应商')
        await expect(card).not.toContainText('末尾')
        await page.setViewportSize(minimumViewport)
        await page.screenshot({ path: info.outputPath('read-note.png') })
        await card.getByText('确认', { exact: true }).click()
        expect((await result('read')).data).toEqual({
            title: '验收日志',
            markdown: markdown.slice(0, -2),
            nextOffset: 8000,
        })
        await call('second', 'read_note', { reference, offset: 8000 })
        expect((await result('second')).data).toEqual({ title: '验收日志', markdown: '末尾', nextOffset: null })
        await call('write', 'append_note', { reference, markdown: '禁止写入' })
        expect(await result('write')).toEqual({ error: 'readOnly' })
        await finish()
        await ask('再次查询')
        await call('expired', 'read_note', { reference, offset: 0 })
        expect(await result('expired')).toEqual({ error: 'invalidOrUnavailable' })
        await call('again', 'search_notes', { query: '验收' }, false)
        const next = (await result('again')).data.items[0].reference
        await call('reject', 'read_note', { reference: next, offset: 0 })
        await card.getByText('取消', { exact: true }).click()
        expect(await result('reject')).toEqual({ error: 'cancelled' })
        await call('repeat', 'read_note', { reference: next, offset: 0 })
        expect(await result('repeat')).toEqual({ error: 'cancelled' })
        await finish()
    },
)

test(
    'workbench appends once after review and rechecks drafts and versions at commit',
    { tag: ['@agent.assistant', '@agent.permission', '@notes.editor', '@notes.sync'] },
    async ({ page }, info) => {
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        const { permission, ask, call, result, finish, card } = await openWorkbenchTools(page)
        await selectWorkbenchMode(page, permission, 'auto')
        await ask('给开发日志追加记录')
        await call('seed', 'create_note', { title: '开发日志', markdown: '原文' }, false)
        const id = (await result('seed')).items[0].id
        await call('search', 'search_notes', { query: '开发日志' }, false)
        const reference = (await result('search')).data.items[0].reference
        await call('read', 'read_note', { reference, offset: 0 }, false)
        expect((await result('read')).data.markdown).toBe('原文')
        const args = { reference, markdown: '**新段落**' }
        await call('append', 'append_note', args, false)
        await expect(card).toContainText('追加到笔记')
        await expect(card.locator('pre')).toHaveText(args.markdown)
        await page.screenshot({ path: info.outputPath('append-note.png') })
        await page.evaluate(() => (Reflect.get(window, 'fixture').lost = true))
        await card.getByText('确认', { exact: true }).click()
        expect((await result('append')).items[0]).toMatchObject({ id, local: 'saved' })
        await call('again', 'append_note', args, false)
        expect((await result('again')).error).toBe('alreadyHandled')
        await call('stale', 'read_note', { reference, offset: 0 }, false)
        expect(await result('stale')).toEqual({ error: 'invalidOrUnavailable' })
        await call('search2', 'search_notes', { query: '日志' }, false)
        const next = (await result('search2')).data.items[0].reference
        await call('race', 'append_note', { reference: next, markdown: '冲突' })
        await expect(card).toContainText('冲突')
        await page.evaluate(
            (documentId) => Reflect.get(window, 'fixture').notes.drafts.push({ documentId, markdown: '用户草稿' }),
            id,
        )
        await card.getByText('确认', { exact: true }).click()
        expect((await result('race')).items[0].local).toBe('conflict')
        const notes = await page.evaluate(() => Reflect.get(window, 'fixture').notes)
        expect(Object.values(notes.bodies)).toEqual(['原文\n\n**新段落**'])
        expect(notes.drafts[0].markdown).toBe('用户草稿')
        await finish()
    },
)

test(
    'workbench rejects stale writes, cancels approvals on stop and ignores late calls',
    { tag: ['@agent.assistant', '@agent.permission', '@todos'] },
    async ({ page }) => {
        const { panel, ask, call, result, finish, writes, card } = await openWorkbenchTools(page)
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
        await ask('新增待办')
        await call('expired', 'create_tasks', { tasks: [taskData('审批超时')] })
        await expect(card.getByText('确认', { exact: true })).toBeVisible()
        await page.clock.setFixedTime(new Date(2026, 11, 14, 12, 1, 1))
        await card.getByText('确认', { exact: true }).click()
        expect(await result('expired')).toEqual({ error: 'cancelled' })
        expect(await writes()).toBe(0)
        await finish()
        await ask('新增待办')
        await call('stale', 'create_tasks', { tasks: [taskData('A')] })
        await page.evaluate(() => (Reflect.get(window, 'fixture').conflict = true))
        await card.getByText('确认', { exact: true }).click()
        expect((await result('stale')).items[0].local).toBe('conflict')
        await expect(card.getByText('内容已变化，请核对')).toBeVisible()
        await finish()
        await ask('新建笔记')
        await call('pending', 'create_note', { title: '讨论', markdown: '取消内容' })
        await expect(card.getByText('确认', { exact: true })).toBeVisible()
        await panel.getByRole('button', { name: '停止生成', exact: true }).click()
        await page.evaluate(() => Reflect.get(window, 'chat').reject('stopped'))
        await expect(card.getByText('已取消')).toBeVisible()
        await call('late', 'create_tasks', { tasks: [taskData('late')] }, false)
        expect(await writes()).toBe(0)
        await expect(panel.getByText('late', { exact: true })).toHaveCount(0)
    },
)

for (const theme of ['default', 'carbon'])
    test(
        `team activity shows approvals and returns from a single background notification · ${theme}`,
        { tag: ['@agent.teams', '@agent.project', '@agent.sidebar'] },
        async ({ page }, info) => {
            const project = { id: 'activity-project', path: 'D:/团队后台项目', serviceId: null }
            const team = { name: '后台团队', members: [] }
            const work: ProjectWork = {
                id: 'activity',
                projectId: project.id,
                directory: project.path,
                objective: '为后台任务保留原会话',
                service: 'fixture',
                model: 'fixture',
                status: 'planning',
                paths: [],
                team,
                check: { type: 'written' },
                steps: [],
                edits: [],
                approval: null,
                expires: 0,
                failure: null,
                checkResult: null,
            }
            const approval: ProjectWork = {
                ...work,
                id: 'approval',
                objective: '等待审批的任务',
                status: 'awaitingEdit',
                approval: 'approval-token',
            }
            const all = [work, approval]
            let unread = false
            let claimed = false
            let reads = 0
            let holdSnapshot: ((snapshot: TeamActivity[]) => void) | undefined
            let holdNextSnapshot = false
            let canRead = false
            const acknowledgements: string[] = []
            const stops: unknown[] = []
            await page.exposeFunction(
                'providerRequest',
                (command: string, args: { workId: string; action: string; decision: string; approval?: string }) => {
                    if (command === 'open_agent_provider') return catalog('editor', current)
                    if (command === 'list_agent_projects') return { projects: [project], services: [current] }
                    if (command === 'list_agent_project_work') return all
                    if (command === 'list_agent_team_activity') {
                        ++reads
                        if (holdNextSnapshot) {
                            holdNextSnapshot = false
                            return new Promise<TeamActivity[]>((resolve) => (holdSnapshot = resolve))
                        }
                        return all
                            .filter((task) => task.status !== 'cancelled' && (task.status !== 'completed' || unread))
                            .map((task): TeamActivity => ({
                                id: task.id,
                                objective: task.objective,
                                projectId: task.projectId,
                                status: task.status,
                                unread: task.id === work.id && unread,
                                notify: task.id === work.id && unread && !claimed,
                                steps: [{ id: 'step', objective: '审查输出', status: task.status }],
                            }))
                    }
                    if (command === 'acknowledge_agent_team_result') {
                        expect(args.workId).toBe(work.id)
                        acknowledgements.push(args.action)
                        if (args.action === 'notify' && unread && !claimed) {
                            claimed = true
                            return true
                        }
                        if (args.action === 'read' && unread) {
                            if (!canRead) return false
                            unread = false
                            return true
                        }
                        return false
                    }
                    if (command === 'decide_agent_project_work') {
                        stops.push([args.workId, args.approval, args.decision])
                        approval.status = 'cancelled'
                        return approval
                    }
                },
            )
            await page.setViewportSize(theme === 'carbon' ? minimumViewport : { width: 1280, height: 900 })
            if (theme === 'carbon') {
                await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
                await page.emulateMedia({ reducedMotion: 'reduce' })
            }
            await page.addInitScript(() => {
                Reflect.set(window, 'fixtureForeground', true)
                Object.defineProperty(document, 'hasFocus', { value: () => Reflect.get(window, 'fixtureForeground') })
            })
            const wake = (focused: boolean) =>
                page.evaluate((focused) => {
                    Reflect.set(window, 'fixtureForeground', focused)
                    window.dispatchEvent(new Event(focused ? 'focus' : 'blur'))
                }, focused)
            await openAgent(page, async () => installed)
            await switchMode(page, '开发')
            await agentSidebar(page).getByRole('button', { name: work.objective }).click()
            await expect(page.getByRole('heading', { name: work.objective, level: 1 })).toBeVisible()
            async function leaveEngineering() {
                await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台' }).click()
                await page
                    .getByRole('navigation', { name: '工作台二级导航' })
                    .getByRole('button', { name: '首页' })
                    .click()
                await expect(page.locator('.project-work')).toBeHidden()
            }
            await leaveEngineering()
            const trigger = page.getByRole('button', { name: /^团队任务/ })
            await expect(trigger).toHaveAccessibleName('团队任务（2 项）')
            await trigger.press('Enter')
            const dialog = page.getByRole('dialog', { name: '团队任务', exact: true })
            const pending = dialog.getByRole('listitem').filter({ hasText: approval.objective })
            const review = pending.getByRole('button', { name: '查看待审批' })
            await expect(review).toBeVisible()
            await expect(dialog.getByText('审查输出', { exact: false })).toHaveCount(2)
            await expect(dialog.locator('details[open]')).toHaveCount(0)
            await expect(pending).toHaveCSS('row-gap', '4px')
            await page.screenshot({ path: info.outputPath('team-activity.png') })
            await review.press('Enter')
            await expect(dialog).toBeHidden()
            await expect(page.getByRole('heading', { name: approval.objective, level: 1 })).toBeVisible()
            await leaveEngineering()
            await trigger.press('Enter')
            await pending.getByRole('button', { name: '停止任务' }).press('Enter')
            await expect(pending).toHaveCount(0)
            expect(stops).toEqual([[approval.id, 'approval-token', 'cancel']])
            await page.keyboard.press('Escape')
            await expect(trigger).toBeFocused()

            work.status = 'completed'
            unread = true
            const previous = reads
            await wake(false)
            await expect.poll(() => reads).toBeGreaterThan(previous)
            expect(acknowledgements).toEqual([])
            await wake(true)
            const message = page.locator('#workspace-alarm-stack').getByRole('button', { name: '打开原会话' })
            await expect(message).toBeVisible()
            await wake(true)
            await expect(message).toHaveCount(1)
            expect(acknowledgements).toEqual(['notify'])
            if (theme === 'carbon') {
                await trigger.press('Enter')
                await dialog.getByRole('button', { name: '打开原会话' }).press('Enter')
            } else {
                await message.press('Enter')
            }
            await expect(page.getByRole('heading', { name: work.objective, level: 1 })).toBeVisible()
            await expect(page.locator('.project-work').getByText('任务已结束', { exact: true }).first()).toBeVisible()
            await expect.poll(() => acknowledgements.includes('read')).toBe(true)
            await expect(trigger).toHaveAccessibleName('团队任务（1 项）')
            canRead = true
            await wake(true)
            await expect.poll(() => unread).toBe(false)
            expect(acknowledgements.filter((action) => action === 'notify')).toHaveLength(1)
            await expect(trigger).toHaveAccessibleName('团队任务')
            await expect(message).toHaveCount(0)

            const beforeSwitchActions = [...acknowledgements]
            holdNextSnapshot = true
            await wake(true)
            await expect.poll(() => !!holdSnapshot).toBe(true)
            const beforeSwitch = reads
            await page.evaluate(() =>
                window.dispatchEvent(
                    new StorageEvent('storage', {
                        key: 'aye.account.service-origin',
                        newValue: 'https://next.example',
                    }),
                ),
            )
            await expect.poll(() => reads).toBeGreaterThan(beforeSwitch)
            holdSnapshot?.([
                {
                    id: 'old-task',
                    projectId: project.id,
                    objective: '旧服务的后台结果',
                    status: 'completed',
                    unread: true,
                    notify: true,
                    steps: [],
                },
            ])
            await trigger.press('Enter')
            await expect(dialog).toBeVisible()
            await expect(dialog.getByRole('listitem')).toHaveCount(0)
            await expect(message).toHaveCount(0)
            expect(acknowledgements).toEqual(beforeSwitchActions)
        },
    )

for (const theme of ['default', 'carbon'])
    test(
        `engineering teams preserve their reports and require a fresh selection · ${theme}`,
        { tag: ['@agent.teams', '@agent.project', '@agent.composer', '@agent.permission'] },
        async ({ page }, info) => {
            const project = { id: 'one', path: 'D:/工程团队演示项目', serviceId: null }
            const members = [
                { id: 'lead', name: '方案负责人', role: 'lead' as const, model: 'plan', instructions: 'lead only' },
                { id: 'dev', name: '前端开发', role: 'developer' as const, model: '', instructions: 'private' },
            ]
            const library: AgentTeamLibrary = {
                version: 2,
                data: {
                    teams: [
                        { id: 'team', name: '工程团队', members },
                        { id: 'disabled', name: '停用团队', enabled: false, members },
                        {
                            id: 'unavailable',
                            name: '缺少模型的团队',
                            members: [{ ...members[0], model: 'unavailable' }],
                        },
                    ],
                },
            }
            const service = { ...current, version: 1, models: ['plan', current.model] }
            const tasks: ProjectWork[] = []
            const submissions: WorkInput[] = []
            const cancelled: string[] = []
            const reconciled: string[] = []
            await page.exposeFunction('testWorkspace', ({ op, kind }: { op: string; kind: string }) => {
                if (op === 'select') return { id: 'guest', lease: 'team-lease', owner: null, settings: {} }
                if (op === 'board') return { revision: 0, projects: [] }
                if (op === 'readObject' && kind === 'agentTeams') return library
                return null
            })
            await page.exposeFunction(
                'providerRequest',
                (command: string, args: { input: WorkInput; workId: string; decision: WorkDecision }) => {
                    if (command === 'open_agent_provider') return catalog('editor', service)
                    if (command === 'list_agent_projects') return { projects: [project], services: [service] }
                    if (command === 'list_agent_project_work') return tasks
                    if (command === 'list_agent_project_files')
                        return [
                            { path: 'README.md', size: 123 },
                            { path: 'test.wasm', size: 10 },
                        ]
                    if (command === 'start_agent_project_work') {
                        const { team, ...input } = args.input
                        submissions.push(args.input)
                        if (team?.version !== library.version) throw 'stale'
                        tasks.push({
                            ...input,
                            id: 'team-work',
                            directory: project.path,
                            service: service.name,
                            model: 'plan',
                            team: {
                                name: '工程团队',
                                members: members.map(({ id, name, role, model }) => ({
                                    id,
                                    name,
                                    role,
                                    model: model || service.model,
                                })),
                            },
                            status: 'planning',
                            steps: [],
                            edits: [],
                            approval: null,
                            expires: 0,
                            failure: null,
                            checkResult: null,
                        })
                        return tasks[0]
                    }
                    if (command === 'decide_agent_project_work' && args.decision === 'cancel') {
                        cancelled.push(args.workId)
                        tasks[0].status = 'cancelled'
                        tasks[0].approval = null
                        if (tasks[0].teamPlan) tasks[0].teamPlan.integrating = false
                        return tasks[0]
                    }
                    if (command === 'decide_agent_project_work' && args.decision === 'reconcile') {
                        const task = tasks.find((item) => item.id === args.workId)
                        expect(task?.status).toBe('interrupted')
                        reconciled.push(args.workId)
                        return task
                    }
                },
            )
            await page.setViewportSize({ width: 1280, height: 900 })
            if (theme === 'carbon') await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
            await openAgent(page, async () => installed)
            await switchMode(page, '开发')
            await page.keyboard.press('Escape')
            const panel = page.locator('.project-work')
            const draft = panel.getByLabel('任务说明')
            const objective = '先整理工程方案'
            const teamButton = panel.getByRole('button', { name: /^执行方式：/ })
            await expect(teamButton).toHaveAccessibleName('执行方式：单人')
            await expect(panel.getByRole('button', { name: '完全访问', exact: true })).toBeVisible()
            await draft.fill(objective)
            await teamButton.press('Enter')
            await expect(page.getByRole('menuitemradio', { name: '单人', exact: true })).toBeFocused()
            await expect(page.getByRole('menuitemradio', { name: /^停用团队/ })).toBeDisabled()
            await expect(page.getByRole('menuitemradio', { name: /^缺少模型的团队/ })).toBeDisabled()
            await page.keyboard.press('ArrowDown')
            await expect(page.getByRole('menuitemradio', { name: /^工程团队/ })).toBeFocused()
            await page.keyboard.press('Enter')
            await expect(teamButton).toBeFocused()
            await expect(teamButton).toHaveAccessibleName('执行方式：工程团队')
            await expect(panel.getByRole('button', { name: '完全访问', exact: true })).toHaveCount(0)
            await expect(panel.locator('.composer-choices')).toHaveCount(0)
            await expect(page.getByRole('button', { name: '本机记忆', exact: true })).toHaveCount(0)
            await page.screenshot({ path: info.outputPath('engineering-team-wide.png') })

            await page.setViewportSize(minimumViewport)
            await page.emulateMedia({ reducedMotion: 'reduce' })
            const submit = panel.getByRole('button', { name: '启动团队', exact: true })
            await expect(teamButton).toBeInViewport()
            await expect(submit).toBeInViewport()
            await panel.getByRole('button', { name: '添加项目文件', exact: true }).click()
            const picker = page.getByRole('dialog', { name: '添加项目文件', exact: true })
            await expect(picker.getByRole('button', { name: 'test.wasm' })).toBeDisabled()
            await picker.getByRole('button', { name: 'README.md' }).click()
            await picker.getByRole('button', { name: /^完成/ }).click()
            library.version++
            await submit.click()
            await expect(panel.getByText('团队配置已变化，请重新选择团队。')).toBeVisible()
            await expect(draft).toHaveValue(objective)
            await expect(submit).toBeDisabled()
            await expect(teamButton).toHaveAccessibleName('执行方式：工程团队')
            await teamButton.press('Enter')
            await page.getByRole('menuitemradio', { name: /^工程团队/ }).press('Enter')
            await submit.click()
            const receipt = panel.getByRole('region', { name: '工程团队', exact: true })
            await expect(receipt).toContainText('方案负责人')
            await expect(receipt).toContainText('plan')
            await expect(receipt.getByText('前端开发')).toBeHidden()
            await receipt.getByText('其他成员（1）').press('Enter')
            await expect(receipt.getByText('未派工')).toBeVisible()
            expect(submissions).toHaveLength(2)
            expect(submissions[1]).toEqual({
                projectId: 'one',
                enqueue: false,
                objective,
                paths: ['README.md'],
                team: { id: 'team', version: library.version, lease: 'team-lease' },
                access: 'read',
                permission: 'ask',
                choice: {
                    providerId: service.id,
                    version: service.version,
                    model: service.model,
                    effort: service.effort,
                },
                check: { type: 'written' },
            })
            const work = tasks[0]
            work.team?.members.push(
                { id: 'reviewer', name: '并行审查成员', role: 'reviewer', model: 'plan' },
                { id: 'tester', name: '并行测试成员', role: 'tester', model: 'plan' },
            )
            work.teamPlan = {
                steps: [
                    { id: 'review', memberId: 'reviewer', objective: '核对工程文件' },
                    { id: 'test', memberId: 'tester', objective: '验证文件内容' },
                ].map((step) => ({
                    ...step,
                    dependsOn: [],
                    paths: ['README.md'],
                    acceptance: ['核对返回值'],
                    attempt: 1,
                    status: 'planning',
                })),
            }
            await page.evaluate(() => window.dispatchEvent(new Event('focus')))
            const activeMembers = receipt.locator(':scope > .member')
            await expect(activeMembers).toHaveCount(2)
            await expect(activeMembers.nth(0)).toContainText('并行审查成员')
            await expect(activeMembers.nth(1)).toContainText('并行测试成员')
            await expect(panel.getByRole('button', { name: '取消任务', exact: true })).toHaveCount(1)
            await page.setViewportSize({ width: 1280, height: 900 })
            await page.screenshot({ path: info.outputPath('engineering-team-parallel-wide.png') })
            await page.setViewportSize(minimumViewport)
            await expect(activeMembers.nth(1)).toBeInViewport()
            await page.screenshot({ path: info.outputPath('engineering-team-minimum.png') })
            work.status = 'awaitingEdit'
            work.approval = 'worktree-approval'
            work.teamPlan.integrating = true
            work.teamPlan.worktrees = ['C:/Aye/team/member-1', 'C:/Aye/team/member-2']
            work.edits = [
                { path: 'README.md', before: '旧说明', after: '新说明', state: 'pending' },
                { path: 'file.txt', before: '旧内容', after: '新内容', state: 'pending' },
            ]
            await page.evaluate(() => window.dispatchEvent(new Event('focus')))
            const apply = panel.getByRole('button', { name: '批准写入原工程', exact: true })
            await expect(apply).toBeVisible()
            const diff = panel.getByRole('button', { name: '查看差异', exact: true })
            await diff.press('Enter')
            const review = page.getByRole('complementary', { name: '变更' })
            await expect(review).toContainText('新说明')
            await expect(review).toContainText('新内容')
            await expect(review.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
            await page.screenshot({ path: info.outputPath('engineering-team-worktree-narrow.png') })
            await page.setViewportSize({ width: 1280, height: 900 })
            await page.screenshot({ path: info.outputPath('engineering-team-worktree-wide.png') })
            await page.keyboard.press('Escape')
            await expect(diff).toBeFocused()
            await panel.getByRole('button', { name: '取消任务', exact: true }).last().press('Enter')
            await expect(receipt.getByText('已取消')).toBeVisible()
            await receipt.getByText('保留的 Git 工作树', { exact: true }).press('Enter')
            await expect(receipt.getByText('C:/Aye/team/member-2', { exact: true })).toBeVisible()
            await expect(panel.getByLabel('任务说明')).toHaveCount(0)
            expect(cancelled).toEqual(['team-work'])
            await agentSidebar(page).getByRole('button', { name: '新增工程任务 · 工程团队演示项目' }).press('Enter')
            await expect(teamButton).toHaveAccessibleName('执行方式：单人')
            await expect(draft).toBeFocused()
            await expect(draft).toBeEmpty()

            tasks.push({
                ...tasks[0],
                id: 'planned-work',
                objective: '已保存的交接方案',
                status: 'completed',
                edits: [],
                steps: ['## 工程分析\n\n先整理接口，再核对调用。'],
                teamPlan: {
                    report: {
                        written: ['README.md'],
                        unconfirmed: [],
                        reviews: [],
                        checks: [{ stepId: 'review', attempt: 2 }],
                        uncovered: [],
                        untested: ['README.md'],
                        hasReview: false,
                        hasTest: true,
                        stoppedAtLead: false,
                    },
                    steps: [
                        {
                            id: 'prepare',
                            memberId: 'dev',
                            objective: '整理接口',
                            dependsOn: [],
                            paths: ['README.md'],
                            acceptance: ['记录输入范围'],
                            attempt: 2,
                            status: 'completed',
                            receipts: [
                                [
                                    2,
                                    { summary: '第二次修改已写入', evidence: [], changes: ['README.md'], passed: true },
                                ],
                            ],
                        },
                        {
                            id: 'review',
                            memberId: 'dev',
                            objective: '核对调用',
                            dependsOn: ['prepare'],
                            paths: [],
                            acceptance: ['核对历史用例'],
                            attempt: 2,
                            status: 'completed',
                            receipts: [
                                [1, { summary: '第一次验证失败', evidence: [], changes: [], passed: false }],
                                [
                                    2,
                                    {
                                        summary: '重新验证已通过',
                                        evidence: [],
                                        changes: [],
                                        passed: true,
                                        check: [
                                            { type: 'json', path: 'fixture.json' },
                                            { output: 'passed', exitCode: 0, detail: null },
                                        ],
                                    },
                                ],
                            ],
                        },
                    ],
                },
            })
            await page.setViewportSize({ width: 1280, height: 900 })
            await page.evaluate(() => window.dispatchEvent(new Event('focus')))
            await agentSidebar(page)
                .getByRole('button', { name: /已保存的交接方案/ })
                .click()
            await expect(receipt.getByRole('status')).toHaveText('任务已结束')
            await expect(panel.locator('.project-answer h2')).toHaveText('工程分析')
            const report = receipt.getByRole('region', { name: '团队汇报' })
            await expect(report).toHaveCount(1)
            await expect(report).toContainText('README.md')
            await expect(report).toContainText('未安排审查')
            await expect(report).toContainText('fixture.json')
            await expect(report).toContainText('缺少当前测试结果')
            await expect(report).toContainText('退出码 0')
            await expect(report).not.toContainText('第一次验证失败')
            const firstStep = receipt.getByText('整理接口', { exact: true })
            await expect(firstStep).toBeHidden()
            const disclosure = receipt.getByText('团队步骤（2）')
            await disclosure.press('Enter')
            await expect(disclosure).toBeFocused()
            await expect(firstStep).toBeVisible()
            await expect(receipt.getByText('依赖步骤 1', { exact: true })).toBeVisible()
            await expect(receipt.getByText('核对历史用例', { exact: true })).toBeVisible()
            await expect(receipt.getByText('第一次验证失败', { exact: true })).toBeVisible()
            await expect(receipt.getByText('重新验证已通过', { exact: true })).toBeVisible()
            await expect(receipt.getByRole('button', { name: '取消任务', exact: true })).toHaveCount(0)
            await page.screenshot({ path: info.outputPath('engineering-handoff-wide.png') })
            await page.setViewportSize(minimumViewport)
            await expect(disclosure).toBeInViewport()
            await page.screenshot({ path: info.outputPath('engineering-handoff-minimum.png') })
            await page.getByRole('button', { name: '新增工程任务', exact: true }).press('Enter')
            await expect(report).toHaveCount(0)
            await page.setViewportSize({ width: 1280, height: 900 })
            await agentSidebar(page)
                .getByRole('button', { name: /已保存的交接方案/ })
                .click()
            await expect(report).toHaveCount(1)
            await expect(report).toContainText('退出码 0')

            const interrupted: ProjectWork = {
                ...tasks[1],
                id: 'interrupted-team-work',
                objective: '继续核对接口兼容性',
                status: 'interrupted',
                failure: 'engineExited',
            }
            tasks.push(interrupted)
            await page.evaluate(() => window.dispatchEvent(new Event('focus')))
            await agentSidebar(page)
                .getByRole('button', { name: /^继续核对接口兼容性/ })
                .click()
            const resume = panel.getByRole('button', { name: '准备续做', exact: true })
            const reconcile = panel.getByRole('button', { name: '重新核对文件', exact: true })
            await page.setViewportSize(theme === 'carbon' ? minimumViewport : { width: 1280, height: 900 })
            await expect(panel.getByRole('alert').filter({ hasText: 'OpenCode 已退出' })).toBeVisible()
            await expect(resume).toHaveCount(0)
            await reconcile.press('Enter')
            await expect(resume).toBeVisible()
            await page.screenshot({ path: info.outputPath('engineering-team-recovery.png') })
            await resume.press('Enter')
            await expect(draft).toHaveValue(/先核对当前文件和已有改动[\s\S]*继续核对接口兼容性/)
            await expect(draft).toBeFocused()
            await expect(teamButton).toHaveAccessibleName('执行方式：单人')
            expect(reconciled).toEqual([interrupted.id])
            expect(submissions).toHaveLength(2)
        },
    )

test(
    'custom teams save independent models and preserve a draft on failure',
    { tag: '@agent.teams' },
    async ({ page }, info) => {
        let snapshot: { version: number; data: unknown } | null = null
        let fail = true
        let models = ['plan-large', 'code-fast']
        await page.exposeFunction('providerRequest', (command: string) => {
            if (command === 'open_agent_provider') return catalog('teams', { ...current, model: 'plan-large', models })
        })
        await page.exposeFunction(
            'testWorkspace',
            (request: { op: string; kind: string; version: number; data: unknown }) => {
                if (request.op === 'select') return { id: 'guest', lease: 'teams', owner: null, settings: {} }
                if (request.op === 'board') return { revision: 0, projects: [] }
                if (request.kind !== 'agentTeams') return null
                if (request.op === 'readObject') return snapshot
                if (request.op !== 'writeObject') return null
                if (fail) {
                    fail = false
                    throw new Error('test write failure')
                }
                expect(request.version).toBe(snapshot?.version ?? 0)
                snapshot = { version: request.version + 1, data: request.data }
                return snapshot.version
            },
        )
        await openAgent(page, async () => installed)
        const settings = agentSidebar(page).getByRole('button', { name: 'Agent 设置', exact: true })
        await settings.click()
        const panel = page.getByRole('region', { name: '团队' })
        await expect(panel.getByText('还没有团队')).toBeVisible()
        const create = panel.getByRole('button', { name: '新建团队' })
        await create.press('Enter')
        const editor = page.getByRole('dialog', { name: '新建团队' })
        await editor.getByLabel('团队名称').fill('全站开发')
        await editor.getByLabel('成员名称').fill('产品经理')
        await editor.getByLabel('模型', { exact: true }).selectOption('plan-large')
        await editor.getByLabel('工作指令（可选）').fill('拆分任务并给出验收条件')
        await editor.getByRole('button', { name: '添加成员' }).click()
        await editor.getByLabel('成员名称').fill('前端开发')
        await editor.getByLabel('模型', { exact: true }).selectOption('code-fast')
        await page.screenshot({ path: info.outputPath('teams-wide.png') })
        await page.setViewportSize(minimumViewport)
        await expect(editor.getByRole('button', { name: '保存', exact: true })).toBeVisible()
        await page.screenshot({ path: info.outputPath('teams-minimum.png') })
        await editor.getByRole('button', { name: '保存', exact: true }).click()
        await expect(editor.getByRole('alert')).toHaveText('未能保存更改，请重试。')
        await expect(editor.getByLabel('模型', { exact: true })).toHaveValue('code-fast')
        await editor.getByRole('button', { name: '保存', exact: true }).click()
        await expect(editor).toHaveCount(0)
        expect(snapshot).toMatchObject({
            data: {
                teams: [
                    {
                        name: '全站开发',
                        members: [
                            { name: '产品经理', model: 'plan-large' },
                            { name: '前端开发', model: 'code-fast' },
                        ],
                    },
                ],
            },
        })
        await page.setViewportSize({ width: 1280, height: 900 })
        models = ['plan-large']
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        await page.reload()
        await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
        await settings.click()
        const card = panel.getByRole('button', { name: /全站开发/ })
        await card.click()
        const edit = page.getByRole('dialog', { name: '编辑团队' })
        await edit.getByRole('button', { name: /前端开发/ }).click()
        await expect(edit.getByLabel('模型', { exact: true })).toHaveValue('code-fast')
        await expect(edit.getByRole('option', { name: /当前站点不可用/ })).toHaveCount(1)
        await page.screenshot({ path: info.outputPath('teams-dark.png') })
        await page.keyboard.press('Escape')
        await expect(edit).toHaveCount(0)
        await expect(card).toBeFocused()
        await card.press('Enter')
        const enabled = edit.getByRole('switch', { name: '启用团队' })
        await expect(enabled).toBeChecked()
        await enabled.press('Space')
        await expect(enabled).not.toBeChecked()
        await page.setViewportSize(minimumViewport)
        await page.screenshot({ path: info.outputPath('teams-disabled.png') })
        await edit.getByRole('button', { name: '保存', exact: true }).click()
        await expect(card.getByText('已停用', { exact: true })).toBeVisible()
        expect(snapshot).toMatchObject({ data: { teams: [{ enabled: false }] } })
        await card.click()
        await expect(enabled).not.toBeChecked()
        await enabled.press('Space')
        await edit.getByRole('button', { name: '保存', exact: true }).click()
        await expect(card.getByText('产品经理 · 前端开发')).toBeVisible()
        expect(snapshot).toMatchObject({ data: { teams: [{ enabled: true }] } })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript(() => localStorage.setItem('aye.settings.language', 'en-US'))
        await page.reload()
        await page.getByRole('button', { name: 'Agent', exact: true }).first().click()
        await agentSidebar(page).getByRole('button', { name: 'Agent settings', exact: true }).click()
        const englishCard = page.getByRole('region', { name: 'Teams' }).getByRole('button', { name: /全站开发/ })
        await englishCard.press('Enter')
        const englishEditor = page.getByRole('dialog', { name: 'Edit team' })
        await expect(englishEditor.getByRole('switch', { name: 'Enable team' })).toBeChecked()
        await page.keyboard.press('Escape')
        await expect(englishCard).toBeFocused()
    },
)
