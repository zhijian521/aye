import { expect, test, type Page } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import { openComponentGallery } from './fixtures/component-gallery'

const englishResource = /\/(?:assets\/en-US-[^/]+\.js|messages\/en-US\.ts)(?:\?.*)?$/
const storageKey = 'aye.settings.language'
const root = (page: Page) => page.locator('html')
const rail = (page: Page) => page.getByRole('navigation', { name: /^(一级导航|Main navigation)$/ })
const languageOptions = (page: Page) => page.getByRole('radiogroup', { name: /^(界面语言|Interface language)$/ })
const readPreference = (page: Page) => page.evaluate((key) => localStorage.getItem(key), storageKey)

async function openSettings(page: Page, name: '设置' | 'Settings' = '设置') {
    await rail(page).getByRole('button', { name, exact: true }).click()
    await expect(languageOptions(page)).toBeVisible()
}

async function readSystemFromPage(page: Page, languages: string[]) {
    await page.evaluate((values) => {
        Object.defineProperty(navigator, 'languages', { configurable: true, get: () => values })
        window.dispatchEvent(new Event('languagechange'))
    }, languages)
}

test(
    'changes language by keyboard in place, persists it and keeps English usable with the desktop CSP',
    { tag: ['@production', '@settings', '@settings.language'] },
    async ({ page, context }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript(() => {
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string) => (command === 'plugin:event|listen' ? 1 : false),
                },
            })
        })
        await page.route('/', async (route) => {
            const response = await route.fetch()
            await route.fulfill({
                response,
                headers: {
                    ...response.headers(),
                    'content-security-policy':
                        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ipc: http://ipc.localhost",
                },
            })
        })
        const englishRequests: string[] = []
        page.on('request', (request) => {
            if (englishResource.test(request.url())) englishRequests.push(request.url())
        })

        await page.goto('/')
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        await expect(page.getByRole('heading', { name: 'Aye', exact: true })).toBeVisible()
        await expect(
            page.getByRole('group', { name: '窗口控制' }).getByRole('button', { name: '最大化' }),
        ).toBeVisible()
        await openSettings(page)
        expect(englishRequests).toHaveLength(0)
        expect(await readPreference(page)).toBeNull()
        const general = await page
            .getByRole('navigation', { name: '设置二级导航' })
            .getByRole('button', { name: '通用' })
            .elementHandle()
        const english = languageOptions(page).getByRole('radio', { name: 'English' })
        const chinese = languageOptions(page).getByRole('radio', { name: '简体中文' })
        await expect(chinese).toBeChecked()
        await chinese.press('ArrowRight')
        await expect(root(page)).toHaveAttribute('lang', 'en-US')
        expect(englishRequests).toHaveLength(1)
        await expect(english).toBeChecked()
        await expect(english).toBeFocused()
        expect(await readPreference(page)).toBe('en-US')
        expect(await general.evaluate((element) => element.isConnected && element.textContent?.trim())).toBe('General')
        await expect(page.getByRole('heading', { name: 'General settings', exact: true })).toBeVisible()
        await expect(
            page.getByRole('group', { name: 'Window controls' }).getByRole('button', { name: 'Maximize' }),
        ).toBeVisible()
        await page.setViewportSize(minimumViewport)
        await expect
            .poll(() => page.evaluate(() => Math.round(document.documentElement.getBoundingClientRect().width)))
            .toBe(minimumViewport.width)
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
        const width = await languageOptions(page).evaluate((el) => ({ panel: el.clientWidth, content: el.scrollWidth }))
        expect(width.content).toBeLessThanOrEqual(width.panel + 1)

        await context.setOffline(true)
        await english.press('ArrowLeft')
        await expect(chinese).toBeChecked()
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        await chinese.press('ArrowRight')
        await expect(root(page)).toHaveAttribute('lang', 'en-US')
        await expect(english).toBeFocused()
        expect(englishRequests).toHaveLength(1)
        await context.setOffline(false)

        await page.setViewportSize({ width: 1280, height: 900 })
        await page.reload()
        await expect(root(page)).toHaveAttribute('lang', 'en-US')
        const home = page.getByRole('region', { name: 'Home', exact: true })
        const nav = page.getByRole('navigation', { name: 'Workbench navigation' })
        await expect(nav.getByRole('button', { name: 'Calendar', exact: true })).toBeVisible()
        await expect(nav.getByRole('button', { name: 'Notes', exact: true })).toBeVisible()
        await expect(home.getByRole('searchbox', { name: 'Search the web or enter a URL' })).toBeVisible()
        await expect(home.getByRole('heading', { name: 'Today’s tasks' })).toBeVisible()
        await expect(home.getByRole('button', { name: 'Add task', exact: true }).first()).toBeVisible()
        await expect(home.getByRole('heading', { name: 'Recent notes' })).toBeVisible()
        await expect(home.getByRole('heading', { name: 'Shortcuts' })).toBeVisible()
        await home.getByRole('button', { name: 'Add bookmark' }).click()
        const add = page.getByRole('dialog', { name: 'Add bookmark' })
        await expect(add.getByRole('button', { name: 'Close dialog' })).toBeVisible()
        await add.getByRole('textbox', { name: 'Bookmark title' }).press('Escape')
        await expect(add).toBeHidden()
        await openSettings(page, 'Settings')
        await english.press('ArrowLeft')
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        expect(await readPreference(page)).toBe('zh-CN')
    },
)

