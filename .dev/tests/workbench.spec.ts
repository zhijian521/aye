import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import { galleryTrigger, openComponentGallery } from './fixtures/component-gallery'
import { rail, useDesktopShell } from './fixtures/workbench'

test(
    'settings pages center their content on wide screens and fill narrow screens',
    { tag: ['@settings', '@account', '@agent', '@fantasy', '@shell'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await useDesktopShell(page)
        await page.goto('/')

        const settingsNav = page.getByRole('navigation', { name: '设置二级导航' })
        const agentNav = page.getByRole('navigation', { name: 'Agent 二级导航' })
        const assistantNav = page.getByRole('navigation', { name: '梦幻助手二级导航' })
        const content = page.locator('.workspace-page-content')

        for (const { entry, submenu, name } of [
            { entry: '设置', submenu: settingsNav, name: '通用' },
            { entry: '设置', submenu: settingsNav, name: '账号' },
            { entry: 'Agent', submenu: agentNav, name: 'Agent 设置' },
            { entry: '梦幻助手', submenu: assistantNav, name: '助手设置' },
        ]) {
            await test.step(name, async () => {
                await page.setViewportSize({ width: 1920, height: 1000 })
                await rail(page).getByRole('button', { name: entry, exact: true }).click()
                await submenu.getByRole('button', { name, exact: true }).click()
                const layout = content.locator(':scope > div').filter({ has: page.getByRole('heading', { level: 1 }) })
                await expect(layout).toBeVisible()
                const bounds = () =>
                    layout.evaluate((element) => {
                        const panel = element.parentElement!
                        const panelBox = panel.getBoundingClientRect()
                        const box = element.getBoundingClientRect()
                        return { width: box.width, left: box.left - panelBox.left, right: panelBox.right - box.right }
                    })

                const wide = await bounds()
                expect(wide.width).toBeCloseTo(1088, 0)
                expect(wide.left).toBeGreaterThan(18)
                expect(wide.right).toBeCloseTo(wide.left, 0)

                await page.setViewportSize(minimumViewport)
                const narrow = await bounds()
                expect(narrow.left).toBeCloseTo(18, 0)
                expect(narrow.right).toBeCloseTo(18, 0)
            })
        }
    },
)

for (const { desktop, padding } of [
    { desktop: false, padding: 30 },
    { desktop: true, padding: 18 },
]) {
    test(
        `content keeps equal insets in the ${desktop ? 'desktop' : 'browser'} shell`,
        { tag: '@shell' },
        async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 900 })
            await page.emulateMedia({ reducedMotion: 'reduce' })
            if (desktop) await useDesktopShell(page)
            await page.goto('/')
            const content = page.locator('.workspace-page-content')
            const dashboard = content.locator('.workbench-dashboard')
            await expect(content.getByRole('heading', { name: 'Aye', exact: true })).toBeVisible()
            await expect(content).toHaveCSS('padding', `${padding}px`)

            await page.setViewportSize({ width: 1920, height: 1000 })
            await expect(dashboard).toHaveCSS('padding-block-end', '20px')

            for (const viewport of [
                { width: 1280, height: 900 },
                { width: 1500, height: 900 },
            ]) {
                await page.setViewportSize(viewport)
                await expect(dashboard).toHaveCSS('padding', '0px')
                const [contentBox, gridBox] = await Promise.all([
                    content.boundingBox(),
                    dashboard.locator('.dashboard-grid').boundingBox(),
                ])
                if (!contentBox || !gridBox) throw new Error('Expected the home content and card grid')
                expect(gridBox.x - contentBox.x).toBeCloseTo(padding, 1)
                expect(contentBox.x + contentBox.width - gridBox.x - gridBox.width).toBeCloseTo(padding, 1)
                expect(contentBox.y + contentBox.height - gridBox.y - gridBox.height).toBeCloseTo(padding, 1)
            }

            await page.setViewportSize(minimumViewport)
            await expect(dashboard).toHaveCSS('padding', '0px')
            if (desktop) {
                const scrollport = page.getByRole('region', { name: '首页', exact: true })
                await scrollport.evaluate((element) => {
                    element.scrollTop = element.scrollHeight
                })
                const [scrollportBox, gridBox] = await Promise.all([
                    scrollport.boundingBox(),
                    dashboard.locator('.dashboard-grid').boundingBox(),
                ])
                if (!scrollportBox || !gridBox) throw new Error('Expected the home scrollport and card grid')
                expect(
                    Math.abs(scrollportBox.y + scrollportBox.height - gridBox.y - gridBox.height - padding),
                ).toBeLessThan(1)
            }
            await openComponentGallery(page, 'Enter')
            await expect(content.getByRole('heading', { name: '布局导航', exact: true })).toBeVisible()
            await expect(content).toHaveCSS('padding', `${padding}px`)
            await expect(content.locator('.component-gallery')).toHaveCSS('padding', '0px')
        },
    )
}

for (const desktop of [false, true]) {
    test(
        `collapsed profile is vertically centered in the ${desktop ? 'desktop' : 'browser'} header`,
        { tag: '@shell' },
        async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            if (desktop) await useDesktopShell(page)
            await page.goto('/')
            await page.getByRole('button', { name: '收起侧栏' }).press('Enter')

            const header = page.locator('.shell-header')
            const profile = header.getByRole('button', { name: '账号登录' })
            await expect(profile).toBeVisible()
            await expect(page.getByRole('button', { name: '展开侧栏' })).toBeFocused()
            const [headerBox, profileBox, panelBox] = await Promise.all([
                header.boundingBox(),
                profile.boundingBox(),
                page.locator('.shell-main').boundingBox(),
            ])
            if (!headerBox || !profileBox || !panelBox)
                throw new Error('Expected the header, profile and content panel')
            const topGap = profileBox.y - headerBox.y
            const bottomGap = panelBox.y - profileBox.y - profileBox.height
            expect(topGap).toBeGreaterThan(4)
            expect(topGap).toBeCloseTo(bottomGap, 1)
        },
    )
}

