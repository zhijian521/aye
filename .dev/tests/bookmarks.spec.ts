import { randomUUID } from 'node:crypto'
import { expect, test, type BrowserContext } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'
import { addBookmark, bookmarks, dropTileWithoutRebound, home, signIn } from './fixtures/home'

import type { Bookmark, BookmarkChange } from '../../app/src/contracts/bookmarks'

test(
    'home bookmarks import, open, edit, delete and reorder without a separate settings page',
    { tag: '@bookmarks' },
    async ({ page, context }) => {
        // Initial popup navigation is routed on the context, not the opener page.
        await context.route('https://example.com/guide/**', (route) =>
            route.fulfill({ status: 200, body: 'Bookmark destination' }),
        )
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        let iconRequests = 0
        await page.route('**/api/v1/bookmark-icon?*', (route) => {
            iconRequests++
            expect(new URL(route.request().url()).searchParams.get('host')).toBe('example.com')
            expect(route.request().headers().authorization).toBeUndefined()
            return route.fulfill({
                json: {
                    icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
                },
            })
        })
        await page.goto('/')
        const panel = bookmarks(page)
        const html = [
            '<!DOCTYPE NETSCAPE-Bookmark-file-1><TITLE>Bookmarks</TITLE>',
            '<DL><p><DT><H3>书签栏</H3><DL><p><DT><H3>资料</H3><DL><p><DT><H3>开发</H3><DL><p>',
            ...Array.from(
                { length: 23 },
                (_, i) => `<DT><A HREF="https://example.com/guide/${i + 1}">指南 ${i + 1}</A>`,
            ),
            '<DT><A HREF="chrome://settings/">浏览器设置</A></DL><p></DL><p></DL><p></DL><p>',
        ].join('\n')
        async function importHtml() {
            await panel.getByRole('button', { name: '新增书签' }).press('Enter')
            const addDialog = page.getByRole('dialog', { name: '新增书签' })
            await addDialog.getByRole('button', { name: '导入 HTML' }).press('Enter')
            const dialog = page.getByRole('dialog', { name: '导入 HTML 书签' })
            await dialog.getByLabel('HTML 书签文件').setInputFiles({
                name: 'bookmarks.html',
                mimeType: 'text/html',
                buffer: Buffer.from(html),
            })
            await dialog.getByRole('button', { name: '导入书签', exact: true }).press('Enter')
            await expect(dialog).toBeHidden()
        }
        await importHtml()
        await expect(home(page).getByText('已导入 23 条书签，已跳过 1 条不支持的书签。')).toBeVisible()
        const list = panel.getByRole('list', { name: '书签列表' })
        await expect(list.getByRole('listitem')).toHaveCount(23)
        await expect(panel.getByText('开发', { exact: true })).toHaveCount(0)
        const firstTile = list.getByRole('listitem').first()
        await firstTile.scrollIntoViewIfNeeded()
        const icon = firstTile.locator('.site-icon img')
        await expect(icon).toBeVisible()
        await expect(icon).toHaveCSS('width', '24px')
        await expect(icon).toHaveCSS('height', '24px')
        await expect(icon).toHaveCSS('border-radius', '5px')
        expect((await firstTile.boundingBox())!.width).toBeLessThan(260)
        const scrollMetrics = await list.evaluate((el) => ({
            overflows: el.scrollHeight > el.clientHeight,
            overflowsInline: el.scrollWidth > el.clientWidth,
            scrollbarWidth: getComputedStyle(el).scrollbarWidth,
            bottomGap: el.parentElement!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
        }))
        expect(scrollMetrics.overflows).toBe(true)
        expect(scrollMetrics.overflowsInline).toBe(false)
        expect(scrollMetrics.scrollbarWidth).toBe('none')
        expect(scrollMetrics.bottomGap).toBeLessThan(24)
        await importHtml()
        await expect(
            home(page).getByText('已导入 0 条书签，已跳过 23 条重复书签，已跳过 1 条不支持的书签。'),
        ).toBeVisible()

        const popupPromise = page.waitForEvent('popup')
        await list.getByRole('button', { name: '指南 1', exact: true }).click()
        const popup = await popupPromise
        await expect.poll(() => popup.url()).toBe('https://example.com/guide/1')
        await popup.close()
        const keyboardPopupPromise = page.waitForEvent('popup')
        await list.getByRole('button', { name: '指南 1', exact: true }).press('Enter')
        const keyboardPopup = await keyboardPopupPromise
        await expect.poll(() => keyboardPopup.url()).toBe('https://example.com/guide/1')
        await keyboardPopup.close()

        await list.getByRole('button', { name: '指南 1', exact: true }).click({ button: 'right' })
        const menu = page.getByRole('menu', { name: '书签操作' })
        await expect(menu).toBeVisible()
        await page.keyboard.press('ArrowDown')
        await expect(menu.getByRole('menuitem', { name: '删除书签' })).toBeFocused()
        await page.keyboard.press('Home')
        await expect(menu.getByRole('menuitem', { name: '修改书签' })).toBeFocused()
        await menu.getByRole('menuitem', { name: '修改书签' }).press('Enter')
        const editDialog = page.getByRole('dialog', { name: '修改书签' })
        const editedTitle = '常用开发文档'
        await editDialog.getByRole('textbox', { name: '书签名称' }).fill(editedTitle)
        await editDialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(editDialog).toBeHidden()
        await expect(list.getByRole('button', { name: editedTitle, exact: true })).toBeVisible()

        const first = list.getByRole('button', { name: editedTitle, exact: true })
        const second = list.getByRole('button', { name: '指南 2', exact: true })
        await expect(list.locator('.bookmark-drag-handle')).toHaveCount(0)
        await expect(first).toHaveAttribute('data-bookmark-handle', '')
        await first.hover()
        await expect(page.getByRole('tooltip')).toHaveText(editedTitle)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('tooltip')).toBeHidden()
        await first.scrollIntoViewIfNeeded()
        const a = (await first.boundingBox())!
        const b = (await second.boundingBox())!
        await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
        await page.mouse.down()
        await expect(list.locator('.home-tile.is-dragging').first()).toBeAttached()
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
        await dropTileWithoutRebound(page, first, Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'x' : 'y')
        await expect(list.getByRole('button').first()).toHaveText('指南 2')
        await page.reload()
        await expect(list.getByRole('button').first()).toHaveText('指南 2')
        await expect(list.locator('img').first()).toBeVisible()
        expect(iconRequests).toBe(1)
        const sortableTile = list.getByRole('button', { name: '指南 2', exact: true })
        await sortableTile.press('Space')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Space')
        await expect(list.getByRole('button').first()).toHaveText(editedTitle)

        await list.getByRole('button', { name: editedTitle, exact: true }).click({ button: 'right' })
        await page.getByRole('menuitem', { name: '删除书签' }).press('Enter')
        const confirm = page.getByRole('dialog', { name: '删除书签' })
        await confirm.getByRole('button', { name: '删除书签', exact: true }).press('Enter')
        await expect(confirm).toBeHidden()
        await expect(list.getByRole('button', { name: editedTitle, exact: true })).toBeHidden()
        await expect(list.locator('.bookmark-tile:focus')).toHaveCount(1)
    },
)