test(
    'follows supported system languages without reloading or remounting grouped navigation',
    { tag: ['@settings', '@settings.language'] },
    async ({ page }) => {
        await page.addInitScript(
            ({ key }) => {
                localStorage.setItem(key, 'system')
                Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['fr-FR', 'en-GB'] })
            },
            { key: storageKey },
        )
        await page.goto('/')
        await expect(root(page)).toHaveAttribute('lang', 'en-US')
        const notes = page
            .getByRole('navigation', { name: 'Workbench navigation' })
            .getByRole('button', { name: 'Notes' })
        await notes.focus()
        const node = await notes.elementHandle()
        await readSystemFromPage(page, ['zh-Hans-CN', 'en-GB'])
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        expect(await node.evaluate((el) => el.isConnected && el === document.activeElement)).toBe(true)
        expect(await node.evaluate((el) => el.textContent?.trim())).toBe('笔记文档')
        await openSettings(page)
        await expect(languageOptions(page).getByRole('radio', { name: '跟随系统' })).toBeChecked()
        await readSystemFromPage(page, ['fr-FR'])
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        await readSystemFromPage(page, ['en-CA'])
        await expect(root(page)).toHaveAttribute('lang', 'en-US')
        expect(await readPreference(page)).toBe('system')
    },
)

test(
    'falls back for an unknown preference or when the language chunk cannot load',
    { tag: ['@settings', '@settings.language'] },
    async ({ page }) => {
        await page.addInitScript((key) => localStorage.setItem(key, 'it-IT'), storageKey)
        await page.route(englishResource, (route) => route.abort())
        await page.goto('/')
        await openSettings(page)
        await expect(languageOptions(page).getByRole('radio', { name: '简体中文' })).toBeChecked()
        await languageOptions(page).getByText('English', { exact: true }).click()
        await expect(page.getByText('未能加载语言包。请重新打开应用后再试。')).toBeVisible()
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        await expect(languageOptions(page).getByRole('radio', { name: '简体中文' })).toBeChecked()
        expect(await readPreference(page)).toBe('it-IT')
    },
)