test(
    'the hidden gallery opens on the fifth consecutive brand activation',
    { tag: ['@shell', '@components'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await useDesktopShell(page)
        await page.clock.install()
        await page.goto('/')
        await expect(rail(page).getByRole('button', { name: '组件库' })).toHaveCount(0)
        await page.keyboard.press('Control+2')
        await expect(page.getByRole('region', { name: '首页', exact: true })).toBeVisible()

        await page.getByRole('button', { name: '收起侧栏' }).press('Enter')
        const trigger = galleryTrigger(page)
        const gallery = page.getByRole('region', { name: '组件库', exact: true })
        for (let count = 0; count < 4; count++) await trigger.click()
        await expect(gallery).toHaveCount(0)
        await page.clock.fastForward(1600)
        for (let count = 0; count < 4; count++) await trigger.click()
        await expect(gallery).toHaveCount(0)
        await trigger.click()
        await expect(gallery).toBeFocused()
        await expect(gallery.getByRole('heading', { name: '布局导航', exact: true })).toBeVisible()
        await expect(page.getByRole('navigation', { name: '组件分类' })).toBeVisible()
    },
)

test(
    'each secondary navigation shares the guest profile above the menu and after the collapsed toggle',
    { tag: '@shell' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const sidebar = page.locator('.workspace > .shell-window > .shell-sidebar')
        const header = page.locator('.workspace > .shell-window > .shell-header')
        const sidebarProfile = sidebar.getByRole('button', { name: '账号登录', exact: true })
        const compactProfile = header.getByRole('button', { name: '账号登录', exact: true })
        const expand = header.getByRole('button', { name: '展开侧栏', exact: true })
        const collapse = header.getByRole('button', { name: '收起侧栏', exact: true })
        for (const [entry, label] of [
            ['工作台', '工作台二级导航'],
            ['组件库', '组件分类'],
            ['梦幻助手', '梦幻助手二级导航'],
            ['Agent', 'Agent 二级导航'],
            ['设置', '设置二级导航'],
        ]) {
            if (entry === '组件库') await openComponentGallery(page, 'Enter')
            else await rail(page).getByRole('button', { name: entry, exact: true }).press('Enter')
            const nav = sidebar.getByRole('navigation', { name: label, exact: true })
            await expect(nav).toBeVisible()
            await expect(sidebarProfile).toHaveText('本地工作台未登录 · 点击登录')
            await expect(sidebarProfile.locator('img')).toBeVisible()
            expect((await sidebarProfile.boundingBox())!.y).toBeLessThan((await nav.boundingBox())!.y)
            await expect(compactProfile).toHaveCount(0)

            await collapse.press('Enter')
            await expect(expand).toBeFocused()
            await page.keyboard.press('Tab')
            await expect(compactProfile).toBeFocused()
            await expect(compactProfile).toHaveText('本地工作台')
            await expect(sidebarProfile).toHaveCount(0)
            await expand.press('Enter')
            await expect(sidebarProfile).toBeVisible()
        }
    },
)

test(
    'the shared profile opens login from a collapsed page and exposes the signed-in account everywhere',
    { tag: ['@shell', '@account', '@admin'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const avatar =
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM401EOAAPvAcwYNtoKAAAAAElFTkSuQmCC'
        const user = { id: 'admin', username: 'workbench_owner_2026', nickname: '工作台管理员', role: 'admin', avatar }
        await page.route('**/api/v1/login', (route) => route.fulfill({ json: { token: 'a'.repeat(43), user } }))
        await page.route('**/api/v1/admin/users?**', (route) => route.fulfill({ json: { items: [], more: false } }))
        await page.goto('/')

        await openComponentGallery(page, 'Enter')
        const header = page.locator('.workspace > .shell-window > .shell-header')
        const collapse = header.getByRole('button', { name: '收起侧栏', exact: true })
        const guest = header.getByRole('button', { name: '账号登录', exact: true })
        await collapse.press('Enter')
        await guest.press('Enter')
        const dialog = page.getByRole('dialog', { name: 'Aye App', exact: true })
        await expect(dialog).toBeVisible()
        await dialog.press('Escape')
        await expect(guest).toBeFocused()
        await guest.press('Enter')
        await dialog.getByLabel('用户名', { exact: true }).fill(user.username)
        await dialog.getByLabel('密码', { exact: true }).fill('fixture-password')
        await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')

        const label = { name: `我的账号：${user.nickname}`, exact: true }
        const compactProfile = header.getByRole('button', label)
        await expect(compactProfile).toHaveText(user.nickname)
        await expect(compactProfile.locator('img')).toHaveAttribute('src', avatar)
        await header.getByRole('button', { name: '展开侧栏', exact: true }).press('Enter')
        await expect(collapse).toBeVisible()
        await rail(page).getByRole('button', { name: '管理中心', exact: true }).press('Enter')
        const sidebar = page.locator('.workspace > .shell-window > .shell-sidebar')
        await expect(sidebar.getByRole('navigation', { name: '管理中心二级导航', exact: true })).toBeVisible()
        await expect(sidebar.getByRole('button', label)).toHaveText(`${user.nickname}@${user.username}`)
        await expect(sidebar.getByRole('button', label)).toHaveAttribute('title', `@${user.username}`)
        await expect(sidebar.getByRole('button', label).locator('img')).toHaveAttribute('src', avatar)

        await collapse.press('Enter')
        await compactProfile.press('Enter')
        const account = page.getByRole('region', { name: '账号', exact: true })
        await expect(account).toBeFocused()
        await expect(sidebar.getByRole('navigation', { name: '设置二级导航', exact: true })).toBeVisible()
        await expect(sidebar.getByRole('button', label)).toBeVisible()
        await expect(compactProfile).toHaveCount(0)
    },
)

test(
    'desktop sidebar animates toggling, but settles immediately when the window width returns',
    { tag: '@shell' },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.goto('/')
        const shell = page.locator('.workspace > .shell-window')
        await expect(shell).toHaveCSS('grid-template-columns', /^224px /)

        const resizeTracks = await shell.evaluateHandle((element) => {
            const tracks: string[] = []
            window.addEventListener('resize', () => {
                tracks.push(getComputedStyle(element).gridTemplateColumns.split(' ')[0])
            })
            return tracks
        })
        await page.setViewportSize(minimumViewport)
        await expect.poll(() => resizeTracks.jsonValue()).toEqual(['0px'])
        await page.setViewportSize({ width: 1440, height: 900 })
        await expect.poll(() => resizeTracks.jsonValue()).toEqual(['0px', '224px'])

        const transitions = await shell.evaluateHandle((element) => {
            const widths: string[] = []
            element.addEventListener('transitionend', (event) => {
                if (event.target === element) widths.push(getComputedStyle(element).gridTemplateColumns.split(' ')[0])
            })
            return widths
        })
        const collapse = page.getByRole('button', { name: '收起侧栏' })
        const expand = page.getByRole('button', { name: '展开侧栏' })
        await collapse.press('Enter')
        await expect(expand).toBeFocused()
        await expect.poll(() => transitions.jsonValue()).toEqual(['0px'])
        await expand.press('Enter')
        await expect(collapse).toBeFocused()
        await expect.poll(() => transitions.jsonValue()).toEqual(['0px', '224px'])
    },
)

test(
    'desktop sidebar follows both width boundaries and preserves manual choices and keyboard focus',
    { tag: '@shell' },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const primary = rail(page).getByRole('button', { name: '工作台', exact: true })
        const toggle = page.locator('.workspace-toolbar .sidebar-toggle')
        const layout = page.locator('.workspace > .shell-window')
        for (const [width, track] of [
            [1920, 224],
            [1280, 224],
            [1279, 188],
            [1200, 188],
            [1180, 188],
            [1179, 0],
            [1000, 0],
        ]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await expect(layout).toHaveCSS('grid-template-columns', new RegExp('^' + track + 'px '))
            await expect(toggle).toHaveCount(track ? 1 : 0)
            if (width === 1180) await page.locator('.shell-sidebar .nav-item').first().focus()
            if (!track) await expect(primary).toBeFocused()
        }
        await primary.press('ArrowRight')
        await expect(rail(page).locator('.nav-item[aria-current]')).toBeFocused()
        await page.setViewportSize({ width: 1180, height: 700 })
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await expect(primary).toBeFocused()
        await toggle.press('Enter')
        await page.setViewportSize(minimumViewport)
        await expect(toggle).toHaveCount(0)
        await page.setViewportSize({ width: 1280, height: 760 })
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await expect(layout).toHaveCSS('grid-template-columns', /^0px /)
        await page.reload()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.press('Enter')
        await expect(layout).toHaveCSS('grid-template-columns', /^224px /)
    },
)

