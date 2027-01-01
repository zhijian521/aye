import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { compactViewport, minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { addBookmark, bookmarks, checkHomeRows, dropTileWithoutRebound, home, navigation } from './fixtures/home'
import { useDesktopShell } from './fixtures/workbench'

import type { ProjectBoard, ProjectTask } from '../../app/src/contracts/project-todos'

test(
    'home view toggle keeps the composer and remembers the simple layout',
    { tag: ['@home', '@home.composer'] },
    async ({ page }, info) => {
        await useDesktopShell(page)
        await page.goto('/')
        const dashboard = home(page)
        const toggle = dashboard.locator('.home-view-toggle')
        const daily = dashboard.locator('.daily-line')
        const cards = dashboard.locator('.dashboard-card')
        const input = dashboard.getByRole('searchbox')
        await expect(cards).toHaveCount(4)
        await expect(toggle).toHaveAccessibleName('简洁模式')
        await expect(toggle).toHaveText('')
        await expect(toggle.locator('svg')).toBeVisible()
        await expect(daily).toBeVisible()
        const greeting = await daily.locator(':scope > span').allTextContents()
        await input.fill('保留我的草稿')
        const original = await input.elementHandle()
        await toggle.click()
        await expect(toggle).toHaveAccessibleName('详细模式')
        await expect(toggle).toBeFocused()
        await expect(toggle).toHaveText('')
        await expect(toggle.locator('svg')).toBeVisible()
        await expect(daily).toBeVisible()
        await expect(daily.locator(':scope > span')).toHaveText(greeting)
        await expect(cards).toHaveCount(0)
        await expect(dashboard.getByRole('heading', { name: 'Aye' })).toBeVisible()
        await page.keyboard.press('F1')
        await expect(input).toBeFocused()
        await expect(input).toHaveValue('保留我的草稿')
        await toggle.press('Space')
        await expect(cards).toHaveCount(4)
        await expect(input).toHaveValue('保留我的草稿')
        expect(await original.evaluate((node) => node.isConnected)).toBe(true)
        await toggle.press('Enter')
        for (const theme of ['stone', 'carbon']) {
            await page.evaluate((value) => localStorage.setItem('aye.settings.theme', value), theme)
            await page.reload()
            await expect(toggle).toHaveAccessibleName('详细模式')
            await expect(cards).toHaveCount(0)
            for (const size of [standardViewport, minimumViewport]) {
                await page.setViewportSize(size)
                for (const mode of ['simple', 'detailed']) {
                    await expect(toggle).toBeInViewport({ ratio: 1 })
                    await expect(daily).toBeInViewport({ ratio: 1 })
                    await expect(input).toBeInViewport({ ratio: 1 })
                    const bounds = (await toggle.boundingBox())!
                    const title = (await dashboard.locator('.brand-title').boundingBox())!
                    expect(bounds.x).toBeGreaterThan(title.x + title.width)
                    await page.mouse.move(0, 0)
                    await page.screenshot({ path: info.outputPath(`home-${mode}-${theme}-${size.width}.png`) })
                    await toggle.click()
                }
            }
        }
        await toggle.press('Enter')
        await page.reload()
        await expect(cards).toHaveCount(4)
    },
)

test(
    'F1 focuses Home or toggles a desktop dialog without disturbing the page',
    {
        tag: ['@home', '@home.composer', '@shell'],
    },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.goto('/')
        const bar = home(page).locator('.home-composer')
        const dialog = page.getByRole('dialog', { name: '快速输入' })
        const input = dialog.locator('textarea')
        await bar.getByRole('button', { name: '对话', exact: true }).click()
        await bar.locator('textarea').fill('首页内容')
        await bar.getByRole('button', { name: '搜索', exact: true }).focus()
        await page.keyboard.press('F1')
        await expect(bar.locator('textarea')).toBeFocused()
        await expect(bar.locator('textarea')).toHaveValue('首页内容')
        await expect(dialog).toHaveCount(0)

        const calendar = navigation(page).getByRole('button', { name: '日历', exact: true })
        await calendar.click()
        await calendar.focus()
        await page.keyboard.press('Control+F1')
        await calendar.dispatchEvent('keydown', { key: 'F1', isComposing: true })
        await expect(dialog).toHaveCount(0)
        await page.keyboard.down('F1')
        await page.keyboard.down('F1')
        await page.keyboard.up('F1')
        await expect(input).toBeFocused()
        await input.fill('快速输入')
        await input.press('Shift+Enter')
        await input.pressSequentially('Aye')
        await expect(input).toHaveValue('快速输入\nAye')
        await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
        await expect(dialog).toBeVisible()
        await input.press('Escape')
        await expect(calendar).toBeFocused()
        await page.keyboard.press('F1')
        await expect(input).toHaveValue('快速输入\nAye')
        await input.press('F1')
        await expect(dialog).toHaveCount(0)
        await page.keyboard.press('F1')
        await page.mouse.click(20, 20)
        await expect(dialog).toHaveCount(0)
        await page.keyboard.press('F1')
        for (const size of [minimumViewport, compactViewport, standardViewport, { width: 1600, height: 1000 }]) {
            await page.setViewportSize(size)
            await expect(dialog).toBeInViewport({ ratio: 1 })
            await expect(dialog.getByRole('listbox')).toBeInViewport({ ratio: 1 })
            expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        }
    },
)