test(
    'English tasks, calendar and habits work in a narrow window without translating user content',
    { tag: ['@calendar', '@todos', '@habits', '@calendar.view'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
        await page.addInitScript((key) => localStorage.setItem(key, 'en-US'), storageKey)
        const warnings: string[] = []
        page.on('console', (message) => {
            if (message.text().includes('[intlify]')) warnings.push(message.text())
        })
        await page.goto('/')
        const nav = page.getByRole('navigation', { name: 'Workbench navigation' })
        await nav.getByRole('button', { name: 'Tasks', exact: true }).click()
        const taskName = '训练 · Stretch'
        await page.getByRole('button', { name: 'Add task', exact: true }).first().click()
        const capture = page.getByRole('dialog', { name: 'Add task' })
        await capture.getByRole('textbox', { name: 'Task title', exact: true }).fill(taskName)
        const picker = capture.getByRole('button', { name: 'Choose Task date' })
        await picker.press('Enter')
        const popup = capture.getByRole('dialog', { name: 'Choose Task date' })
        await expect(popup.getByRole('button', { name: 'Previous month' })).toBeVisible()
        await expect(popup.getByText('December 2026', { exact: true })).toBeVisible()
        const dateGrid = popup.getByRole('grid', { name: 'December 2026' })
        await expect(dateGrid.getByRole('columnheader', { name: 'Monday' })).toBeVisible()
        await expect(popup.getByRole('button', { name: 'Saturday, December 5, 2026' })).toBeVisible()
        await expect(popup.locator('[data-value="2026-12-07"]')).toBeFocused()
        await popup.locator('[data-value="2026-12-07"]').press('Enter')
        await expect(popup).toBeHidden()
        await expect(capture.getByLabel('Task date', { exact: true })).toHaveValue('2026-12-07')
        await capture.getByRole('button', { name: 'Save', exact: true }).click()
        await expect(capture).toBeHidden()
        await expect(page.getByRole('status').getByText('Task added', { exact: true })).toHaveCount(0)
        await nav.getByRole('button', { name: 'Calendar', exact: true }).click()
        const calendar = page.getByRole('region', { name: 'Personal calendar' })
        await expect(calendar.getByText('Major Snow', { exact: true })).toBeVisible()
        await calendar.getByRole('radio', { name: 'Week' }).check()
        await expect(calendar.getByRole('button', { name: /Monday, December 7, 2026.*1 scheduled item/ })).toBeVisible()
        await page.clock.setSystemTime(new Date(2026, 11, 7, 12, 0, 1))
        await calendar.getByRole('button', { name: taskName, exact: true }).click()
        const editor = page.getByRole('dialog', { name: 'Edit task' })
        await expect(editor.getByRole('textbox', { name: 'Task title' })).toHaveValue(taskName)
        await expect(editor.getByRole('textbox', { name: 'Task description' })).toBeHidden()
        await editor.getByText('More settings', { exact: true }).press('Enter')
        await expect(editor.getByRole('textbox', { name: 'Task description' })).toBeVisible()
        await editor.getByRole('button', { name: 'Cancel' }).click()
        await nav.getByRole('button', { name: 'Tasks', exact: true }).click()
        const views = page.getByRole('radiogroup', { name: 'Task view' })
        await expect(views.getByRole('radio', { name: 'Habits' })).toHaveCount(0)
        await nav.getByRole('button', { name: 'Habit plans' }).click()
        await page.getByRole('button', { name: 'New plan', exact: true }).first().click()
        const habit = page.getByRole('dialog', { name: 'New plan' })
        await habit.getByRole('textbox', { name: 'Plan name' }).fill('Walk')
        await habit.getByRole('textbox', { name: /Target per period/ }).fill('1')
        await habit.getByRole('button', { name: 'Save', exact: true }).click()
        await page.getByRole('button', { name: 'Log once: Walk' }).click()
        await expect(page.getByText('Goal reached', { exact: true })).toBeVisible()
        expect(warnings).toEqual([])
    },
)

test(
    'following the system updates an open note editor without remounting it or changing its contents',
    { tag: ['@notes', '@notes.editor'] },
    async ({ page }) => {
        await page.addInitScript((key) => {
            localStorage.setItem(key, 'system')
            Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
        }, storageKey)
        await page.goto('/')
        await page
            .getByRole('navigation', { name: 'Workbench navigation' })
            .getByRole('button', { name: 'Notes', exact: true })
            .click()
        const workspace = page.getByRole('region', { name: /^(笔记工作区|Notes workspace)$/ })
        await workspace
            .getByRole('region', { name: 'Folder contents' })
            .getByRole('button', { name: 'Add document', exact: true })
            .click()
        await expect(workspace.getByRole('heading', { name: 'Untitled' })).toBeVisible()
        const editor = workspace.getByLabel('Markdown content')
        await expect(editor).toBeFocused()
        const splitter = workspace.getByRole('separator', { name: 'Resize directory' })
        await splitter.press('Home')
        await expect(splitter).toHaveAttribute('aria-valuenow', '208')
        const tabs = workspace.getByRole('radiogroup', { name: 'Document directory' })
        await expect(tabs).toBeVisible()
        expect(
            await tabs.locator('.segment-face > span').evaluateAll((labels) =>
                labels.map((label) => {
                    const range = document.createRange()
                    range.selectNodeContents(label)
                    return range.getClientRects().length
                }),
            ),
        ).toEqual([1, 1])
        const manage = workspace.getByRole('button', { name: 'Manage library' })
        await manage.press('Enter')
        await expect(page.getByRole('menu')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(manage).toBeFocused()
        await editor.fill('正文 stays unchanged')
        const originalEditor = await editor.elementHandle()
        await readSystemFromPage(page, ['zh-CN'])
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        const chinese = page.getByLabel('Markdown 正文')
        await expect(chinese).toHaveText('正文 stays unchanged')
        await expect(chinese).toBeFocused()
        const findKey = process.platform === 'darwin' ? 'Meta+f' : 'Control+f'
        await chinese.press(findKey)
        await expect(workspace.getByRole('textbox', { name: '查找', exact: true })).toBeFocused()
        await expect(workspace.getByRole('textbox', { name: '替换', exact: true })).toBeVisible()
        const find = workspace.getByRole('textbox', { name: '查找', exact: true })
        await find.fill('正文')
        await find.press('End')
        expect(await originalEditor?.evaluate((element) => element.isConnected)).toBe(true)
        await expect(page.getByRole('heading', { name: 'Untitled' })).toBeVisible()
        await readSystemFromPage(page, ['en-US'])
        const translatedFind = workspace.getByRole('textbox', { name: 'Find', exact: true })
        await expect(translatedFind).toHaveValue('正文')
        await expect(translatedFind).toBeFocused()

        const searchPanel = workspace.locator('.cm-search')
        const replaceButton = searchPanel.getByRole('button', { name: 'Replace', exact: true })
        await replaceButton.focus()
        await readSystemFromPage(page, ['zh-CN'])
        await expect(searchPanel.getByRole('button', { name: '替换', exact: true })).toBeFocused()

        await readSystemFromPage(page, ['en-US'])
        await expect(replaceButton).toBeFocused()
        await expect(editor).toHaveText('正文 stays unchanged')
        await page.getByRole('button', { name: 'Sign in', exact: true }).click()
        const account = page.getByRole('dialog', { name: 'Aye App' })
        await expect(account.getByRole('button', { name: 'Close dialog' })).toBeVisible()
        await expect(account).not.toHaveAttribute('lang', 'zh-CN')
    },
)

test(
    'English sign-in, account settings and admin pagination keep user and service data intact',
    { tag: ['@account', '@admin', '@account.profile'] },
    async ({ page }) => {
        await page.addInitScript((key) => localStorage.setItem(key, 'en-US'), storageKey)
        const user = { id: 'account', username: 'owner', nickname: '管理员', role: 'admin' }
        await page.route('**/api/v1/**', (route) => route.fulfill({ status: 404, json: { error: 'Not mocked' } }))
        await page.route('**/api/v1/me', (route) => route.fulfill({ json: { user } }))
        await page.route('**/api/v1/login', (route) => route.fulfill({ json: { token: 'a'.repeat(43), user } }))
        await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
        await page.route('**/api/v1/admin/users?**', (route) =>
            route.fulfill({
                json: {
                    items: [{ id: 'member', username: 'reader', nickname: '读者', enabled: true, role: 'member' }],
                    more: true,
                },
            }),
        )
        await page.goto('/')
        const workspaceNav = page.getByRole('complementary')
        await workspaceNav.getByRole('button', { name: 'Sign in', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Aye App' })
        await dialog.getByRole('radio', { name: 'Register with invite' }).check()
        await expect(dialog.getByLabel('Invite code', { exact: true })).toBeVisible()
        await dialog.getByRole('radio', { name: 'Sign in', exact: true }).check()
        await dialog.getByLabel('Username', { exact: true }).fill('owner')
        await dialog.getByLabel('Password', { exact: true }).fill('integration-test-only')
        await dialog.getByRole('button', { name: 'Sign in', exact: true }).click()
        await workspaceNav.getByRole('button', { name: 'My account: 管理员' }).click()
        await expect(page.getByRole('heading', { name: 'Sign-in details' })).toBeVisible()
        await expect(page.getByRole('heading', { name: 'Data sync' })).toBeVisible()
        await page.getByRole('button', { name: 'Edit profile' }).click()
        const profile = page.getByRole('dialog', { name: 'Edit profile' })
        await expect(profile.getByLabel('Display name', { exact: true })).toHaveValue('管理员')
        await profile.getByRole('button', { name: 'Cancel' }).click()
        await rail(page).getByRole('button', { name: 'Admin', exact: true }).click()
        await page
            .getByRole('navigation', { name: 'Admin navigation' })
            .getByRole('button', { name: 'Users', exact: true })
            .click()
        await expect(page.getByText('Manage user profiles, account status, and sessions.')).toBeVisible()
        const users = page.getByRole('table', { name: 'Users list' })
        await expect(users.getByRole('columnheader', { name: 'Username' })).toBeVisible()
        await expect(users.getByRole('cell', { name: '读者' })).toBeVisible()
        const pager = page.getByRole('navigation', { name: 'Users pagination' })
        await expect(pager.getByRole('status')).toHaveText('Page 1')
        await pager.getByRole('button', { name: 'Next page' }).click()
        await expect(pager.getByRole('status')).toHaveText('Page 2')
    },
)

test(
    'English bookmark import and account errors do not show Chinese protocol text',
    { tag: ['@bookmarks', '@account'] },
    async ({ page }) => {
        await page.addInitScript((key) => localStorage.setItem(key, 'en-US'), storageKey)
        let coded = true
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                status: 401,
                json: {
                    error: '旧服务原始文案',
                    ...(coded ? { code: 'account_unavailable' } : {}),
                },
            }),
        )
        await page.goto('/')
        await page.getByRole('button', { name: 'Add bookmark', exact: true }).press('Enter')
        await page.getByRole('button', { name: 'Import HTML', exact: true }).click()
        const importDialog = page.getByRole('dialog', { name: 'Import HTML bookmarks' })
        await importDialog
            .locator('input[type=file]')
            .setInputFiles({ name: 'invalid.html', mimeType: 'text/html', buffer: Buffer.from('<!doctype html>') })
        await importDialog.getByRole('button', { name: 'Import bookmarks', exact: true }).click()
        await expect(importDialog.getByRole('alert')).toHaveText(
            'Select an HTML bookmark file exported from a browser.',
        )
        await importDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
        await page.getByRole('complementary').getByRole('button', { name: 'Sign in', exact: true }).click()
        const account = page.getByRole('dialog', { name: 'Aye App' })
        await account.getByLabel('Username', { exact: true }).fill('owner')
        await account.getByLabel('Password', { exact: true }).fill('integration-test-only')
        const submit = account.getByRole('button', { name: 'Sign in', exact: true })
        await submit.click()
        await expect(account.getByRole('alert')).toHaveText('This account is unavailable.')
        coded = false
        await submit.click()
        await expect(account.getByRole('alert')).toHaveText('Incorrect username or password.')
    },
)

test(
    'English component search opens the localized time picker without changing its sample value',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript((key) => localStorage.setItem(key, 'en-US'), storageKey)
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: 'Search components' }).fill('Date and time field')
        await page.getByRole('button', { name: 'DateTimeField', exact: true }).click()
        const example = page.getByRole('article', { name: 'Date and time field · DateTimeField example' })
        const trigger = example.getByRole('button', { name: 'Choose Time', exact: true })
        await trigger.press('Enter')
        const picker = example.getByRole('dialog', { name: 'Choose Time' })
        await expect(picker.getByText('24-hour clock')).toBeVisible()
        await expect(picker.getByRole('button', { name: 'Apply', exact: true })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(trigger).toBeFocused()
        await expect(example.locator('input[type=time]')).toHaveValue('09:30')
    },
)

