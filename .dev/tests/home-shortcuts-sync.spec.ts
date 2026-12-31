import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import type { ShortcutSnapshot } from '../../app/src/contracts/home-shortcuts'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { home, signIn } from './fixtures/home'

const shortcuts = (page: Page) => home(page).getByRole('list', { name: '快捷入口' }).getByRole('button')
const defaults = ['新增待办', '新增文档', '新增闹钟']
const guestKey = 'aye.home.shortcuts.space:guest'
const guestIds = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).ids, guestKey)

async function openGuestHome(page: Page, ids: string[]) {
    await page.addInitScript(
        ({ key, ids }) => {
            if (!localStorage.getItem(key))
                localStorage.setItem(key, JSON.stringify({ revision: 0, pending: false, ids }))
        },
        { key: guestKey, ids },
    )
    await page.goto('/')
}

async function edit(page: Page) {
    await home(page).getByRole('button', { name: '修改快捷入口' }).press('Enter')
    return page.getByRole('dialog', { name: '修改快捷入口' })
}

test(
    'web edits and keyboard sorting reserve desktop shortcuts in their original slots',
    { tag: ['@home.shortcuts', '@home.shortcuts.sync'] },
    async ({ page }) => {
        await page.setViewportSize(minimumViewport)
        const ids = ['agent-chat', 'action-note', 'agent-development', 'action-task']
        await openGuestHome(page, ids)
        await expect(shortcuts(page)).toHaveText(['新增文档', '新增待办'])
        const dialog = await edit(page)
        await expect(dialog.getByRole('group', { name: 'Agent' })).toHaveCount(0)
        await expect(dialog.locator('output')).toHaveText('2 / 6')
        await expect(dialog.getByText('已保留 2 个桌面端入口，网页可选 6 个。')).toBeVisible()
        for (const name of ['新增闹钟', '新增书签', '新建计划', '本机搜索'])
            await dialog.getByRole('checkbox', { name, exact: true }).press('Space')
        await expect(dialog.locator('output')).toHaveText('6 / 6')
        await expect(dialog.getByRole('checkbox', { name: '日历', exact: true })).toBeDisabled()
        await dialog.getByRole('button', { name: '保存' }).click()
        await expect(dialog).toBeHidden()
        const added = ['action-alarm', 'action-bookmark', 'action-plan', 'action-search']
        expect(await guestIds(page)).toEqual([...ids, ...added])
        await shortcuts(page).first().press('Space')
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('Space')
        await expect
            .poll(() => guestIds(page))
            .toEqual(['agent-chat', 'action-task', 'agent-development', 'action-note', ...added])
    },
)

test(
    'a stale shortcut dialog reloads the current layout before accepting further edits',
    { tag: ['@home.shortcuts', '@home.shortcuts.sync'] },
    async ({ page }, info) => {
        await page.setViewportSize(minimumViewport)
        await page.goto('/')
        const dialog = await edit(page)
        const bookmark = dialog.getByRole('checkbox', { name: '新增书签' })
        await bookmark.press('Space')
        // 模拟另一窗口刚落盘，当前页还没收到 storage 事件。
        const ids = ['agent-chat', 'action-plan']
        await page.evaluate(
            ({ key, ids }) => {
                localStorage.setItem(key, JSON.stringify({ revision: 0, pending: false, ids, searchEngine: 'bing' }))
            },
            { key: guestKey, ids },
        )
        const save = dialog.getByRole('button', { name: '保存' })
        await save.click()
        await expect(dialog.getByText('快捷入口已更新，请重新选择。')).toBeVisible()
        await expect(dialog.getByRole('checkbox', { name: '新建计划' })).toBeChecked()
        await expect(bookmark).not.toBeChecked()
        await expect(dialog.locator('output')).toHaveText('1 / 7')
        await expect(save).toBeInViewport({ ratio: 1 })
        await page.screenshot({ path: info.outputPath('shortcuts-conflict.png') })
        expect(await guestIds(page)).toEqual(ids)
        await bookmark.press('Space')
        await save.click()
        await expect(dialog).toBeHidden()
        expect(await guestIds(page)).toEqual([...ids, 'action-bookmark'])
        await page.reload()
        await expect(home(page).getByRole('combobox', { name: '搜索引擎' })).toHaveValue('bing')
        await expect(shortcuts(page)).toHaveText(['新建计划', '新增书签'])
    },
)

test(
    'confirming the web fallback leaves a desktop-only layout unchanged',
    { tag: ['@home.shortcuts', '@home.shortcuts.sync'] },
    async ({ page }) => {
        const ids = ['agent-chat', 'agent-assistant', 'agent-development', 'agent-providers', 'agent']
        await openGuestHome(page, ids)
        await expect(shortcuts(page)).toHaveText(defaults)
        const dialog = await edit(page)
        await expect(dialog.locator('output')).toHaveText('3 / 3')
        await dialog.getByRole('button', { name: '保存' }).click()
        await expect(dialog).toBeHidden()
        expect(await guestIds(page)).toEqual(ids)
    },
)