test(
    'F1 opens tasks repeatedly from calendar and agenda and finds local notes from settings',
    {
        tag: ['@home', '@home.composer', '@home-tasks', '@home-notes', '@todos.editor', '@shell'],
    },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.goto('/')
        const dialog = page.getByRole('dialog', { name: '快速输入' })
        await home(page).getByRole('button', { name: '新增待办' }).first().click()
        const title = page.getByRole('textbox', { name: '任务标题' })
        await title.fill('日历快速检索')
        await title.press('Control+Enter')
        await expect(title).toBeHidden()
        await navigation(page).getByRole('button', { name: '日历', exact: true }).click()
        for (let i = 0; i < 2; i++) {
            await page.keyboard.press('F1')
            await expect(dialog.getByRole('searchbox')).toHaveValue('')
            await dialog.locator('select').selectOption('local')
            await dialog.getByRole('searchbox').fill('快速检索')
            await expect(dialog.getByRole('listbox').getByRole('option')).toHaveCount(1)
            await page.keyboard.press('Enter')
            await expect(dialog).toHaveCount(0)
            await expect(title).toHaveValue('日历快速检索')
            await title.press('F1')
            await expect(dialog).toHaveCount(0)
            await title.press('Escape')
            await expect(title).toBeHidden()
        }
        await navigation(page).getByRole('button', { name: '笔记文档' }).click()
        await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新增文档' }).click()
        const heading = page.getByRole('heading', { name: '无标题', exact: true })
        await expect(heading).toBeVisible()
        await page
            .getByRole('navigation', { name: '一级导航', exact: true })
            .getByRole('button', { name: '设置', exact: true })
            .click()
        await page.keyboard.press('F1')
        await dialog.getByRole('searchbox').fill('无标题')
        await dialog.getByRole('option', { name: /笔记文档/ }).click()
        await expect(heading).toBeVisible()
        await expect(dialog).toHaveCount(0)
    },
)

test(
    'a late note editor respects directory focus and F1 returns to the Markdown caret',
    {
        tag: ['@home', '@home.composer', '@notes', '@notes.editor', '@production'],
    },
    async ({ page }) => {
        await useDesktopShell(page)
        let resume!: () => void
        const released = new Promise<void>((resolve) => {
            resume = resolve
        })
        await page.route(/MarkdownEditor-.*\.js$/, async (route) => {
            await released
            await route.continue()
        })
        await page.goto('/')
        await navigation(page).getByRole('button', { name: '笔记文档' }).click()
        await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新增文档' }).click()
        await expect(page.getByRole('heading', { name: '无标题', exact: true })).toBeVisible()
        const manage = page.getByRole('button', { name: '管理笔记库' })
        await manage.press('Enter')
        await expect(page.getByRole('menu')).toBeVisible()
        await page.keyboard.press('Escape')
        resume()
        const editor = page.getByLabel('Markdown 正文')
        await expect(editor).toBeVisible()
        await expect(manage).toBeFocused()
        await editor.click()
        await page.keyboard.type('AC')
        await editor.press('End')
        await editor.press('ArrowLeft')
        const caret = () =>
            editor.evaluate((el) => {
                const selection = document.getSelection()
                return selection && el.contains(selection.focusNode) ? selection.focusOffset : -1
            })
        await expect.poll(caret).toBe(1)
        await page.keyboard.press('F1')
        const input = page.getByRole('dialog', { name: '快速输入' }).getByRole('searchbox')
        await expect(input).toBeFocused()
        await input.fill('临时检索')
        await input.press('Escape')
        await expect(editor).toBeFocused()
        await expect.poll(caret).toBe(1)
        await page.keyboard.type('B')
        await expect(editor).toHaveText('ABC')
    },
)

test('browser leaves F1 to the host', { tag: ['@home', '@home.composer'] }, async ({ page }) => {
    await page.goto('/')
    await navigation(page).getByRole('button', { name: '日历', exact: true }).click()
    expect(
        await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', cancelable: true }))),
    ).toBe(true)
    await expect(page.locator('.quick-input-dialog')).toHaveCount(0)
})

test('the workbench keeps Home above Schedule and Records', { tag: ['@home', '@shell'] }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')

    const groups = navigation(page).locator('.nav-group')
    await expect(groups).toHaveCount(3)
    await expect(groups.first().locator('.group-label')).toHaveCount(0)
    await expect(groups.first().getByRole('button')).toHaveText(['首页'])
    await expect(groups.locator('.group-label')).toHaveText(['日程', '记录'])
    await expect(groups.nth(1).locator('.nav-item .label')).toHaveText(['日历', '待办清单', '闹钟提醒'])
    await expect(groups.last().locator('.nav-item .label')).toHaveText(['习惯计划', '笔记文档'])
})