test(
    'English control and shell previews use localized labels and preserve input',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript((key) => localStorage.setItem(key, 'en-US'), storageKey)
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: 'Search components', exact: true })
        await search.fill('TextField')
        await page.getByRole('button', { name: 'TextField', exact: true }).click()
        const example = page.getByRole('article', { name: / · TextField example$/ })
        const validate = example.getByRole('button', { name: 'Validate name' })
        await validate.press('Enter')
        const name = example.getByRole('textbox', { name: 'Workspace name' })
        await expect(name).toHaveAccessibleDescription(/Enter a workspace name\./)
        await name.fill('工作区')
        await validate.press('Enter')
        await expect(example.getByRole('status')).toHaveText('Name accepted: 工作区')
        await search.fill('AppShell')
        await page.getByRole('button', { name: 'AppShell', exact: true }).click()
        const shell = page.getByRole('article', { name: / · AppShell example$/ })
        const filter = shell.getByRole('searchbox', { name: 'Filter preview components' })
        await filter.fill('inPUTs')
        const preview = shell.getByRole('navigation', { name: 'Preview sidebar navigation' })
        await expect(preview.getByRole('button', { name: 'Inputs' })).toBeVisible()
        await expect(preview.getByRole('button', { name: 'Layout' })).toHaveCount(0)
    },
)