test(
    'desktop flyouts preview, pin and dismiss without navigating until a selection',
    { tag: '@shell' },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.setViewportSize(minimumViewport)
        await page.goto('/')
        const entry = rail(page).getByRole('button', { name: '梦幻助手', exact: true })
        const menu = rail(page).locator('.rail-flyout:popover-open')
        await entry.hover()
        await expect(menu).toHaveCSS('width', '252px')
        await expect(menu.getByRole('heading')).toHaveText('梦幻助手')
        await expect(entry).not.toHaveAttribute('aria-current')
        await page.mouse.move(700, 400)
        await expect(menu).toHaveCount(0)
        await entry.hover()
        await expect(menu).toBeVisible()
        await entry.click()
        await expect(menu).toHaveAttribute('data-pinned', 'true')
        await rail(page).getByRole('button', { name: '工作台', exact: true }).hover()
        await expect(menu.getByRole('heading')).toHaveText('梦幻助手')
        await entry.click()
        await expect(menu).toHaveCount(0)
        await entry.press('ArrowDown')
        await expect(menu.locator('.nav-item').first()).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(menu.locator('.nav-item').nth(1)).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(entry).toBeFocused()
        await entry.press('Enter')
        await menu.getByRole('button', { name: '养成目标' }).press('Enter')
        await expect(menu).toHaveCount(0)
        await expect(page.getByRole('region', { name: '养成目标' })).toBeFocused()
        await entry.press('ArrowRight')
        await expect(menu.getByRole('button', { name: '养成目标' })).toBeFocused()
        await menu.locator('.flyout-dismiss').click()
        await expect(entry).toBeFocused()
        await rail(page).getByRole('button', { name: '设置', exact: true }).click()
        await expect(menu).toBeInViewport({ ratio: 1 })
        await page.mouse.click(900, 10)
        await expect(menu).toHaveCount(0)
    },
)

test(
    'desktop dialogs dim just the rounded surfaces and leave the outer frame and rail gaps clear',
    { tag: '@shell' },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const add = page.getByRole('button', { name: '新增书签' })
        const dialog = page.getByRole('dialog', { name: '新增书签' })
        await expect(add).toBeVisible()

        // Sample the composited pixels: computed backgrounds miss shadows and the native dialog backdrop.
        async function pixels() {
            const png = await page.screenshot({ omitBackground: true, scale: 'css' })
            return page.evaluate(async (data) => {
                const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]))
                const canvas = new OffscreenCanvas(image.width, image.height)
                const ctx = canvas.getContext('2d')!
                ctx.drawImage(image, 0, 0)
                image.close()
                const pixel = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data]
                const [upper, lower, main] = ['.rail-upper', '.rail-lower', '.shell-window'].map((selector) =>
                    document.querySelector(selector)!.getBoundingClientRect(),
                )
                const gaps = [
                    pixel(5, 5),
                    pixel(36, 5),
                    pixel(5, 80),
                    pixel(innerWidth - 5, 80),
                    pixel(100, innerHeight - 5),
                    pixel(upper.x, upper.y),
                    pixel(main.x, main.y),
                    pixel((upper.right + main.left) / 2, 80),
                    pixel(upper.x + 22, (upper.bottom + lower.top) / 2),
                ]
                return {
                    alpha: gaps.map((p) => p[3]),
                    faces: [upper, lower, main].map((box) => pixel(box.x + 4, box.y + 25)),
                }
            }, png.toString('base64'))
        }

        for (const size of [page.viewportSize()!, minimumViewport]) {
            await page.setViewportSize(size)
            const before = await pixels()
            expect(before.alpha).toEqual(before.alpha.map(() => 0))
            await add.press('Enter')
            await expect(dialog).toBeVisible()
            const during = await pixels()
            expect(during.alpha).toEqual(before.alpha)
            for (const [index, color] of during.faces.entries()) expect(color).not.toEqual(before.faces[index])
            await page.keyboard.press('Escape')
            await expect(add).toBeFocused()
            expect(await pixels()).toEqual(before)
        }
    },
)