test('Home stays first in the compact workbench flyout', { tag: ['@home', '@shell'] }, async ({ page }) => {
    await useDesktopShell(page)
    await page.setViewportSize(minimumViewport)
    await page.goto('/')
    const entry = page.getByRole('button', { name: '工作台', exact: true })
    const first = navigation(page).getByRole('button').first()
    await entry.press('ArrowDown')
    await expect(first).toHaveText('首页')
    await expect(first).toHaveAttribute('aria-current', 'page')
    await page.keyboard.press('ArrowDown')
    await expect(navigation(page).getByRole('button', { name: '日历' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(navigation(page)).toBeHidden()
    await entry.press('ArrowDown')
    await expect(first).not.toHaveAttribute('aria-current')
    await first.press('Enter')
    await expect(home(page)).toBeFocused()
})

test(
    'home cards use compact icon actions and distribute quick links across wide cards',
    { tag: ['@home', '@home.composer', '@home.shortcuts'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1000 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')

        const dashboard = home(page)
        const cardHeadings = dashboard.locator('.dashboard-card > .card-heading h2')
        await expect(cardHeadings).toHaveCount(4)
        expect(
            await cardHeadings.evaluateAll((headings) =>
                headings.map((heading) => getComputedStyle(heading).fontWeight),
            ),
        ).toEqual(['400', '400', '400', '400'])
        const dashboardBox = await dashboard.locator('.workbench-dashboard').boundingBox()
        expect(dashboardBox).not.toBeNull()
        expect(dashboardBox!.width).toBeLessThanOrEqual(1440)
        const contentBox = await dashboard.locator('..').boundingBox()
        expect(contentBox).not.toBeNull()
        expect(
            Math.abs(dashboardBox!.x + dashboardBox!.width / 2 - (contentBox!.x + contentBox!.width / 2)),
        ).toBeLessThanOrEqual(1)
        await expect(dashboard.locator('.brand-title')).toHaveCSS('font-size', '64px')
        const search = dashboard.getByRole('search')
        await expect(search).toHaveCSS('width', '840px')
        await expect(search.getByRole('searchbox')).toHaveCSS('font-size', '15px')
        await expect(dashboard.locator('.workbench-dashboard')).toHaveCSS('padding-block-start', '20px')
        await expect(dashboard.locator('.workbench-dashboard')).toHaveCSS('padding-block-end', '20px')
        const searchAction = dashboard.getByRole('button', { name: '在浏览器中打开' })
        await expect(searchAction.locator('svg')).toHaveAttribute('aria-hidden', 'true')
        await expect(searchAction.locator('svg path').first()).toBeVisible()
        const [searchBox, actionBox, gridBox] = await Promise.all([
            search.boundingBox(),
            searchAction.boundingBox(),
            dashboard.locator('.dashboard-grid').boundingBox(),
        ])
        if (!searchBox || !actionBox || !gridBox) throw new Error('Expected the search form, action and card grid')
        expect(searchBox.height).toBeGreaterThan(90)
        expect(actionBox.y + actionBox.height).toBeLessThan(searchBox.y + searchBox.height)
        expect(actionBox.y).toBeGreaterThan(searchBox.y + searchBox.height / 2)
        expect(gridBox.y - searchBox.y - searchBox.height).toBeGreaterThan(20)
        const shelf = dashboard.locator('.shelf')
        await expect(shelf.getByRole('region')).toHaveCount(2)
        await expect(dashboard.getByRole('region', { name: '最近笔记' })).toBeVisible()
        await expect(dashboard.getByRole('button', { name: '查看全部' })).toBeVisible()
        await expect(bookmarks(page).getByRole('button', { name: '新增书签' })).toBeVisible()
        await expect(dashboard.getByText(/项待处理|条书签/)).toHaveCount(0)

        const shortcuts = dashboard.getByRole('list', { name: '快捷入口' })
        const columnCount = await shortcuts.evaluate(
            (element) => getComputedStyle(element).gridTemplateColumns.split(' ').length,
        )
        expect(columnCount).toBeGreaterThan(1)

        await page.setViewportSize({ width: 1280, height: 900 })
        await expect(search).toHaveCSS('width', '720px')
        expect((await search.boundingBox())!.height).toBeGreaterThan(90)
    },
)

for (const desktop of [true, false]) {
    test(
        `home cards stay at the bottom and expand the shelf on tall ${desktop ? 'desktop' : 'browser'} windows`,
        { tag: ['@home', '@home.shortcuts', '@bookmarks', '@home.composer'] },
        async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            if (desktop) await useDesktopShell(page)
            await page.goto('/')
            await page.evaluate(
                (items) =>
                    new Promise<void>((resolve, reject) => {
                        const open = indexedDB.open('aye.bookmarks', 1)
                        open.onupgradeneeded = () => open.result.createObjectStore('lists')
                        open.onerror = () => reject(open.error)
                        open.onsuccess = () => {
                            const db = open.result
                            const tx = db.transaction('lists', 'readwrite')
                            tx.objectStore('lists').put({ bookmarks: items, pending: [] }, 'guest')
                            tx.oncomplete = () => {
                                db.close()
                                resolve()
                            }
                            tx.onabort = () => {
                                db.close()
                                reject(tx.error)
                            }
                        }
                    }),
                Array.from({ length: 72 }, (_, index) => ({
                    id: randomUUID(),
                    title: `书签 ${index}`,
                    url: `https://example.org/${index}`,
                })),
            )
            await page.route('**/api/v1/bookmark-icon?*', (route) => route.abort())
            await page.goto('/')
            const dashboard = home(page)
            const list = bookmarks(page).locator('.bookmark-list')
            await expect(list.locator('li')).toHaveCount(72)
            const shortcuts = dashboard.locator('.compact-list')
            const order = await shortcuts.locator('li').allTextContents()
            expect(order).toHaveLength(3)
            const tileColors = await dashboard
                .locator('.shelf .site-icon, .shelf .item-mark')
                .evaluateAll((tiles) => tiles.map((tile) => getComputedStyle(tile).backgroundColor))
            expect(tileColors).toHaveLength(72 + order.length)
            expect(new Set(tileColors).size).toBe(1)
            const input = dashboard.getByRole('searchbox')
            await input.fill('保留搜索内容')
            await input.blur()
            for (const viewport of [
                minimumViewport,
                compactViewport,
                { ...compactViewport, height: 860 },
                standardViewport,
                { width: 1920, height: 1080 },
                minimumViewport,
            ]) {
                await page.setViewportSize(viewport)
                const tall = viewport.height >= 860
                const shelf = dashboard.locator('.shelf')
                await expect(shelf).toBeInViewport({ ratio: 0.99 })
                const bounds = await dashboard.locator('.workbench-dashboard').evaluate((element) => {
                    const box = (selector: string) => element.querySelector(selector)!.getBoundingClientRect()
                    return {
                        bottom:
                            element.getBoundingClientRect().bottom -
                            parseFloat(getComputedStyle(element).paddingBottom) -
                            box('.shelf').bottom,
                        gap: box('.todo-card').top - box('.home-composer').bottom,
                        overflow: element.scrollWidth - element.clientWidth,
                        pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
                    }
                })
                expect(bounds.bottom).toBeCloseTo(0, 0)
                expect(bounds.gap).toBeGreaterThan(15)
                expect(bounds.overflow).toBe(0)
                expect(bounds.pageOverflow).toBeLessThanOrEqual(1)
                for (const region of [list, shortcuts]) {
                    const rows = await region.evaluate((element) => {
                        const { top, bottom } = element.getBoundingClientRect()
                        const items = Array.from(element.children, (item) => item.getBoundingClientRect())
                        const visible = items.filter((item) => item.top < bottom && item.bottom > top)
                        return new Set(visible.map((item) => item.top)).size
                    })
                    expect(rows).toBe(region === list ? (tall ? 3 : 2) : tall ? 2 : 1)
                }
                await expect(shortcuts.locator('li')).toHaveText(order)
                await expect(input).toHaveValue('保留搜索内容')
            }
            const last = list.getByRole('button').last()
            await last.focus()
            await expect(last).toBeInViewport()
            await expect(last).toBeFocused()
        },
    )
}

test(
    'home engine icons share the picker hit area beside square mode buttons',
    { tag: ['@home', '@home.composer'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const bar = home(page).locator('.home-composer')
        const modes = bar.getByRole('group', { name: '输入方式' }).getByRole('button')
        await expect(modes).toHaveCount(3)
        for (const viewport of [{ width: 1440, height: 900 }, minimumViewport]) {
            await page.setViewportSize(viewport)
            const sizes = await modes.evaluateAll((buttons) =>
                buttons.map((button) => {
                    const { width, height } = button.getBoundingClientRect()
                    return { width, height, radius: parseFloat(getComputedStyle(button).borderRadius) }
                }),
            )
            for (const size of sizes) {
                expect(size).toEqual(sizes[0])
                expect(size.width).toBe(size.height)
                expect(size.radius).toBeGreaterThan(0)
            }
        }

        const picker = bar.getByRole('combobox', { name: '搜索引擎' })
        const icon = bar.locator('.engine-picker img')
        const icons = new Set<string>()
        await bar.getByRole('searchbox').fill('Aye')
        for (const provider of ['google', 'bing', 'duckduckgo']) {
            await picker.selectOption(provider)
            await expect(icon).toBeVisible()
            const src = await icon.evaluate(async (image: HTMLImageElement) => {
                await image.decode()
                return image.getAttribute('src')!
            })
            icons.add(src)
            await expect(bar.getByRole('listbox').locator('img')).toHaveAttribute('src', src)
            const rect = (await icon.boundingBox())!
            await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
            await expect(picker).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
            expect(await picker.evaluate((select) => select.matches(':hover'))).toBe(true)
        }
        expect(icons.size).toBe(3)
        await page.mouse.down()
        await page.mouse.up()
        await expect(bar.locator('select:open')).toBeVisible()
        await page.keyboard.press('Escape')
        await picker.selectOption('local')
        await expect(icon).toHaveCount(0)
        await expect(bar.locator('.local-icon')).toBeVisible()
    },
)

test(
    'home modes are icon-only and keep the input and local search without a network',
    { tag: ['@home', '@home-tasks', '@home.composer'] },
    async ({ page }) => {
        await page.goto('/')
        const bar = home(page).locator('.home-composer')
        const modes = bar.getByRole('group', { name: '输入方式' })
        await expect(modes.getByRole('button')).toHaveText(['', '', ''])
        await expect(modes.locator('svg')).toHaveCount(3)
        await bar.getByRole('searchbox').press('Tab')
        const searchMode = modes.getByRole('button', { name: '搜索', exact: true })
        await expect(searchMode).toBeFocused()
        expect(await searchMode.evaluate((button) => getComputedStyle(button, '::after').content)).toContain('搜索')
        const initialHeight = (await bar.locator('form').boundingBox())!.height
        await bar.getByRole('searchbox').fill('设计首页')
        expect((await bar.locator('form').boundingBox())!.height).toBe(initialHeight)
        for (const name of ['对话', 'Agent', '搜索']) {
            const button = modes.getByRole('button', { name, exact: true })
            await button.click()
            await expect(button).toHaveAttribute('aria-pressed', 'true')
            await expect(bar.locator('textarea')).toHaveValue('设计首页')
        }
        await bar.locator('select').selectOption('local')
        await expect(bar.getByText('没有匹配的本机内容')).toBeVisible()
        await bar.getByRole('searchbox').press('Escape')
        await home(page).getByRole('button', { name: '新增待办' }).first().click()
        const title = page.getByRole('textbox', { name: '任务标题' })
        await title.fill('设计首页待办')
        await title.press('Control+Enter')
        await expect(title).toBeHidden()
        await expect(home(page).getByRole('checkbox', { name: '设计首页待办' })).toBeVisible()
        await bar.getByRole('searchbox').fill('首页待办')
        await expect(bar.getByRole('option', { name: /设计首页待办/ })).toBeVisible()
        await bar.getByRole('searchbox').press('Enter')
        await expect(page.getByRole('dialog').locator('textarea').first()).toHaveValue('设计首页待办')
        await page.keyboard.press('Escape')
    },
)

test(
    'home shortcut cards show selection order in a grid and restore focus when saved',
    { tag: ['@home', '@home.shortcuts'] },
    async ({ page }) => {
        await page.goto('/')
        const opener = home(page).getByRole('button', { name: '修改快捷入口' })
        await expect(opener).toBeVisible()
        await expect(page.locator('.shortcut-option')).toHaveCount(0)
        await opener.click()
        const edit = page.getByRole('dialog', { name: '修改快捷入口' })
        const cards = edit.locator('.shortcut-option')
        await expect(edit.getByRole('group', { name: '工作台', exact: true }).locator('.shortcut-option')).toHaveText([
            '日历',
            '待办清单',
            '闹钟提醒',
            '习惯计划',
            '笔记文档',
        ])
        await expect(edit.getByRole('group', { name: 'Agent' })).toHaveCount(0)
        for (const name of ['日常收益', '工具箱', '维护公告', '助手设置', '通用', '账号']) {
            await expect(edit.getByRole('checkbox', { name, exact: true })).toBeEnabled()
        }
        await expect(cards.locator('.shortcut-option-order')).toHaveText(['1', '2', '3'])
        const rows = await cards.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top))
        expect(rows.slice(0, 3)).toEqual([rows[0], rows[0], rows[0]])
        expect(rows[3]).toBeGreaterThan(rows[0])
        const option = (name: string) => edit.getByRole('checkbox', { name, exact: true })
        for (const name of ['角色档案', '养成目标', '总览', '综合收支', '物价行情']) await option(name).press('Space')
        await expect(edit.locator('output')).toHaveText('8 / 8')
        await expect(option('活动日历')).toBeDisabled()
        await option('养成目标').press('Space')
        await expect(option('活动日历')).toBeEnabled()
        await option('活动日历').press('Space')
        await expect(cards.locator('.shortcut-option-order')).toHaveText(['1', '2', '3', '5', '6', '7', '4', '8'])
        await edit.getByRole('button', { name: '保存' }).click()
        await expect(opener).toBeFocused()
        await expect(page.locator('.shortcut-option')).toHaveCount(0)
        await page.setViewportSize(minimumViewport)
        await page.reload()
        const shortcuts = home(page).getByRole('region', { name: '快捷入口' })
        const items = shortcuts.getByRole('listitem')
        await expect(items).toHaveCount(8)
        await expect(items.nth(4)).toHaveText('总览')
        await expect(items.nth(5)).toHaveText('综合收支')
        const calendar = shortcuts.getByRole('button', { name: '快捷打开活动日历' })
        await expect(calendar).toBeInViewport({ ratio: 1 })
        await calendar.focus()
        await expect(page.getByRole('tooltip')).toHaveText('活动日历')
        await calendar.press('Enter')
        await expect(page.getByRole('region', { name: '活动日历', exact: true })).toBeVisible()
    },
)

test(
    'bookmark and shortcut icons stay in place on hover with motion enabled',
    { tag: ['@home', '@home.shortcuts', '@bookmarks'] },
    async ({ page }) => {
        await page.route('**/api/v1/bookmark-icon?*', (route) => route.abort())
        await page.goto('/')
        await addBookmark(page, '参考资料')
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        for (const area of [bookmarks(page), home(page).getByRole('list', { name: '快捷入口' })]) {
            const icon = area.locator('.tile-face').first()
            const shadow = await icon.evaluate((el) => getComputedStyle(el).boxShadow)
            await icon.hover()
            await expect(icon).not.toHaveCSS('box-shadow', shadow)
            await expect(icon).toHaveCSS('transform', 'none')
        }
    },
)

test(
    'home shortcut drag, cancel and keyboard reorder preserve grid, focus and saved order without opening a page',
    { tag: ['@home', '@home.shortcuts'] },
    async ({ page }) => {
        await page.setViewportSize(standardViewport)
        await page.goto('/')
        const list = home(page).getByRole('list', { name: '快捷入口' })
        const buttons = list.getByRole('button')
        const first = list.getByRole('button', { name: '新增待办', exact: true })
        const initial = ['新增待办', '新增文档', '新增闹钟']
        const moved = ['新增文档', '新增待办', '新增闹钟']
        await expect(buttons).toHaveText(initial)
        const mark = first.locator('.tile-face')
        const firstColor = await mark.evaluate((el) => getComputedStyle(el).color)
        const idleShadow = await mark.evaluate((el) => getComputedStyle(el).boxShadow)
        await first.hover()
        await expect(mark).not.toHaveCSS('box-shadow', idleShadow)
        const height = (await list.boundingBox())!.height
        const target = (await buttons.nth(1).boundingBox())!
        await page.mouse.down()
        await expect(list.locator('[data-dnd-dragging]')).toHaveCount(1)
        await expect(list.locator('[data-dnd-placeholder] .tile-face')).toHaveCSS('outline-style', 'dashed')
        await expect(page.getByRole('tooltip')).toBeHidden()
        await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
        await expect(list.locator('.is-drop-target .tile-face')).toHaveCSS('outline-style', 'solid')
        expect((await list.boundingBox())!.height).toBe(height)
        await dropTileWithoutRebound(page, first, 'x')
        await expect(buttons).toHaveText(moved)
        await expect(mark).toHaveCSS('color', firstColor)
        await page.reload()
        await expect(buttons).toHaveText(moved)
        await expect(mark).toHaveCSS('color', firstColor)
        await home(page).getByRole('button', { name: '修改快捷入口' }).click()
        const edit = page.getByRole('dialog', { name: '修改快捷入口' })
        await expect(edit.locator('.shortcut-option-order')).toHaveText(['2', '1', '3'])
        await page.keyboard.press('Escape')
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await first.press('Space')
        await page.keyboard.press('ArrowLeft')
        await page.keyboard.press('Escape')
        await expect(list.locator('[data-dnd-placeholder]')).toHaveCount(0)
        await expect(buttons).toHaveText(moved)
        await expect(first).toBeFocused()
        await first.press('Space')
        await page.keyboard.press('ArrowLeft')
        await page.keyboard.press('Space')
        await expect(buttons).toHaveText(initial)
        await expect(first).toBeFocused()
        await expect(mark).toHaveCSS('transform', 'none')
        await page.reload()
        await expect(buttons).toHaveText(initial)
        await first.hover()
        await page.mouse.down()
        await expect(list.locator('[data-dnd-dragging]')).toHaveCount(1)
        await page.mouse.up()
        await expect(list.locator('[data-dnd-placeholder]')).toHaveCount(0)
        await expect(buttons).toHaveText(initial)
        // 操作入口直接执行：新增闹钟打开闹钟弹窗，而不是跳转页面。
        await list.getByRole('button', { name: '新增闹钟', exact: true }).click()
        await expect(page.getByRole('dialog', { name: '新增闹钟' })).toBeVisible()
    },
)

test(
    'home shortcuts reuse the task, bookmark, local search and habit plan actions',
    { tag: ['@home', '@home.shortcuts', '@habits', '@bookmarks', '@home-tasks'] },
    async ({ page }) => {
        await page.goto('/')
        const dashboard = home(page)
        const list = dashboard.getByRole('list', { name: '快捷入口' })
        await dashboard.getByRole('button', { name: '修改快捷入口' }).click()
        const edit = page.getByRole('dialog', { name: '修改快捷入口' })
        for (const name of ['新增书签', '新建计划', '本机搜索'])
            await edit.getByRole('checkbox', { name }).press('Space')
        await edit.getByRole('button', { name: '保存' }).click()
        for (const name of ['新增待办', '新增书签']) {
            const opener = list.getByRole('button', { name, exact: true })
            await expect(opener).toBeEnabled()
            await opener.press('Enter')
            await expect(page.getByRole('dialog', { name })).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(opener).toBeFocused()
        }
        await dashboard.getByRole('searchbox').fill('保留草稿')
        await list.getByRole('button', { name: '本机搜索' }).click()
        await expect(dashboard.getByRole('searchbox')).toBeFocused()
        await expect(dashboard.getByRole('searchbox')).toHaveValue('保留草稿')
        await expect(dashboard.locator('.home-composer select')).toHaveValue('local')
        await page.keyboard.press('Escape')
        await list.getByRole('button', { name: '新建计划' }).click()
        await expect(page.getByRole('dialog', { name: '新建计划' })).toBeVisible()
    },
)

test(
    'saved shortcuts distinguish workbench, fantasy and application settings',
    { tag: ['@home', '@home.shortcuts', '@fantasy.navigation', '@shell'] },
    async ({ page }, info) => {
        await page.setViewportSize(standardViewport)
        await page.goto('/')
        await home(page).getByRole('button', { name: '修改快捷入口' }).click()
        const edit = page.getByRole('dialog', { name: '修改快捷入口' })
        const destinations = ['习惯计划', '日常收益', '工具箱', '助手设置', '通用']
        for (const name of destinations) await edit.getByRole('checkbox', { name, exact: true }).press('Space')
        await page.screenshot({ path: info.outputPath('shortcuts-wide.png') })
        await edit.getByRole('button', { name: '保存' }).click()
        await expect(edit).toBeHidden()
        await page.setViewportSize(compactViewport)
        for (const name of destinations) {
            await page.reload()
            await home(page)
                .getByRole('button', { name: '快捷打开' + name, exact: true })
                .click()
            await expect(page.getByRole('main').getByRole('region', { name, exact: true }).first()).toBeVisible()
        }
    },
)

test(
    'maintenance shortcut opens the official site and keeps home active',
    { tag: ['@home', '@home.shortcuts', '@fantasy.navigation'] },
    async ({ page, context }) => {
        const url = 'https://xyq.163.com/news/update/'
        await context.route(url, (route) => route.fulfill({ body: 'Official notices' }))
        await page.goto('/')
        await home(page).getByRole('button', { name: '修改快捷入口' }).click()
        const edit = page.getByRole('dialog', { name: '修改快捷入口' })
        await edit.getByRole('checkbox', { name: '维护公告' }).press('Space')
        await edit.getByRole('button', { name: '保存' }).click()
        const popup = context.waitForEvent('page')
        const notice = home(page).getByRole('button', { name: '维护公告', exact: true })
        await notice.press('Enter')
        const tab = await popup
        await expect(tab).toHaveURL(url)
        await tab.close()
        await expect(notice).toBeFocused()
    },
)

test(
    'desktop home shortcuts open the selected Agent workspace',
    { tag: ['@home', '@home.shortcuts'] },
    async ({ page }, info) => {
        await useDesktopShell(page)
        await page.setViewportSize(minimumViewport)
        await page.addInitScript(() => localStorage.setItem('aye.settings.theme', 'carbon'))
        await page.goto('/')
        await home(page).getByRole('button', { name: '修改快捷入口' }).click()
        const edit = page.getByRole('dialog', { name: '修改快捷入口' })
        const agent = edit.getByRole('group', { name: 'Agent', exact: true })
        const destinations = ['对话', '工作台', '工程开发', '供应商', 'Agent 设置']
        for (const name of destinations) await agent.getByRole('checkbox', { name, exact: true }).press('Space')
        const save = edit.getByRole('button', { name: '保存' })
        await expect(save).toBeInViewport({ ratio: 1 })
        await expect(edit.locator('output')).toBeInViewport({ ratio: 1 })
        await page.screenshot({ path: info.outputPath('shortcuts-minimum.png') })
        await save.click()
        for (const name of destinations) {
            await home(page)
                .getByRole('button', { name: '快捷打开' + name, exact: true })
                .click()
            await expect(page.getByRole('main').getByRole('region', { name, exact: true }).first()).toBeVisible()
            await page.reload()
        }
    },
)

test(
    'home suggestions find notes and bookmarks and honor keyboard selection',
    { tag: ['@home', '@home-notes', '@bookmarks', '@home.composer'] },
    async ({ page, context }) => {
        const url = 'https://example.com/'
        await context.route(url, (route) => route.fulfill({ body: 'bookmark' }))
        await page.route('**/api/v1/bookmark-icon?*', (route) => route.abort())
        await page.goto('/')
        await addBookmark(page, '无标题参考')
        await expect(bookmarks(page).locator('.initial')).toHaveAttribute('data-initial', '无')
        await navigation(page).getByRole('button', { name: '笔记文档' }).click()
        await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新增文档' }).click()
        await expect(page.getByRole('heading', { name: '无标题', exact: true })).toBeVisible()
        await navigation(page).getByRole('button', { name: '首页', exact: true }).click()
        const bar = home(page).locator('.home-composer')
        const input = bar.getByRole('searchbox')
        await bar.locator('select').selectOption('local')
        await input.fill('无标题')
        const suggestions = bar.getByRole('listbox', { name: '搜索建议' })
        await expect(suggestions.getByRole('option')).toHaveCount(2)
        await input.press('ArrowDown')
        await expect(suggestions.getByRole('option', { selected: true })).toContainText('无标题参考')
        const [popup] = await Promise.all([context.waitForEvent('page'), input.press('Enter')])
        await expect(popup).toHaveURL(url)
        await popup.close()
        await input.click()
        await bar.getByRole('option', { name: /笔记文档/ }).click()
        await expect(page.getByRole('heading', { name: '无标题', exact: true })).toBeVisible()
    },
)

test(
    'home search uses the selected provider and keeps the preference after reload',
    { tag: ['@home', '@settings', '@home.composer', '@settings.search'] },
    async ({ page, context }) => {
        const destination = 'https://duckduckgo.com/?q=notes%20and%20tasks'
        await context.route('https://duckduckgo.com/**', (route) => route.fulfill({ body: 'Search result' }))
        await page.goto('/')
        const rail = page.getByRole('navigation', { name: '一级导航', exact: true })
        await rail.getByRole('button', { name: '设置', exact: true }).press('Enter')
        const provider = page.getByRole('region', { name: '搜索引擎' }).getByRole('radio', { name: 'DuckDuckGo' })
        await provider.check()
        await expect(provider).toBeChecked()
        await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')

        const search = home(page).getByRole('searchbox', { name: '搜索网页或输入网址' })
        await search.fill('notes and tasks')
        const [popup] = await Promise.all([context.waitForEvent('page'), search.press('Enter')])
        await expect(popup).toHaveURL(destination)
        await popup.close()

        await page.reload()
        await rail.getByRole('button', { name: '设置', exact: true }).press('Enter')
        await expect(provider).toBeChecked()
    },
)

test(
    'home and the agenda agree on today, with working capture and completion focus',
    { tag: ['@home', '@home-tasks', '@todo-agenda'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' })
        await page.clock.setFixedTime(new Date(2026, 11, 9, 12))
        await page.goto('/')
        const search = home(page).getByRole('searchbox')
        await search.press('Tab')
        await page.keyboard.press('Shift+Tab')
        await expect(search).toBeFocused()
        await expect(search.locator('..')).toHaveCSS('outline-style', 'solid')
        const tasks = home(page).getByRole('region', { name: '今天待办' })
        const headingTop = await tasks
            .getByRole('heading')
            .evaluate((heading) => heading.getBoundingClientRect().top + scrollY)
        expect(headingTop).toBeLessThan(600)
        const addTask = tasks.getByRole('button', { name: '新增待办', exact: true }).first()
        const viewAll = tasks.getByRole('button', { name: '查看全部' })
        await expect(tasks.getByText('今天暂无待办')).toBeVisible()
        await expect(addTask).toBeEnabled()
        await addTask.press('Tab')
        await expect(viewAll).toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await expect(addTask).toBeFocused()
        const before = await addTask.boundingBox()
        expect(before).not.toBeNull()
        await page.keyboard.press('Enter')
        const dialog = page.getByRole('dialog', { name: '新增待办' })
        const title = dialog.getByRole('textbox', { name: '任务标题' })
        await expect(title).toBeFocused()
        await expect(dialog.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-09')
        await title.fill('今天核对清单')
        await title.press('Control+Enter')
        await expect(dialog).toBeHidden()
        await expect(addTask).toBeFocused()
        await expect(home(page)).toBeVisible()
        await expect(home(page).getByRole('status').filter({ hasText: '已新增待办' })).toHaveCount(0)
        await expect(tasks.getByRole('checkbox', { name: '今天核对清单' })).toBeVisible()
        const after = await addTask.boundingBox()
        expect(after?.x).toBeCloseTo(before!.x, 1)
        expect(after?.y).toBeCloseTo(before!.y, 1)

        await addTask.press('Enter')
        await expect(title).toBeFocused()
        await expect(title).toBeEmpty()
        await title.fill('取消的任务')
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(addTask).toBeFocused()
        await expect(tasks.getByRole('checkbox')).toHaveCount(1)

        await viewAll.press('Enter')
        const agenda = page.getByRole('region', { name: '待办清单', exact: true })
        await expect(agenda).toBeVisible()
        await expect(agenda.getByRole('button', { name: '今天核对清单', exact: true })).toBeVisible()
        await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
        await expect(tasks.getByText('待办', { exact: true })).toBeVisible()
        await expect(tasks.locator('.task-item .checkbox-field')).toHaveCSS('font-size', '13px')
        const completedTask = tasks.getByRole('checkbox', { name: '今天核对清单' })
        await expect(completedTask).not.toHaveAttribute('aria-disabled', 'true')
        await completedTask.press('Space')
        await expect(completedTask).toBeChecked()
        await expect(completedTask).toBeFocused()
        await expect(completedTask).not.toHaveAttribute('aria-disabled', 'true')
        await completedTask.press('Space')
        await expect(completedTask).not.toBeChecked()
        await expect(completedTask).not.toHaveAttribute('aria-disabled', 'true')
        await completedTask.press('Space')
        await expect(completedTask).toBeChecked()
        await expect(completedTask).not.toHaveAttribute('aria-disabled', 'true')
        await page.reload()
        await expect(completedTask).toBeChecked()
        await page.clock.setFixedTime(new Date(2026, 11, 10, 12))
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(home(page).locator('.daily-line')).toContainText('12月10日')
        await expect(tasks.getByRole('checkbox')).toHaveCount(0)
        await viewAll.press('Enter')
        await expect(agenda.getByRole('region', { name: '已完成' })).toContainText('今天核对清单')
    },
)

test(
    'one or two tasks use regular rows and only share a row on wide home cards',
    { tag: ['@home', '@home-tasks'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1000 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const card = home(page).getByRole('region', { name: '今天待办' })
        const list = card.getByRole('list')
        const items = list.getByRole('listitem')
        for (const [index, text] of ['取快递', '整理资料'].entries()) {
            await card.getByRole('button', { name: '新增待办' }).first().press('Enter')
            const title = page.getByRole('textbox', { name: '任务标题' })
            await title.fill(text)
            await title.press('Control+Enter')
            await expect(items).toHaveCount(index + 1)
            for (const size of [{ width: 1920, height: 1000 }, minimumViewport]) {
                await page.setViewportSize(size)
                const box = (await list.boundingBox())!
                const gap = await list.evaluate((element) => parseFloat(getComputedStyle(element).columnGap))
                const row = (await items.nth(index).boundingBox())!
                const wide = size.width === 1920
                expect(wide ? row.width * 2 + gap : row.width).toBeCloseTo(box.width, 0)
                expect(row.x).toBeCloseTo(box.x + (wide ? index * (row.width + gap) : 0), 0)
                expect(row.y).toBeCloseTo(box.y + (wide ? 0 : index * row.height), 0)
                expect(row.height * 3).toBeCloseTo(box.height, 0)
            }
        }
    },
)

test(
    'home scrolls through all pending and completed tasks for today',
    { tag: ['@home', '@home-tasks'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 9, 12))
        const longTitle = '待处理任务说明很长，需要在首页卡片中控制为两行并通过滚动查看其余待办内容。'.repeat(3)
        const task = (title: string, fields: Partial<ProjectTask> = {}): ProjectTask => ({
            id: randomUUID(),
            title,
            description: '',
            dueDate: null,
            completed: false,
            ...fields,
        })
        const board: ProjectBoard = {
            revision: 1,
            projects: [
                {
                    id: randomUUID(),
                    title: '项目',
                    archived: false,
                    tasks: [
                        task('明天的待办', { dueDate: '2026-12-10' }),
                        task('今天完成且没有计划日', { completed: true, completedOn: '2026-12-09' }),
                        ...Array.from({ length: 7 }, (_, index) =>
                            task(index === 0 ? longTitle : `待处理 ${index + 1}`, { dueDate: '2026-12-09' }),
                        ),
                        task('今天完成且明天到期', {
                            completed: true,
                            completedOn: '2026-12-09',
                            dueDate: '2026-12-10',
                        }),
                        ...Array.from({ length: 14 }, (_, index) =>
                            task(`今天完成的任务 ${index + 1}`, { completed: true, completedOn: '2026-12-09' }),
                        ),
                        task('昨天完成但今天到期', {
                            completed: true,
                            completedOn: '2026-12-08',
                            dueDate: '2026-12-09',
                        }),
                        task('无完成日期', { completed: true, dueDate: '2026-12-09' }),
                    ],
                },
            ],
        }
        await page.goto('/')
        await page.evaluate(
            (snapshot) =>
                new Promise<void>((resolve, reject) => {
                    const open = indexedDB.open('aye.project-todos', 1)
                    open.onupgradeneeded = () => {
                        open.result.createObjectStore('boards')
                    }
                    open.onerror = () => reject(open.error)
                    open.onsuccess = () => {
                        const db = open.result
                        const transaction = db.transaction('boards', 'readwrite')
                        transaction.objectStore('boards').put(snapshot, 'local')
                        transaction.oncomplete = () => {
                            db.close()
                            resolve()
                        }
                        transaction.onabort = () => {
                            db.close()
                            reject(transaction.error)
                        }
                    }
                }),
            board,
        )
        await page.reload()

        const tasks = home(page).getByRole('region', { name: '今天待办' }).getByRole('checkbox')
        await expect(tasks).toHaveCount(23)
        await expect(tasks.nth(6)).toHaveAccessibleName('待处理 7')
        await expect(tasks.nth(7)).toHaveAccessibleName('今天完成且没有计划日')
        await expect(tasks.nth(7)).toBeChecked()
        await expect(tasks.nth(8)).toHaveAccessibleName('今天完成且明天到期')
        await expect(tasks.nth(8)).toBeChecked()
        const todoRegion = home(page).getByRole('region', { name: '今天待办' })
        await expect(todoRegion).toHaveClass(/todo-card/)
        const taskList = todoRegion.locator('.today-task-list')
        await expect(todoRegion).toHaveCSS('max-block-size', '352px')
        await expect.poll(() => taskList.evaluate((list) => list.scrollHeight > list.clientHeight)).toBe(true)
        const longLabel = taskList.locator('.checkbox-field > span:last-child').first()
        await expect(longLabel).toHaveCSS('-webkit-line-clamp', '2')
        await expect(longLabel).toHaveCSS('overflow', 'hidden')
        await checkHomeRows(page, taskList)
        await tasks.last().focus()
        await expect(tasks.last()).toBeFocused()
        const fifth = todoRegion.getByRole('checkbox', { name: '待处理 5' })
        const listTop = () => taskList.evaluate((list) => list.scrollTop)
        await fifth.focus()
        expect(await listTop()).toBeGreaterThan(0)
        for (const checked of [true, false]) {
            await page.keyboard.press('Space')
            await expect(fifth).toBeChecked({ checked })
            await expect(fifth).not.toHaveAttribute('aria-disabled', 'true')
            await expect(fifth).toBeFocused()
            await expect(fifth.locator('..')).toBeInViewport({ ratio: 0.99 })
            await expect(tasks.first()).not.toBeChecked()
        }
        const beforeClick = await listTop()
        await fifth.locator('..').click()
        await expect(fifth).toBeChecked()
        await expect(fifth).not.toHaveAttribute('aria-disabled', 'true')
        expect(await listTop()).toBe(beforeClick)
        await expect(fifth).toBeFocused()

        // 暂扣一次本机保存，检查预览后重复按键与手动滚动不会被回执覆盖。
        await page.evaluate(() => {
            const open = indexedDB.open.bind(indexedDB)
            indexedDB.open = (...args) => {
                const request = open(...args)
                if (args[0] !== 'aye.project-todos') return request
                indexedDB.open = open
                request.addEventListener(
                    'success',
                    (event) => {
                        event.stopImmediatePropagation()
                        Reflect.set(window, 'resumeTodos', () => request.dispatchEvent(new Event('success')))
                    },
                    { once: true },
                )
                return request
            }
        })
        await page.keyboard.press('Space')
        await expect(fifth).toHaveAttribute('aria-disabled', 'true')
        await expect(fifth).not.toBeChecked()
        await page.keyboard.press('Space')
        await expect(fifth).not.toBeChecked()
        await taskList.evaluate((list) => (list.scrollTop = 0))
        await expect.poll(() => page.evaluate(() => !!Reflect.get(window, 'resumeTodos'))).toBe(true)
        await page.evaluate(() => Reflect.get(window, 'resumeTodos')())
        await expect(fifth).not.toHaveAttribute('aria-disabled', 'true')
        expect(await listTop()).toBe(0)
        await expect(fifth).not.toBeChecked()
    },
)