test(
    'workbench reconnect shares the pending preference download and edits during upload are still sent',
    { tag: ['@home.shortcuts.sync', '@account.sync'] },
    async ({ page }) => {
        let reads = 0
        let remote: ShortcutSnapshot = { revision: 1, ids: ['action-note'] }
        let releaseDownload: (() => void) | undefined
        let releaseUpload: (() => void) | undefined
        let failDownload: (() => void) | undefined
        await page.clock.install()
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: {
                    token: 'a'.repeat(43),
                    user: { id: 'a', username: 'alice', nickname: 'Alice', role: 'member' },
                },
            }),
        )
        await page.route('**/api/v1/home-shortcuts', async (route) => {
            if (route.request().method() === 'GET') {
                if (++reads === 1)
                    await new Promise<void>((resolve) => {
                        releaseDownload = resolve
                    })
                if (reads === 4) {
                    await new Promise<void>((resolve) => {
                        failDownload = resolve
                    })
                    return route.fulfill({ status: 503, json: {} })
                }
                return route.fulfill({ json: remote })
            }
            const patch = route.request().postDataJSON() as ShortcutSnapshot
            if (remote.revision === 1)
                await new Promise<void>((resolve) => {
                    releaseUpload = resolve
                })
            expect(patch.revision).toBe(remote.revision)
            remote = { ...patch, revision: remote.revision + 1 }
            await route.fulfill({ json: { ...remote, conflict: false } })
        })
        await page.goto('/')
        await signIn(page, 'alice')
        await expect.poll(() => !!releaseDownload).toBe(true)
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await page.clock.fastForward(200)
        releaseDownload?.()
        await expect(shortcuts(page)).toHaveText(['新增文档'])
        await page.clock.fastForward(500)
        const engine = home(page).getByRole('combobox', { name: '搜索引擎' })
        await engine.selectOption('bing')
        await expect.poll(() => !!releaseUpload).toBe(true)
        await engine.selectOption('duckduckgo')
        await expect(engine).toHaveValue('duckduckgo')
        releaseUpload?.()
        await expect
            .poll(() =>
                page.evaluate(() => {
                    const key = Object.keys(localStorage).find(
                        (key) => key.startsWith('aye.home.shortcuts.space:') && !key.endsWith(':guest'),
                    )
                    return key && JSON.parse(localStorage.getItem(key)!)
                }),
            )
            .toMatchObject({ revision: 3, pending: false, searchEngine: 'duckduckgo' })
        expect(remote.searchEngine).toBe('duckduckgo')
        expect(remote.revision).toBe(3)
        expect(reads).toBe(3)
        // 恢复连接时仍在等待的请求若失败，应立即补一次，不等下轮定时同步。
        const reconnect = () => page.evaluate(() => window.dispatchEvent(new Event('online')))
        await reconnect()
        await expect.poll(() => !!failDownload).toBe(true)
        await reconnect()
        await page.clock.fastForward(200)
        remote = { ...remote, revision: 4, searchEngine: 'google' }
        failDownload?.()
        await expect(engine).toHaveValue('google')
        expect(reads).toBe(5)
    },
)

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
        async function signOut(page: Page, name: string) {
            await page.getByRole('button', { name: '我的账号：' + name }).press('Enter')
            await page.getByRole('button', { name: '退出登录' }).press('Enter')
            await expect(page.getByText('未登录', { exact: true })).toBeVisible()
            await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
        }

        await page.setViewportSize(standardViewport)
        // 未按空间保存的设备偏好不应影响访客或新账号。
        await page.addInitScript(() => {
            localStorage.setItem('aye.home.shortcuts', '["action-note","action-task"]')
            localStorage.setItem('aye.settings.search-engine', 'duckduckgo')
        })
        await mock(page.context())
        const second = await browser.newContext({ viewport: minimumViewport })
        try {
            await mock(second)
            const other = await second.newPage()
            await page.goto('/')
            await expect(shortcuts(page)).toHaveText(defaults)
            await expect(engine(page)).toHaveValue('google')
            const download = page.waitForResponse('**/api/v1/home-shortcuts')
            await signIn(page, 'alice')
            await download
            await expect(shortcuts(page)).toHaveText(defaults)
            expect(updates).toEqual([])

            const firstEdit = await edit(page)
            await expect(firstEdit).toBeVisible()
            await expect(firstEdit.getByRole('button', { name: '载入旧版布局' })).toHaveCount(0)
            for (const name of ['新增闹钟', '新增待办', '新增待办'])
                await firstEdit.getByRole('checkbox', { name, exact: true }).press('Space')
            await expect(firstEdit.locator('.shortcut-option-order')).toHaveText(['2', '1'])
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