test(
    'English component examples localize nested folder controls, page status and toast actions',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript((key) => localStorage.setItem(key, 'en-US'), storageKey)
        await page.goto('/')
        await openComponentGallery(page)
        const search = page.getByRole('searchbox', { name: 'Search components' })
        async function openExample(id: string) {
            await search.fill(id)
            await page.getByRole('button', { name: id, exact: true }).click()
            return page.getByRole('article', { name: new RegExp(` · ${id} example$`) })
        }

        const folders = await openExample('DocumentTree')
        const toggle = folders.getByRole('button', { name: 'Collapse Notes', exact: true })
        await toggle.press('Enter')
        const expand = folders.getByRole('button', { name: 'Expand Notes', exact: true })
        await expect(expand).toBeFocused()
        await expect(folders.getByRole('button', { name: 'Reading notes', exact: true })).toBeHidden()
        await expand.press('Enter')
        await expect(folders.getByRole('button', { name: 'Reading notes', exact: true })).toBeVisible()

        const pages = await openExample('Pagination')
        const pager = pages.getByRole('navigation', { name: 'Example pagination with a known total' })
        await pager.getByRole('button', { name: 'Next page' }).press('Enter')
        await expect(pager.getByRole('status')).toHaveText('Page 2 of 5')
        await expect(pager.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page')

        const messages = await openExample('MessageHost')
        await messages.getByRole('button', { name: 'Show undo message' }).press('Enter')
        await expect(messages.getByRole('button', { name: 'Dismiss example message: Example removed' })).toBeVisible()
        await messages.getByRole('button', { name: 'Undo', exact: true }).press('Enter')
        await expect(messages.getByRole('button', { name: 'Dismiss example message: Example restored' })).toBeVisible()
    },
)