test(
    'guest bookmarks import once, sync on another device, replay after reconnect, and stay account scoped',
    { tag: '@bookmarks' },
    async ({ page, browser }) => {
        const remote = new Map<string, Map<string, Bookmark>>()
        const nested: Bookmark = {
            id: randomUUID(),
            title: '跨设备目录书签',
            url: 'https://example.com/nested',
            folderPath: ['工具', '参考'],
        }
        remote.set('a', new Map([[nested.id, nested]]))
        const second = await browser.newContext({ viewport: minimumViewport })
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
            await context.route('**/api/v1/project-todos', (route) =>
                route.fulfill({ json: { revision: 0, projects: [] } }),
            )
            await context.route('**/api/v1/logout', (route) => route.fulfill({ json: { ok: true } }))
            await context.route('**/api/v1/habits**', (route) =>
                route.fulfill({ status: 404, json: { error: '旧习惯接口' } }),
            )
            await context.route('**/api/v1/home-shortcuts', (route) =>
                route.fulfill({ json: { revision: 0, ids: null } }),
            )
            await context.route('**/api/v1/bookmarks', (route) => {
                const owner = route.request().headers().authorization?.slice(7, 8) ?? ''
                expect(owner).toMatch(/^[ab]$/)
                const list = remote.get(owner) ?? new Map<string, Bookmark>()
                remote.set(owner, list)
                if (route.request().method() === 'POST') {
                    const { changes } = route.request().postDataJSON() as { changes: BookmarkChange[] }
                    for (const change of changes) {
                        if (change.type === 'add') list.set(change.bookmark.id, change.bookmark)
                        else if (change.type === 'remove') list.delete(change.id)
                        else if (change.type === 'edit') {
                            const item = list.get(change.id)
                            if (item) list.set(item.id, { ...item, title: change.title, url: change.url })
                        } else if (change.type === 'move') {
                            const moved = list.get(change.id)
                            if (!moved || (change.beforeId !== null && !list.has(change.beforeId))) continue
                            const ordered = [...list.values()].filter((item) => item.id !== moved.id)
                            const target =
                                change.beforeId === null
                                    ? ordered.length
                                    : ordered.findIndex((item) => item.id === change.beforeId)
                            ordered.splice(target, 0, moved)
                            list.clear()
                            for (const item of ordered) list.set(item.id, item)
                        }
                    }
                }
                return route.fulfill({ json: { bookmarks: [...list.values()] } })
            })
        }
        try {
            await mock(page.context())
            await mock(second)
            await page.goto('/')
            await addBookmark(page, '访客书签')
            const original = bookmarks(page).getByRole('button', { name: '访客书签', exact: true })
            await expect(original).toBeVisible()
            await signIn(page, 'alice')
            await expect.poll(() => remote.get('a')?.size).toBe(2)
            await expect(page.locator('.workspace-sync-text')).toHaveText('已同步')
            await expect(bookmarks(page).getByText('正在同步', { exact: true })).toHaveCount(0)

            const other = await second.newPage()
            await other.goto('/')
            await signIn(other, 'alice')
            await expect(bookmarks(other).getByRole('button', { name: '访客书签', exact: true })).toBeVisible()
            await expect(bookmarks(other).getByRole('button', { name: '跨设备目录书签', exact: true })).toBeVisible()
            await page.route('**/api/v1/bookmarks', (route) => route.abort())
            await addBookmark(page, '离线新增')
            const sort = bookmarks(page).getByRole('button', { name: '离线新增', exact: true })
            await sort.press('Space')
            await page.keyboard.press('ArrowLeft')
            await page.keyboard.press('ArrowLeft')
            await page.keyboard.press('Space')
            await expect(bookmarks(page).getByRole('list').getByRole('button').first()).toHaveText('离线新增')
            await bookmarks(page).getByRole('button', { name: '访客书签', exact: true }).click({ button: 'right' })
            await page.getByRole('menuitem', { name: '删除书签' }).press('Enter')
            const deleteDialog = page.getByRole('dialog', { name: '删除书签' })
            await deleteDialog.getByRole('button', { name: '删除书签', exact: true }).press('Enter')
            await expect(bookmarks(page).getByRole('button', { name: '访客书签', exact: true })).toBeHidden()
            await expect(bookmarks(page).getByText('书签暂未同步，重连后会重试。')).toBeVisible()
            await expect(original).toBeHidden()
            await expect(page.locator('.workspace-sync-text')).toHaveText('工作台未同步')
            await page.unroute('**/api/v1/bookmarks')
            await page.evaluate(() => window.dispatchEvent(new Event('online')))
            await expect
                .poll(() => [...(remote.get('a')?.values() ?? [])].map((item) => item.title))
                .toEqual(['离线新增', '跨设备目录书签'])
            await expect(page.locator('.workspace-sync-text')).toHaveText('已同步')
            await other.evaluate(() => window.dispatchEvent(new Event('focus')))
            await expect(bookmarks(other).getByRole('button', { name: '离线新增', exact: true })).toBeVisible()
            await expect(bookmarks(other).getByRole('list').getByRole('button').first()).toHaveText('离线新增')
            await expect(bookmarks(other).getByRole('button', { name: '访客书签', exact: true })).toBeHidden()

            await page.getByRole('button', { name: '我的账号：alice' }).press('Enter')
            await page.getByRole('button', { name: '退出登录' }).press('Enter')
            await expect(
                page.getByRole('region', { name: '账号', exact: true }).getByText('未登录', { exact: true }),
            ).toBeVisible()
            await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
            await expect(sort).toBeVisible()
            await sort.click({ button: 'right' })
            await page.getByRole('menuitem', { name: '修改书签' }).press('Enter')
            const edit = page.getByRole('dialog', { name: '修改书签' })
            await edit.getByRole('textbox', { name: '书签名称' }).fill('退出后改名')
            await edit.getByRole('button', { name: '保存', exact: true }).press('Enter')
            const renamed = bookmarks(page).getByRole('button', { name: '退出后改名', exact: true })
            await expect(renamed).toBeVisible()
            await page.reload()
            await expect(renamed).toBeVisible()
            expect([...remote.get('a')!.values()].map((item) => item.title)).toEqual(['离线新增', '跨设备目录书签'])

            await signIn(page, 'bob')
            await expect.poll(() => remote.get('b')?.size).toBe(0)
            await expect(renamed).toBeHidden()
            await page.getByRole('button', { name: '我的账号：bob' }).press('Enter')
            await page.getByRole('button', { name: '退出登录' }).press('Enter')
            await expect(
                page.getByRole('region', { name: '账号', exact: true }).getByText('未登录', { exact: true }),
            ).toBeVisible()
            await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
            await expect(bookmarks(page).getByText('暂无书签')).toBeVisible()
            await signIn(page, 'alice')
            await expect
                .poll(() => [...remote.get('a')!.values()].map((item) => item.title))
                .toEqual(['退出后改名', '跨设备目录书签'])
            await expect(renamed).toBeVisible()
        } finally {
            await second.close()
        }
    },
)

