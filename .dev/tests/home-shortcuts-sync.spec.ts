import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import type { ShortcutSnapshot } from '../../app/src/contracts/home-shortcuts'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { home, signIn } from './fixtures/home'

const shortcuts = (page: Page) => home(page).getByRole('list', { name: '快捷入口' }).getByRole('button')
const defaults = ['新增待办', '新增文档', '新增闹钟']

test(
    'workbench preferences sync across devices and preserve offline edits for the original account',
    {
        tag: ['@home.shortcuts', '@account.sync'],
    },
    async ({ page, browser }) => {
        const remote = new Map<string, ShortcutSnapshot>()
        const updates: string[] = []
        async function mock(context: BrowserContext) {
            await context.route('**/api/v1/login', (route) => {
                const { username } = route.request().postDataJSON() as { username: string }
                return route.fulfill({
                    json: {
                        token: username[0].repeat(43),
                        user: { id: username, username, nickname: username, role: 'member' },
                    },
                })
            })
            await context.route('**/api/v1/logout', (route) => route.fulfill({ json: { ok: true } }))
            await context.route('**/api/v1/home-shortcuts', (route) => {
                const owner = route.request().headers().authorization?.at(-1) ?? ''
                expect(owner).toMatch(/^[ab]$/)
                const current = remote.get(owner) ?? { revision: 0, ids: null }
                if (route.request().method() === 'GET') return route.fulfill({ json: current })
                const { revision, ...preferences } = route.request().postDataJSON() as ShortcutSnapshot
                if (revision !== current.revision) return route.fulfill({ json: { ...current, conflict: true } })
                const next = { revision: revision + 1, ...preferences }
                updates.push(owner)
                remote.set(owner, next)
                return route.fulfill({ json: { ...next, conflict: false } })
            })
        }
        const engine = (page: Page) => home(page).getByRole('combobox', { name: '搜索引擎' })
        async function edit(page: Page) {
            await home(page).getByRole('button', { name: '修改快捷入口' }).press('Enter')
            return page.getByRole('dialog', { name: '修改快捷入口' })
        }
        async function signOut(page: Page, name: string) {
            await page.getByRole('button', { name: '我的账号：' + name }).press('Enter')
            await page.getByRole('button', { name: '退出登录' }).press('Enter')
            await expect(page.getByText('未登录', { exact: true })).toBeVisible()
            await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
        }

        await page.setViewportSize(standardViewport)
        await page.addInitScript(() => localStorage.setItem('aye.home.shortcuts', '["action-note","action-task"]'))
        await mock(page.context())
        const second = await browser.newContext({ viewport: minimumViewport })
        try {
            await mock(second)
            const other = await second.newPage()
            await page.goto('/')
            await expect(shortcuts(page)).toHaveText(['新增文档', '新增待办'])
            const download = page.waitForResponse('**/api/v1/home-shortcuts')
            await signIn(page, 'alice')
            await download
            await expect(shortcuts(page)).toHaveText(defaults)
            expect(updates).toEqual([])

            const firstEdit = await edit(page)
            await firstEdit.getByRole('button', { name: '载入旧版布局' }).press('Enter')
            await expect(firstEdit.getByRole('checkbox', { name: '新增闹钟' })).not.toBeChecked()
            await firstEdit.getByRole('button', { name: '保存', exact: true }).press('Enter')
            await expect.poll(() => remote.get('a')?.ids).toEqual(['action-note', 'action-task'])
            await engine(page).selectOption('bing')
            await expect.poll(() => remote.get('a')?.searchEngine).toBe('bing')
            await page.getByRole('button', { name: '收起侧栏', exact: true }).click()
            await expect.poll(() => remote.get('a')?.sidebarOpen).toBe(false)
            await other.goto('/')
            await signIn(other, 'alice')
            await expect(shortcuts(other)).toHaveText(['新增文档', '新增待办'])
            await expect(engine(other)).toHaveValue('bing')
            await expect(other.getByRole('button', { name: '展开侧栏', exact: true })).toBeVisible()

            await signOut(page, 'alice')
            const offlineEdit = await edit(page)
            await offlineEdit.getByRole('checkbox', { name: '新增闹钟' }).press('Space')
            await offlineEdit.getByRole('button', { name: '保存', exact: true }).press('Enter')
            await expect(offlineEdit).toBeHidden()
            await page.reload()
            await expect(shortcuts(page)).toHaveText(['新增文档', '新增待办', '新增闹钟'])
            await expect(engine(page)).toHaveValue('bing')
            await expect(page.getByRole('button', { name: '展开侧栏', exact: true })).toBeVisible()
            expect(updates).toEqual(['a', 'a', 'a'])

            await signIn(page, 'bob')
            await expect(shortcuts(page)).toHaveText(defaults)
            await expect(engine(page)).toHaveValue('google')
            await expect(page.getByRole('button', { name: '收起侧栏', exact: true })).toBeVisible()
            await signOut(page, 'bob')
            expect(remote.has('b')).toBe(false)
            const otherEdit = await edit(other)
            await otherEdit.getByRole('checkbox', { name: '新增待办' }).press('Space')
            await otherEdit.getByRole('button', { name: '保存', exact: true }).press('Enter')
            await expect.poll(() => remote.get('a')?.ids).toEqual(['action-note'])

            await signIn(page, 'alice')
            await expect(home(page).getByText('本机和云端的工作台偏好均有修改。')).toBeVisible()
            await expect(shortcuts(page)).toHaveText(['新增文档', '新增待办', '新增闹钟'])
            await home(page).getByRole('button', { name: '保留本机偏好' }).press('Enter')
            await expect.poll(() => remote.get('a')?.ids).toEqual(['action-note', 'action-task', 'action-alarm'])
            await expect(home(page).getByRole('button', { name: '修改快捷入口' })).toBeFocused()
            await other.evaluate(() => window.dispatchEvent(new Event('focus')))
            await expect(shortcuts(other)).toHaveText(['新增文档', '新增待办', '新增闹钟'])
            expect(updates).toEqual(['a', 'a', 'a', 'a', 'a'])
        } finally {
            await second.close()
        }
    },
)