test(
    'switching the system language updates open chart data and queue actions in place',
    { tag: '@components' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.addInitScript((key) => {
            localStorage.setItem(key, 'system')
            Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US'] })
        }, storageKey)
        const warnings: string[] = []
        page.on('console', (message) => {
            if (message.text().includes('[intlify]')) warnings.push(message.text())
        })
        await page.goto('/')
        await openComponentGallery(page)
        await page.getByRole('searchbox', { name: 'Search components' }).fill('OverviewPattern')
        await page.getByRole('button', { name: 'OverviewPattern', exact: true }).click()
        const example = page.locator('.overview-pattern')
        await expect(example.getByRole('status')).toContainText(
            /Use\s+Tab\s+to move focus, then press\s+Enter\s+to expand/,
        )
        const chart = example.getByRole('figure', { name: 'Runs by period' })
        await expect(chart.locator('.chart-annotation')).toHaveText('09:30 1 run needs review')
        await example.getByRole('radio', { name: 'Last 7 days', exact: true }).press('Space')
        await chart.getByText('View chart data', { exact: true }).press('Enter')
        await expect(chart.getByRole('row', { name: /^Mon 3 0/ })).toBeVisible()
        const queue = example.getByRole('region', { name: /^(Pending|待处理)$/ })
        const item = queue.getByRole('listitem').filter({ hasText: 'RQ-014' })
        const defer = item.getByRole('button', { name: 'Defer', exact: true })
        await defer.press('Enter')
        await expect(queue.getByRole('status')).toHaveText('RQ-014 was deferred (in this example only).')
        await expect(item.getByRole('button', { name: 'Resume', exact: true })).toBeFocused()
        await expect.poll(() => example.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)

        await readSystemFromPage(page, ['zh-CN'])
        await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
        await expect(example.getByRole('radio', { name: '近 7 天' })).toBeChecked()
        await expect(example.getByRole('row', { name: /^周一 3 0/ })).toBeVisible()
        await expect(item.getByRole('button', { name: '取消稍后处理' })).toBeFocused()
        await expect(example.getByRole('status')).toHaveText('RQ-014 已标记为稍后处理（仅本示例）。')
        expect(warnings).toEqual([])
    },
)

