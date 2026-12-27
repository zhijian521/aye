import { expect, type Locator, type Page } from '@playwright/test'
import { minimumViewport } from './desktop-viewport'

export const home = (page: Page) => page.getByRole('region', { name: '首页', exact: true })
export const navigation = (page: Page) => page.getByRole('navigation', { name: '工作台二级导航' })
export const bookmarks = (page: Page) => home(page).getByRole('region', { name: '我的书签' })

export async function dropTileWithoutRebound(page: Page, tile: Locator, axis: 'x' | 'y') {
    const recording = await tile.evaluateHandle((element, positionAxis) => {
        const positions: number[] = []
        let frame = 0
        const sample = () => {
            positions.push(element.getBoundingClientRect()[positionAxis])
            frame = requestAnimationFrame(sample)
        }
        element.ownerDocument.addEventListener('pointerup', sample, { capture: true, once: true })
        return {
            stop() {
                cancelAnimationFrame(frame)
                return positions
            },
        }
    }, axis)
    try {
        await page.mouse.up()
        await expect(tile.locator('..')).not.toHaveAttribute('data-dnd-dragging', /.*/)
        await expect(tile.locator('..').locator('..').locator('[data-dnd-placeholder]')).toHaveCount(0)
        const positions = await recording.evaluate((recording) => recording.stop())
        const settled = (await tile.boundingBox())![axis]
        expect(positions.length).toBeGreaterThan(0)
        expect(Math.min(...positions)).toBeGreaterThanOrEqual(Math.min(positions[0], settled) - 2)
        expect(Math.max(...positions)).toBeLessThanOrEqual(Math.max(positions[0], settled) + 2)
    } finally {
        await recording.dispose()
    }
}

export async function checkHomeRows(page: Page, list: Locator) {
    for (const [size, columns] of [
        [{ width: 1920, height: 1000 }, 2],
        [minimumViewport, 1],
    ] as const) {
        await page.setViewportSize(size)
        await expect(list).toHaveCSS('scrollbar-width', 'none')
        const rows = await list.evaluate((element) => {
            const bounds = element.getBoundingClientRect()
            const items = Array.from(element.children, (item) => item.getBoundingClientRect())
            const visible = items.filter((item) => item.bottom > bounds.top && item.top < bounds.bottom)
            return {
                count: visible.length,
                rows: new Set(visible.map((item) => item.top)).size,
                complete: visible.every((item) => item.top >= bounds.top && item.bottom <= bounds.bottom),
                overflow: element.scrollWidth - element.clientWidth,
            }
        })
        expect(rows).toEqual({ count: 3 * columns, rows: 3, complete: true, overflow: 0 })
    }
    const last = list.getByRole('listitem').last()
    await expect(last).not.toBeInViewport()
    await list.hover()
    await page.mouse.wheel(0, 1500)
    await expect(last).toBeInViewport({ ratio: 0.99 })
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
}

export async function addBookmark(page: Page, title: string) {
    const opener = bookmarks(page).getByRole('button', { name: '新增书签' })
    await opener.press('Enter')
    const dialog = page.getByRole('dialog', { name: '新增书签' })
    const name = dialog.getByRole('textbox', { name: '书签名称' })
    await expect(dialog).toBeVisible()
    await expect(name).toBeFocused()
    await name.fill(title)
    await dialog.getByRole('textbox', { name: '书签网址' }).fill('https://example.com/')
    await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
}

export async function signIn(page: Page, username: string) {
    await page.getByRole('button', { name: '账号登录' }).click()
    const dialog = page.getByRole('dialog', { name: 'Aye App' })
    await dialog.getByLabel('用户名', { exact: true }).fill(username)
    await dialog.getByLabel('密码', { exact: true }).fill('integration-test-only')
    await dialog.getByRole('button', { name: '登录工作台' }).click()
    await expect(dialog).toBeHidden()
}
