import { expect, test, type Page } from '@playwright/test'
import { compactViewport, minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { rail } from './fixtures/workbench'

const key = 'aye.settings.windowZoom'

async function mockDesktopZoom(page: Page) {
    await page.addInitScript(() => {
        const zoomCalls: { label: string; value: number }[] = []
        Object.assign(window, {
            isTauri: true,
            zoomCalls,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: async (command: string, args: { label: string; value: number }) => {
                    if (command === 'plugin:webview|set_webview_zoom') {
                        zoomCalls.push(args)
                        await Reflect.get(window, 'holdZoom')
                        if (Reflect.get(window, 'rejectZoom')) throw new Error('Zoom unavailable')
                        return
                    }
                    return command === 'plugin:event|listen' ? 1 : false
                },
            },
        })
    })
}

async function openGeneral(page: Page) {
    const settings = rail(page).getByRole('button', { name: '设置', exact: true })
    await settings.click()
    await page.getByRole('button', { name: '通用', exact: true }).click()
    await expect(page.getByRole('heading', { name: '通用设置', exact: true })).toBeVisible()
}

test(
    'desktop shortcuts and general settings share a saved window zoom',
    { tag: ['@settings.zoom', '@shell'] },
    async ({ page }) => {
        await mockDesktopZoom(page)
        await page.goto('/')
        const savedZoom = () => page.evaluate((storageKey) => localStorage.getItem(storageKey), key)
        await page.keyboard.press('Control+=')
        await expect.poll(savedZoom).toBe('110')
        await page.keyboard.press('Control+Shift+Equal')
        await expect.poll(savedZoom).toBe('120')
        await page.keyboard.press('Control+-')
        await expect.poll(savedZoom).toBe('110')

        await openGeneral(page)
        const select = page.getByRole('combobox', { name: '缩放比例' })
        await expect(select).toHaveValue('110')
        await select.selectOption('150')
        await expect.poll(savedZoom).toBe('150')
        await page.keyboard.press('Control+NumpadAdd')
        await expect(select).toHaveValue('150')

        await page.reload()
        await expect
            .poll(() => page.evaluate(() => Reflect.get(window, 'zoomCalls')))
            .toEqual([{ label: 'main', value: 1.5 }])
        await page.setViewportSize(minimumViewport)
        await openGeneral(page)
        await expect(select).toHaveValue('150')
        await select.focus()
        await page.keyboard.press('Control+0')
        await expect(select).toHaveValue('100')
        await expect(select).toBeFocused()
        await expect.poll(savedZoom).toBe('100')
    },
)

test(
    'desktop settings restore the last applied zoom when WebView zoom fails',
    { tag: '@settings.zoom' },
    async ({ page }) => {
        await mockDesktopZoom(page)
        await page.goto('/')
        await openGeneral(page)
        const select = page.getByRole('combobox', { name: '缩放比例' })
        const savedZoom = () => page.evaluate((storageKey) => localStorage.getItem(storageKey), key)
        await select.selectOption('110')
        await expect.poll(savedZoom).toBe('110')
        await page.evaluate(() => Reflect.set(window, 'rejectZoom', true))
        await select.selectOption('130')
        const error = page.getByRole('alert').filter({ hasText: '未能调整界面缩放' })
        await expect(error).toBeVisible()
        await expect(select).toHaveValue('110')
        expect(await savedZoom()).toBe('110')

        await page.evaluate(() => Reflect.set(window, 'rejectZoom', false))
        await select.selectOption('130')
        await expect(error).toHaveCount(0)
        await expect.poll(savedZoom).toBe('130')
    },
)

test('browser general settings leave zoom to the browser', { tag: '@settings.zoom' }, async ({ page }) => {
    await page.goto('/')
    await openGeneral(page)
    await expect(page.getByRole('combobox', { name: '缩放比例' })).toHaveCount(0)
})