test(
    'desktop resize handles pass all eight directions and stay out of the maximized window',
    { tag: '@shell' },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.setViewportSize(minimumViewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const { width, height } = minimumViewport
        // Resize must also work over painted pixels if Windows passes fully transparent pixels through.
        const points = {
            North: [width / 2, 12],
            East: [width - 12, height / 2],
            South: [width / 2, height - 12],
            West: [12, height / 2],
            NorthWest: [19, 19],
            NorthEast: [width - 19, 19],
            SouthWest: [19, height - 19],
            SouthEast: [width - 19, height - 19],
        }
        const calls = await page.evaluateHandle(() => {
            const tauri = Reflect.get(window, '__TAURI_INTERNALS__')
            const invoke = tauri.invoke
            const resizeCalls: { label: string; value: string }[] = []
            let maximized = false
            tauri.invoke = async (command: string, args?: { label: string; value: string }) => {
                if (command === 'plugin:window|is_maximized') return maximized
                if (command === 'plugin:window|toggle_maximize') maximized = !maximized
                if (command === 'plugin:window|start_resize_dragging' && args) resizeCalls.push(args)
                return invoke(command, args)
            }
            return resizeCalls
        })
        const handles = page.locator('.window-resize-edge')
        await expect(handles).toHaveCount(8)
        await expect(handles.first()).toHaveCSS('cursor', 'ns-resize')
        for (const [x, y] of Object.values(points)) await page.mouse.click(x, y)
        expect(await calls.jsonValue()).toEqual(Object.keys(points).map((value) => ({ label: 'main', value })))

        const maximize = page.getByRole('button', { name: '最大化' })
        await maximize.press('Enter')
        await expect(handles).toHaveCount(0)
        const restore = page.getByRole('button', { name: '还原' })
        await expect(restore).toBeFocused()
        await restore.press('Enter')
        await expect(handles).toHaveCount(8)
    },
)

test(
    'page headings are slightly larger than sidebar titles and carry no description',
    { tag: ['@settings', '@shell'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await rail(page).getByRole('button', { name: '设置', exact: true }).click()
        const sidebarTitle = page.locator('.workspace-sidebar-title')
        const settings = page.getByRole('region', { name: '通用', exact: true })
        const heading = settings.getByRole('heading', { name: '通用设置', level: 1 })
        await expect(sidebarTitle).toHaveCSS('font-size', '16px')
        await expect(heading).toHaveCSS('font-size', '18px')
        // 标题行不放说明文字，把宽度留给右侧的操作按钮。
        await expect(settings.locator('.page-heading .heading-description')).toHaveCount(0)
    },
)

test(
    'public entries keep rail, sidebar and home shortcuts in sync',
    { tag: ['@shell', '@home.shortcuts'] },
    async ({ page }) => {
        const primary = rail(page)
        await page.goto('/')
        const home = page.getByRole('region', { name: '首页', exact: true })
        const sidebar = page.locator('.workspace > .shell-window > .shell-sidebar')
        await expect(sidebar.getByRole('heading')).toHaveCount(0)
        const shortcuts = home.getByRole('region', { name: '快捷入口' })
        await expect(home.getByRole('heading', { name: 'Aye' })).toBeVisible()
        const buttons = primary.getByRole('button')
        const labels = ['Aye', '工作台', '梦幻助手', 'Agent', '设置']
        await expect(buttons).toHaveCount(labels.length)
        for (const [index, label] of labels.entries()) {
            await expect(buttons.nth(index)).toHaveAccessibleName(label)
        }
        const icons = primary.locator('button > svg.zj-icon[aria-hidden="true"]')
        await expect(icons).toHaveCount(labels.length - 1)
        for (const icon of await icons.all()) {
            await expect(icon).toHaveCSS('width', '18px')
        }
        const assistant = primary.getByRole('button', { name: '梦幻助手' })
        const fantasyIcon = assistant.locator('svg')
        const agentIcon = primary.getByRole('button', { name: 'Agent', exact: true }).locator('svg')
        const homeIcon = primary.getByRole('button', { name: '工作台' }).locator('svg')
        const idleInk = await agentIcon.evaluate((icon) => getComputedStyle(icon).color)
        const activeInk = await homeIcon.evaluate((icon) => getComputedStyle(icon).color)
        for (const icon of await icons.filter({ has: page.locator('path[stroke]') }).all()) {
            const ink = await icon.evaluate((svg) => getComputedStyle(svg).color)
            await expect(icon.locator('path[stroke]').last()).toHaveCSS('stroke', ink)
            await expect(icon.locator('path[fill-opacity]')).not.toHaveCSS('fill', ink)
        }
        const fantasyDetail = fantasyIcon.locator('stop').last()
        await expect(fantasyIcon).toHaveAttribute('viewBox', '0 0 1024 1024')
        await expect(fantasyDetail).toHaveCSS('stop-color', idleInk)
        await expect(primary.getByRole('button', { name: '工作台' })).toHaveAttribute('aria-current', 'location')
        await expect(
            page.getByRole('navigation', { name: '工作台二级导航' }).getByRole('button', { name: '首页' }),
        ).toHaveAttribute('aria-current', 'page')
        // 首页快捷入口默认是三个操作，不重复侧栏的页面入口。
        await expect(shortcuts.getByRole('list').getByRole('button')).toHaveText(['新增待办', '新增文档', '新增闹钟'])
        await assistant.hover()
        await expect(fantasyDetail).toHaveCSS('stop-color', activeInk)

        await primary.getByRole('button', { name: 'Agent', exact: true }).click()
        const agent = page.getByRole('region', { name: 'Agent 设置', exact: true })
        await expect(primary.getByRole('button', { name: 'Agent', exact: true })).toHaveAttribute(
            'aria-current',
            'location',
        )
        await expect(sidebar.getByRole('heading', { name: 'Aye Agent', exact: true })).toBeVisible()
        await expect(agent.getByRole('heading', { name: 'Agent 设置', exact: true })).toBeVisible()
        await expect(agent.getByText('需要桌面版', { exact: true })).toBeVisible()
        await expect(agent.getByRole('status')).toContainText('Windows 桌面版')
        await expect(agent).toBeFocused()
        await expect(
            page.getByRole('navigation', { name: 'Agent 二级导航' }).getByRole('button', { name: 'Agent 设置' }),
        ).toHaveAttribute('aria-current', 'page')
        await page
            .getByRole('navigation', { name: 'Agent 二级导航' })
            .getByRole('button', { name: '对话', exact: true })
            .click()
        await expect(page.getByRole('region', { name: '对话', exact: true })).toContainText('请打开 Windows 桌面版 Aye')
        await primary.getByRole('button', { name: '工作台' }).click()

        await assistant.click()
        await expect(assistant).toHaveAttribute('aria-current', 'location')
        await expect(fantasyDetail).toHaveCSS('stop-color', activeInk)
        await expect(sidebar.getByRole('heading', { name: '梦幻助手', exact: true })).toBeVisible()
        const assistantNav = page.getByRole('navigation', { name: '梦幻助手二级导航' })
        const toggleIcon = page.getByRole('button', { name: '收起侧栏' }).locator('svg')
        const frameInk = await toggleIcon.locator('path[stroke]').evaluate((frame) => getComputedStyle(frame).stroke)
        const detailInk = await toggleIcon
            .locator('path[fill]')
            .last()
            .evaluate((detail) => getComputedStyle(detail).fill)
        expect(frameInk).toBe('rgb(86, 86, 86)')
        expect(detailInk).toBe('rgb(23, 23, 23)')
        for (const item of await assistantNav.getByRole('button').all()) {
            const shapes = item.locator('svg > path')
            const paints = await shapes.evaluateAll((paths) =>
                paths.flatMap((path) => {
                    const { stroke, fill } = getComputedStyle(path)
                    return [stroke, fill]
                }),
            )
            expect(paints).toEqual(expect.arrayContaining([frameInk, detailInk]))
        }
        await expect(page.getByRole('heading', { name: '日常收益' })).toBeVisible()
        await expect(
            page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '日常收益' }),
        ).toHaveAttribute('aria-current', 'page')
        await primary.getByRole('button', { name: '工作台' }).click()

        await openComponentGallery(page)
        await expect(sidebar.getByRole('heading', { name: '组件库', exact: true })).toBeVisible()
        const gallery = page.getByRole('region', { name: '组件库', exact: true })
        await expect(gallery.getByRole('heading', { name: '布局导航' })).toBeVisible()
        const search = page.getByRole('searchbox', { name: '搜索组件' })
        await search.fill('no component matches this')
        await expect(page.getByRole('status').filter({ hasText: '没有匹配的组件' })).toBeVisible()
        await search.fill('Button')
        await page
            .getByRole('navigation', { name: '组件分类' })
            .getByRole('button', { name: 'Button', exact: true })
            .click()
        await expect(gallery.getByRole('heading', { name: '按钮 · Button', exact: true })).toBeVisible()

        await primary.getByRole('button', { name: '设置' }).click()
        const settings = page.getByRole('region', { name: '通用', exact: true })
        const sidebarTitle = sidebar.getByRole('heading', { name: '设置', exact: true })
        await expect(sidebarTitle).toBeVisible()
        await expect(settings.getByRole('heading', { name: '通用设置' })).toBeVisible()
        await expect(settings.getByRole('heading', { name: '服务连接' })).toBeVisible()
        await expect(settings.getByRole('heading', { name: '外观', exact: true })).toHaveCount(0)
        await page.getByRole('button', { name: '收起侧栏' }).click()
        await expect(sidebarTitle).toBeHidden()
        await expect(page.getByRole('navigation', { name: '设置二级导航' })).toHaveCount(0)
        await expect(page.getByRole('button', { name: '展开侧栏' })).toHaveAttribute('aria-expanded', 'false')
        await primary.getByRole('button', { name: '设置' }).click()
        await page.getByRole('button', { name: '展开侧栏' }).click()
        await expect(
            page.getByRole('navigation', { name: '设置二级导航' }).getByRole('button', { name: '通用' }),
        ).toHaveAttribute('aria-current', 'page')

        await openComponentGallery(page)
        await expect(gallery.getByRole('heading', { name: '按钮 · Button', exact: true })).toBeVisible()
        await primary.getByRole('button', { name: '工作台' }).click()
        await expect(home).toBeFocused()
        await expect(sidebar.getByRole('heading')).toHaveCount(0)
        await expect(home.getByRole('heading', { name: 'Aye' })).toBeVisible()
    },
)