test(
    'bookmark capacity conflicts survive cloud writes, reload and polling until resolved',
    { tag: '@bookmarks' },
    async ({ page }) => {
        const old: Bookmark = { id: randomUUID(), title: '云端旧书签', url: 'https://example.com/old' }
        let remote = [old]
        let posts = 0
        await page.route('**/api/v1/login', (route) => {
            const { username } = route.request().postDataJSON() as { username: string }
            return route.fulfill({
                json: {
                    token: username[0].repeat(43),
                    user: { id: username, username, nickname: username, role: 'member' },
                },
            })
        })
        await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
        await page.route('**/api/v1/habits/changes*', (route) =>
            route.fulfill({
                json: {
                    status: 'ready',
                    revision: 0,
                    reset: !new URL(route.request().url()).searchParams.has('since'),
                    changes: [],
                    nextOffset: null,
                },
            }),
        )
        await page.route('**/api/v1/notes/catalog', (route) => route.fulfill({ json: { revision: 0, entries: [] } }))
        await page.route('**/api/v1/home-shortcuts', (route) => route.fulfill({ json: { revision: 0, ids: null } }))
        await page.route('**/api/v1/bookmarks', (route) => {
            if (route.request().method() !== 'POST') return route.fulfill({ json: { bookmarks: remote } })
            posts++
            const { changes } = route.request().postDataJSON() as { changes: BookmarkChange[] }
            const next = new Map(remote.map((item) => [item.id, item]))
            for (const change of changes) {
                if (change.type === 'remove') next.delete(change.id)
                if (change.type === 'add') next.set(change.bookmark.id, change.bookmark)
                if (change.type === 'edit') {
                    const item = next.get(change.id)
                    if (item) next.set(item.id, { ...item, title: change.title, url: change.url })
                }
            }
            if (next.size > 1)
                return route.fulfill({ status: 409, json: { error: '书签容量已满，请删除一些后重试。' } })
            remote = [...next.values()]
            return route.fulfill({ json: { bookmarks: remote } })
        })
        await page.goto('/')
        await signIn(page, 'carol')
        const panel = bookmarks(page)
        const notice = panel.getByText(/有 [0-9]+ 项本机修改未同步/)
        const indicator = page.locator('.workspace-toolbar .workspace-sync').getByRole('status')
        const oldTile = panel.getByRole('button', { name: old.title, exact: true })
        const staged = panel.getByRole('button', { name: '超额书签', exact: true })
        const edited = panel.getByRole('button', { name: '改名后的书签', exact: true })
        await expect(oldTile).toBeVisible()
        await addBookmark(page, '超额书签')
        await expect(notice).toBeVisible()
        await expect(staged).toBeVisible()
        expect(posts).toBe(1)

        // 只读轮询不会重试冲突，也不会把冲突误报为同步成功。
        const rechecked = page.waitForResponse(
            (response) => response.url().endsWith('/api/v1/bookmarks') && response.request().method() === 'GET',
        )
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await rechecked
        await expect(indicator).toHaveText('工作台待确认')
        expect(posts).toBe(1)

        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '设置', exact: true })
            .press('Enter')
        await page
            .getByRole('navigation', { name: '设置二级导航' })
            .getByRole('button', { name: '账号', exact: true })
            .press('Enter')
        const syncSettings = page.getByRole('region', { name: '数据同步', exact: true })
        await syncSettings.getByRole('button', { name: '重新同步' }).press('Enter')
        const syncRows = syncSettings.getByRole('list', { name: '各项同步状态' })
        await expect(syncRows.getByRole('listitem').filter({ hasText: '清单与习惯' })).toContainText('已同步')
        await expect(syncRows.getByRole('listitem').filter({ hasText: '笔记' })).toContainText('已同步')
        await expect(syncRows.getByRole('listitem').filter({ hasText: '工作台' })).toContainText('待确认')
        await expect(syncSettings.getByRole('status')).toHaveText('待确认')
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '工作台', exact: true })
            .press('Enter')

        await staged.click({ button: 'right' })
        await page.getByRole('menuitem', { name: '修改书签' }).press('Enter')
        const edit = page.getByRole('dialog', { name: '修改书签' })
        await edit.getByRole('textbox', { name: '书签名称' }).fill('改名后的书签')
        await edit.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(edited).toBeVisible()

        await oldTile.click({ button: 'right' })
        await page.getByRole('menuitem', { name: '删除书签' }).press('Enter')
        await page
            .getByRole('dialog', { name: '删除书签' })
            .getByRole('button', { name: '删除书签', exact: true })
            .press('Enter')
        await expect.poll(() => remote.length).toBe(0)
        expect(posts).toBe(2)
        await expect(notice).toBeVisible()
        await expect(edited).toBeVisible()

        await page.reload()
        await signIn(page, 'carol')
        await expect(notice).toBeVisible()
        await expect(edited).toBeVisible()
        await expect(indicator).toHaveText('工作台待确认')
        await panel.getByRole('button', { name: '重新提交' }).click()
        await expect.poll(() => remote.map((item) => item.title)).toEqual(['改名后的书签'])
        await expect(notice).toBeHidden()
        await expect(indicator).toHaveText('已同步')

        await addBookmark(page, '不再保留的书签')
        await expect(notice).toBeVisible()
        await panel.getByRole('button', { name: '放弃本机修改' }).click()
        await expect(notice).toBeHidden()
        await expect(panel.getByRole('button', { name: '不再保留的书签', exact: true })).toBeHidden()
        expect(posts).toBe(4)
    },
)