test(
    'rapid zoom changes apply in order and survive storage errors for this session',
    { tag: '@settings.zoom' },
    async ({ page }) => {
        await mockDesktopZoom(page)
        await page.addInitScript((storageKey) => {
            localStorage.setItem(storageKey, '999')
            const save = Storage.prototype.setItem
            Storage.prototype.setItem = function (name, value) {
                if (name === storageKey) throw new Error('Storage unavailable')
                save.call(this, name, value)
            }
            Reflect.set(window, 'holdZoom', new Promise<void>((resolve) => Reflect.set(window, 'releaseZoom', resolve)))
        }, key)
        await page.goto('/')
        await openGeneral(page)
        const select = page.getByRole('combobox', { name: '缩放比例' })
        const calls = () =>
            page.evaluate(() => Reflect.get(window, 'zoomCalls').map(({ value }: { value: number }) => value))
        await expect(select).toHaveValue('100')
        await page.keyboard.press('Control+=')
        await page.keyboard.press('Control+=')
        await page.keyboard.press('Control+=')
        await expect(select).toHaveValue('130')
        expect(await calls()).toEqual([1.1])
        await page.evaluate(() => Reflect.get(window, 'releaseZoom')())
        await expect.poll(calls).toEqual([1.1, 1.3])
        await expect(page.getByText('未能保存缩放比例，本次运行仍然生效。')).toBeVisible()
        await expect(select).toHaveValue('130')
    },
)

test(
    'general settings cards share one wide row and reflow without losing focus',
    { tag: ['@settings.zoom', '@settings.general', '@settings.language', '@settings.pet'] },
    async ({ page }, info) => {
        await mockDesktopZoom(page)
        await page.goto('/')
        await openGeneral(page)
        const cards = page.locator('.general-cards')
        const select = cards.getByRole('combobox', { name: /^(缩放比例|Zoom level)$/ })
        const pet = cards.getByRole('switch', { name: /^(桌面宠物|Desktop pet)$/ })
        await expect(pet).toBeVisible()
        await expect(cards.getByRole('region')).toHaveCount(3)
        for (const theme of ['stone', 'carbon']) {
            await page.locator(`[data-aye-swatch="${theme}"]`).click()
            await expect(page.locator('html')).toHaveAttribute('data-aye-theme', theme)
            if (theme === 'carbon') {
                await cards.getByRole('radio', { name: '简体中文' }).press('ArrowRight')
                await expect(pet).toHaveAccessibleName('Desktop pet')
            }
            await select.focus()
            for (const viewport of [standardViewport, compactViewport, minimumViewport, { width: 667, height: 427 }]) {
                await page.setViewportSize(viewport)
                await cards.scrollIntoViewIfNeeded()
                const bounds = await cards.getByRole('region').evaluateAll((items) =>
                    items.map((item) => {
                        const { x, y, width, height } = item.getBoundingClientRect()
                        return { x, y, width, height, overflow: item.scrollWidth - item.clientWidth }
                    }),
                )
                expect(
                    bounds.every(
                        ({ overflow, x, width }) => overflow <= 1 && x >= 0 && x + width <= viewport.width + 1,
                    ),
                ).toBeTruthy()
                if (viewport === standardViewport) {
                    expect(new Set(bounds.map((b) => b.y)).size).toBe(1)
                    expect(new Set(bounds.map((b) => b.height)).size).toBe(1)
                }
                if (viewport.width < minimumViewport.width) {
                    expect(bounds[2].y).toBeGreaterThan(bounds[0].y)
                    await page.keyboard.press('Tab')
                    await expect(pet).toBeFocused()
                    await expect(pet).toBeInViewport()
                    await page.keyboard.press('Shift+Tab')
                }
                await expect(select).toBeFocused()
                if (viewport.width >= minimumViewport.width) {
                    await cards.screenshot({ path: info.outputPath(`${theme}-${viewport.width}.png`) })
                }
            }
            await page.setViewportSize(standardViewport)
        }
    },
)