test(
    'fantasy assistant lists each page once and keeps its ledger default',
    { tag: ['@fantasy', '@fantasy.navigation', '@shell'] },
    async ({ page }) => {
        await page.goto('/')
        const assistant = rail(page).getByRole('button', { name: '梦幻助手' })
        await assistant.click()
        const menu = page.getByRole('navigation', { name: '梦幻助手二级导航' })
        const ledger = page.getByRole('region', { name: '日常收益', exact: true })
        const groups = {
            收益管理: ['日常收益', '综合收支', '物价行情', '仓库'],
            角色养成: ['角色档案', '养成目标'],
            游戏日常: ['捉鬼助手', '游戏提醒'],
            资料工具: ['游戏图鉴', '工具箱'],
        }
        await expect(menu.getByRole('list')).toHaveCount(Object.keys(groups).length + 2)
        await expect(menu.getByRole('list').first()).not.toHaveAttribute('aria-label')
        await expect(menu.getByRole('list').last()).not.toHaveAttribute('aria-label')
        for (const [group, items] of Object.entries(groups)) {
            await expect(menu.getByRole('list', { name: group, exact: true }).getByRole('button')).toHaveText(items)
        }
        const entries = ['总览', ...Object.values(groups).flat(), '助手设置']
        await expect(menu.getByRole('button')).toHaveText(entries)
        for (const name of entries.filter((label) => label !== '日常收益')) {
            const entry = menu.getByRole('button', { name, exact: true })
            await entry.press('Enter')
            await expect(entry).toHaveAttribute('aria-current', 'page')
            const panel = page.getByRole('region', { name, exact: true })
            await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible()
            if (name === '游戏提醒' || name === '捉鬼助手') {
                await expect(
                    panel.getByRole('region', { name: name === '游戏提醒' ? '最近提醒' : '任务地图' }),
                ).toBeVisible()
                await expect(panel.getByRole('button', { name: '手动匹配与原文' })).toHaveCount(0)
                await expect(panel.getByRole('region', { name: '文字匹配' })).toBeHidden()
            } else if (['综合收支', '物价行情', '仓库'].includes(name)) {
                await expect(panel.getByText(`请在 Aye 桌面应用中管理${name}。`)).toBeVisible()
            } else if (name === '总览') {
                await expect(panel.getByText('请在 Aye 桌面应用中查看已保存的日常收益与点卡数据。')).toBeVisible()
            } else if (name === '角色档案') {
                await expect(panel.getByText('请在 Aye 桌面应用中管理角色档案。')).toBeVisible()
            } else if (name === '养成目标') {
                await expect(panel.getByText('请在 Aye 桌面应用中管理养成目标。')).toBeVisible()
            }
            await expect(assistant).toHaveAttribute('aria-current', 'location')
        }
        const settings = page.getByRole('region', { name: '助手设置', exact: true })
        await expect(settings.getByLabel('默认首页').locator('option[value="earnings"]')).toHaveText('日常收益')
        await expect(settings.getByLabel('默认首页').locator('option[value="accounts"]')).toHaveText('综合收支')
        await expect(settings.getByRole('button', { name: /OCR/ })).toHaveCount(0)
        const toolboxEntry = menu.getByRole('button', { name: '工具箱', exact: true })
        await toolboxEntry.press('Enter')
        const toolbox = page.getByRole('region', { name: '工具箱', exact: true })
        const tools = ['维护公告', '活动日历', '养成计算器']
        await expect(toolbox.getByRole('button')).toHaveText(tools)
        const notice = toolbox.getByRole('button', { name: '维护公告', exact: true })
        const noticeUrl = 'https://xyq.163.com/news/update/'
        await page.context().route(noticeUrl, (route) => route.fulfill({ body: 'Official notices' }))
        const popup = page.context().waitForEvent('page')
        await notice.press('Enter')
        const notices = await popup
        await expect(notices).toHaveURL(noticeUrl)
        expect(await notices.evaluate(() => window.opener)).toBeNull()
        await notices.close()
        await expect(toolbox).toBeVisible()
        await expect(notice).toBeFocused()
        for (const name of tools.slice(1)) {
            await toolbox.getByRole('button', { name, exact: true }).press('Enter')
            const tool = page.getByRole('region', { name, exact: true })
            await expect(tool.getByRole('heading', { name, exact: true })).toBeVisible()
            await expect(toolboxEntry).toHaveAttribute('aria-current', 'page')
            await expect(tool).toBeFocused()
            await tool.getByRole('button', { name: '返回工具箱' }).press('Enter')
            await expect(toolbox).toBeFocused()
        }
        await menu.getByRole('button', { name: '日常收益' }).press('Enter')
        await expect(ledger.getByRole('heading', { name: '日常收益' })).toBeVisible()
        await menu.getByRole('button', { name: '总览' }).click()
        await assistant.click()
        await expect(ledger).toBeVisible()
        await expect(menu.getByRole('button', { name: '日常收益' })).toHaveAttribute('aria-current', 'page')
    },
)