test(
    'English fantasy events save and fire a Beijing-time alarm without translating the event name',
    { tag: ['@fantasy', '@fantasy.alarm', '@fantasy.calendar', '@reminders.card'] },
    async ({ page }) => {
        await page.addInitScript((key) => localStorage.setItem(key, 'en-US'), storageKey)
        const start = new Date('2027-04-29T16:30:00Z')
        await page.clock.install({ time: start })
        await page.goto('/')
        await rail(page).getByRole('button', { name: 'Fantasy Assistant', exact: true }).click()
        const nav = page.getByRole('navigation', { name: 'Fantasy Assistant navigation' })
        await nav.getByRole('button', { name: 'Toolbox', exact: true }).click()
        const toolbox = page.getByRole('region', { name: 'Toolbox', exact: true })
        await expect(toolbox.getByRole('button', { name: 'Maintenance notices', exact: true })).toBeVisible()
        await toolbox.getByRole('button', { name: 'Events calendar', exact: true }).click()
        const calendar = page.getByRole('region', { name: 'Events calendar', exact: true })
        await expect(calendar.getByRole('button', { name: 'Back to toolbox' })).toBeVisible()
        await expect(calendar.getByLabel('Schedule date', { exact: true })).toHaveValue('2027-04-30')
        await calendar.getByRole('button', { name: 'View sessions for 决战华山' }).press('Enter')
        const sessions = page.getByRole('dialog', { name: '决战华山' })
        await sessions.getByRole('button', { name: 'Remind me about 决战华山 at 19:30' }).press('Enter')
        await expect(sessions.getByRole('status')).toHaveText('Reminder added: 决战华山 at 19:30.')
        await page.keyboard.press('Escape')
        await rail(page).getByRole('button', { name: 'Workbench', exact: true }).click()
        await page.getByRole('button', { name: 'Alarms & reminders', exact: true }).click()
        const alarm = page
            .getByRole('region', { name: 'Alarms & reminders', exact: true })
            .getByRole('listitem')
            .filter({ hasText: '决战华山' })
        await expect(alarm.locator('time')).toHaveAttribute('datetime', '2027-04-30T11:25:00.000Z')
        await expect(alarm).toContainText('Starts at 19:30 Beijing time')
        await page.clock.fastForward(new Date('2027-04-30T11:26:00Z').getTime() - start.getTime())
        await expect(page.getByRole('status').filter({ hasText: 'Alarm: 决战华山' })).toBeVisible()
    },
)