test(
    'the Agent engine panel opens by keyboard and keeps the sidebar collapsed',
    { tag: ['@agent', '@shell', '@agent.sidebar'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        await page.getByRole('button', { name: '收起侧栏' }).click()
        const primary = rail(page)
        await primary.getByRole('button', { name: '梦幻助手' }).focus()
        await page.keyboard.press('Tab')
        const entry = primary.getByRole('button', { name: 'Agent', exact: true })
        await expect(entry).toBeFocused()
        await page.keyboard.press('Enter')
        const agent = page.getByRole('region', { name: 'Agent 设置', exact: true })
        await expect(agent.getByRole('heading', { name: 'Agent 设置', exact: true })).toBeInViewport()
        await expect(agent.getByRole('heading', { name: '运行环境', exact: true })).toBeVisible()
        await expect(agent.getByText('需要桌面版', { exact: true })).toBeVisible()
        await expect(agent.getByRole('button')).toHaveCount(0)
        await expect(agent).toBeFocused()
        await expect(entry).toHaveAttribute('aria-current', 'location')
        await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
        await entry.hover()
        await expect(primary.getByRole('heading', { name: 'Aye Agent', exact: true })).toBeVisible()
        await expect(
            primary.getByRole('navigation', { name: 'Aye Agent' }).getByRole('button', { name: 'Agent 设置' }),
        ).toHaveAttribute('aria-current', 'page')
    },
)

test(
    'ordinary tooltips stay readable on hover or keyboard focus without replacing navigation',
    { tag: '@shell' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const assistant = rail(page).getByRole('button', { name: '梦幻助手' })
        const tooltip = page.getByRole('tooltip')

        await assistant.hover()
        await expect(tooltip).toHaveText('梦幻助手')
        await expect(tooltip).toHaveCSS('align-items', 'center')
        await expect(tooltip.locator('span')).toHaveCSS('text-align', 'center')
        await expect(tooltip).toHaveCSS('transition-duration', '0s')
        expect((await tooltip.boundingBox())!.x).toBeGreaterThan((await assistant.boundingBox())!.x)
        await tooltip.hover()
        // 指针停在提示上时提示应保持，需要真实停留一段时间才能确认不会收起。
        await page.waitForTimeout(200)
        await expect(tooltip).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(tooltip).toHaveCount(0)
        await expect(assistant).not.toHaveAttribute('title')

        const toggle = page.getByRole('button', { name: '收起侧栏' })
        await rail(page).getByRole('button', { name: '设置' }).focus()
        await page.keyboard.press('Tab')
        await expect(toggle).toBeFocused()
        await expect(tooltip).toHaveText('收起侧栏')
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        const sidebarMark = page.locator('.workspace-toolbar .sidebar-toggle svg')
        await expect(sidebarMark).toHaveCSS('scale', 'none')
        await page.keyboard.press('Enter')
        const expandToggle = page.getByRole('button', { name: '展开侧栏' })
        await expect(expandToggle).toHaveAttribute('aria-expanded', 'false')
        await expect(expandToggle).toBeFocused()
        await expect(sidebarMark).toHaveCSS('scale', '-1 1')
        await expect(tooltip).toHaveCount(0)
        await assistant.hover()
        await expect(assistant).toHaveAttribute('aria-expanded', 'true')
        await expect(tooltip).toHaveCount(0)

        await expandToggle.press('Space')
        await expect(toggle).toBeFocused()
        await expect(sidebarMark).toHaveCSS('scale', 'none')
    },
)

test(
    'collapsed rail shows grouped flyouts, navigates directly and remains collapsed',
    { tag: '@shell' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.goto('/')
        const primary = rail(page)
        const assistant = primary.getByRole('button', { name: '梦幻助手', exact: true })
        const collapsed = page.getByRole('button', { name: '展开侧栏' })
        const popup = primary.getByRole('navigation', { name: '梦幻助手', exact: true })
        await expect(assistant).not.toHaveAttribute('aria-expanded')
        await page.getByRole('button', { name: '收起侧栏' }).click()
        await expect(collapsed).toHaveAttribute('aria-expanded', 'false')
        await expect(assistant).toHaveAttribute('aria-expanded', 'false')

        await assistant.hover()
        await expect(assistant).toHaveAttribute('aria-expanded', 'true')
        await expect(popup.getByRole('list')).toHaveCount(6)
        const popupIcon = popup.getByRole('button', { name: '日常收益', exact: true }).locator('svg')
        await expect(popupIcon.locator('path[fill-opacity]')).toHaveCSS('fill', 'rgb(86, 86, 86)')
        await expect(popupIcon.locator('path[stroke]').last()).toHaveCSS('stroke', 'rgb(23, 23, 23)')
        await expect(popup.getByRole('list', { name: '收益管理' }).getByRole('button')).toHaveText([
            '日常收益',
            '综合收支',
            '物价行情',
            '仓库',
        ])
        await expect(popup.getByRole('list', { name: '资料工具' }).getByRole('button')).toHaveText([
            '游戏图鉴',
            '工具箱',
        ])
        const surface = primary.locator('.rail-flyout:popover-open')
        await expect(surface).toHaveCSS('background-color', 'rgb(183, 185, 184)')
        await expect(surface).toHaveCSS('background-image', 'none')
        const title = surface.getByRole('heading', { name: '梦幻助手', exact: true })
        const scroller = surface.locator('.rail-flyout-scroll')
        const contrast = await surface
            .locator('.group-label')
            .first()
            .evaluate((label) => {
                function luminance(color: string) {
                    return (color.match(/\d+/g) ?? [])
                        .slice(0, 3)
                        .map((channel) => {
                            const value = Number(channel) / 255
                            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
                        })
                        .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
                }
                const levels = [
                    getComputedStyle(label).color,
                    getComputedStyle(label.closest('[popover]')!).backgroundColor,
                ].map(luminance)
                return (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05)
            })
        expect(contrast).toBeGreaterThanOrEqual(4.5)
        expect((await surface.boundingBox())?.height).toBeLessThanOrEqual(page.viewportSize()!.height / 2)
        await scroller.evaluate((element) => {
            element.style.maxBlockSize = '210px'
        })
        await expect(surface).toHaveCSS('transition-duration', '0s')
        await expect(scroller).toHaveCSS('scrollbar-width', 'none')
        const titleBeforeScroll = await title.boundingBox()
        await scroller.hover()
        await page.mouse.wheel(0, 400)
        await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
        expect(await title.boundingBox()).toEqual(titleBeforeScroll)
        const first = popup.getByRole('button', { name: '总览', exact: true })
        await expect(first).not.toBeInViewport()
        await assistant.press('ArrowDown')
        await expect(first).toBeFocused()
        await expect(first).toBeInViewport()
        const tool = popup.getByRole('list', { name: '游戏日常' }).getByRole('button', { name: '捉鬼助手' })
        await tool.hover()
        await expect(tool).toBeVisible()
        await tool.click()
        const toolPanel = page.getByRole('region', { name: '捉鬼助手', exact: true })
        await expect(toolPanel.getByRole('heading', { level: 1 })).toHaveText('捉鬼助手')
        await expect(toolPanel).toBeFocused()
        await expect(popup).toHaveCount(0)
        await expect(collapsed).toBeVisible()

        await assistant.hover()
        await expect(tool).toHaveAttribute('aria-current', 'page')
        await assistant.click()
        await expect(page.getByRole('region', { name: '日常收益', exact: true })).toBeFocused()
        await expect(popup).toHaveCount(0)
        await expect(collapsed).toBeVisible()

        await assistant.press('ArrowRight')
        const toolboxEntry = popup.getByRole('list', { name: '资料工具' }).getByRole('button', { name: '工具箱' })
        await toolboxEntry.press('Enter')
        const toolbox = page.getByRole('region', { name: '工具箱', exact: true })
        await expect(toolbox).toBeFocused()
        await toolbox.getByRole('button', { name: '活动日历', exact: true }).press('Enter')
        const calendar = page.getByRole('region', { name: '活动日历', exact: true })
        await expect(calendar.getByRole('heading', { name: '活动日历' })).toBeVisible()
        await expect(calendar).toBeFocused()
        await assistant.press('ArrowRight')
        await expect(toolboxEntry).toHaveAttribute('aria-current', 'page')
        await page.keyboard.press('Escape')
        await calendar.getByRole('button', { name: '返回工具箱' }).press('Enter')
        await expect(toolbox).toBeFocused()
        await expect(collapsed).toBeVisible()

        await page.mouse.move(650, 530)
        await assistant.hover()
        await expect(popup).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(popup).toHaveCount(0)
        await page.mouse.move(650, 530)
        await assistant.hover()
        await expect(popup).toBeVisible()
        await page.mouse.move(650, 530)
        await expect(popup).toHaveCount(0)
        await collapsed.click()
        await expect(assistant).not.toHaveAttribute('aria-expanded')
        await assistant.click()
        await expect(page.getByRole('heading', { name: '日常收益', exact: true })).toBeVisible()
    },
)

test(
    'collapsed rail skips brief pointer passes and fades a short flyout without blocking focus',
    { tag: '@shell' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.goto('/')
        const primary = rail(page)
        const assistant = primary.getByRole('button', { name: '梦幻助手', exact: true })
        const settings = primary.getByRole('button', { name: '设置', exact: true })
        await page.getByRole('button', { name: '收起侧栏' }).click()
        const panelFor = async (button: typeof settings) => {
            await expect(button).toHaveAttribute('aria-controls', /.+/)
            return primary.locator(`[id="${await button.getAttribute('aria-controls')}"]`)
        }
        const assistantPanel = await panelFor(assistant)
        const settingsPanel = await panelFor(settings)

        await assistantPanel.evaluate((panel) => {
            panel.addEventListener('beforetoggle', () => {
                panel.dataset.toggled = 'true'
            })
        })
        await settingsPanel.evaluate((panel) => {
            panel.addEventListener('transitionrun', (event) => {
                if (event.target === panel && event instanceof TransitionEvent && event.propertyName === 'opacity') {
                    panel.dataset.fade = panel.matches(':popover-open') ? 'in' : 'out'
                }
            })
        })
        await assistant.evaluate((button) => {
            button.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
            button.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
        })
        await settings.hover()
        await expect(settings).toHaveAttribute('aria-expanded', 'true')
        await expect(settingsPanel).toHaveAttribute('data-fade', 'in')
        await expect(settingsPanel).toHaveCSS('opacity', '1')
        await expect(assistantPanel).not.toHaveAttribute('data-toggled')
        expect((await settingsPanel.boundingBox())?.height).toBeLessThan(300)

        await settings.press('ArrowRight')
        await expect(settingsPanel.getByRole('button', { name: '通用' })).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(settings).toBeFocused()
        await expect(settingsPanel).toHaveAttribute('inert')
        await expect(settingsPanel).toHaveCSS('pointer-events', 'none')
        await expect(settingsPanel).toHaveAttribute('data-fade', 'out')
        await expect(settingsPanel).toBeHidden()
    },
)

test('only newly selected content enters, with less motion inside a section', { tag: '@shell' }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await useDesktopShell(page)
    await page.goto('/')
    const content = page.locator('.workspace-page-content')
    await expect(content.locator('.workbench-dashboard')).toBeVisible()
    const entrances = await page.evaluateHandle(() => {
        const events: { target: string; duration: string; offset: string }[] = []
        document.addEventListener('animationstart', (event) => {
            if (event.animationName !== 'workspace-enter' || !(event.target instanceof HTMLElement)) return
            const style = getComputedStyle(event.target)
            events.push({
                target: event.target.classList[0],
                duration: style.animationDuration,
                offset: style.getPropertyValue('--workspace-enter-offset').trim(),
            })
        })
        return events
    })
    const calendar = page.getByRole('button', { name: '日历', exact: true })
    const tasks = page.getByRole('button', { name: '待办清单', exact: true })
    await calendar.press('Enter')
    await expect(content.locator('.project-todos-page')).toBeVisible()
    const settled = () => expect(page.locator('.workspace-page[data-enter]')).toHaveCount(0)
    await settled()
    const original = await content.locator('.project-todos-page').elementHandle()
    await tasks.press('Enter')
    await settled()
    expect(await original?.evaluate((el) => el.isConnected)).toBe(true)
    await tasks.press('Enter')
    await expect(tasks).toBeFocused()
    await page.locator('.rail-settings').press('Enter')
    await settled()
    await expect(content.locator('.general-settings')).toBeVisible()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await rail(page).getByRole('button', { name: '工作台' }).press('Enter')
    await expect(content.locator('.workbench-dashboard')).toBeVisible()
    await settled()
    expect(await entrances.jsonValue()).toEqual([
        { target: 'project-todos-page', duration: '0.14s', offset: '' },
        { target: 'project-todos-page', duration: '0.14s', offset: '' },
        { target: 'general-settings', duration: '0.18s', offset: '0 6px' },
    ])
})

test(
    'navigation prepares a shared page once and ignores a late load after switching away',
    { tag: ['@production', '@shell'] },
    async ({ page }) => {
        await useDesktopShell(page)
        let release!: () => void
        const pending = new Promise<void>((resolve) => (release = resolve))
        let requests = 0
        await page.route(/ProjectTodosPage-.*\.js$/, async (route) => {
            requests++
            await pending
            await route.continue()
        })
        try {
            await page.goto('/')
            const content = page.locator('.workspace-page-content')
            const original = await content.elementHandle()
            const calendar = page.getByRole('button', { name: '日历', exact: true })
            const tasks = page.getByRole('button', { name: '待办清单', exact: true })
            await calendar.hover()
            await expect.poll(() => requests).toBe(1)
            await tasks.focus()
            await expect(content.locator('.workbench-dashboard')).toBeVisible()
            const height = await content.evaluate((el) => el.clientHeight)
            const initial = await tasks.evaluate(async (button) => {
                if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a navigation button')
                button.click()
                await Promise.resolve()
                const frame = document.querySelector('.workspace-page-content')!
                return { loading: !!frame.querySelector('.loading-state'), height: frame.clientHeight }
            })
            expect(initial).toEqual({ loading: false, height })
            await expect(content.getByText('正在加载页面…')).toBeVisible()
            expect(await content.evaluate((el) => el.clientHeight)).toBe(height)
            await page.locator('.rail-settings').press('Enter')
            const loaded = page.waitForResponse(/ProjectTodosPage-.*\.js$/)
            release()
            await loaded
            await expect(content.locator('.general-settings')).toBeVisible()
            expect(await original?.evaluate((el) => el.isConnected)).toBe(true)
            await rail(page).getByRole('button', { name: '工作台' }).press('Enter')
            await calendar.press('Enter')
            await expect(content.getByRole('heading', { name: '日历', exact: true })).toBeVisible()
            expect(requests).toBe(1)
        } finally {
            release()
        }
    },
)

test(
    'narrow keyboard navigation reveals the loading state and content with reduced motion',
    { tag: ['@production', '@shell'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const requested: string[] = []
        page.on('request', (request) => requested.push(request.url()))
        let releaseGallery = () => {}
        const galleryReady = new Promise<void>((resolve) => {
            releaseGallery = resolve
        })
        await page.route(/ComponentGallery-.*\.js$/, async (route) => {
            await galleryReady
            await route.continue()
        })

        try {
            await page.goto('/')
            await expect(page.locator('html')).toHaveCSS('scrollbar-width', 'none')
            await expect(page.getByRole('heading', { name: 'Aye' })).toBeVisible()
            expect(
                requested.filter((url) =>
                    /(?:ComponentGallery|AgentPage|EarningsPage|ProjectTodosPage)-.*\.js$/.test(url),
                ),
            ).toEqual([])
            await page.keyboard.press('Tab')
            await expect(galleryTrigger(page)).toBeFocused()
            await openComponentGallery(page, 'Enter')
            const gallery = page.getByRole('region', { name: '组件库', exact: true })
            const loading = gallery.getByRole('status').filter({ hasText: '正在加载页面' })
            await expect(gallery).toBeFocused()
            await expect(loading).toBeInViewport({ ratio: 1 })
            expect(
                await loading
                    .locator('.loading-line')
                    .first()
                    .evaluate((line) => getComputedStyle(line, '::after').animationName),
            ).toBe('none')
            releaseGallery()
            await expect(gallery.getByRole('heading', { name: '布局导航' })).toBeInViewport({ ratio: 1 })
            await expect(gallery).toBeFocused()
        } finally {
            releaseGallery()
        }
    },
)

test(
    'a failed page chunk leaves navigation usable and shows a recovery message',
    { tag: ['@production', '@shell'] },
    async ({ page }) => {
        await page.route(/AgentPage-.*\.js$/, (route) => route.fulfill({ status: 503 }))
        await page.goto('/')
        await rail(page).getByRole('button', { name: 'Agent', exact: true }).click()
        await expect(page.getByRole('alert')).toContainText('页面加载失败')
        await rail(page).getByRole('button', { name: '工作台' }).click()
        await expect(page.getByRole('heading', { name: 'Aye' })).toBeVisible()
        await openComponentGallery(page)
        await expect(page.getByRole('heading', { name: '布局导航' })).toBeVisible()
    },
)
