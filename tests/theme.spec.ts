import { expect, test, type Locator, type Page } from '@playwright/test'

import { palettes } from '../src/features/settings/theme-catalog'

const storageKey = 'aye.settings.theme'
const primaryNav = (page: Page) => page.getByRole('navigation', { name: '一级导航', exact: true })
const settings = (page: Page) => page.getByRole('region', { name: '外观主题' })

async function openSettings(page: Page) {
  await primaryNav(page).getByRole('button', { name: '设置', exact: true }).click()
  await expect(settings(page)).toBeVisible()
}

function luminance(color: string) {
  const bytes = color.startsWith('#') ? color.match(/[a-f0-9]{2}/gi)?.map((pair) => parseInt(pair, 16)) : color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1).map(Number)
  if (bytes?.length !== 3) throw new Error(`Expected a solid sRGB color: ${color}`)
  const channels = bytes.map(value => value / 255)
  return channels.reduce((value, channel, index) => value + [0.2126, 0.7152, 0.0722][index] *
    (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4), 0)
}

test('the eight retained palettes match live surfaces and can revert without remounting', async ({ page }) => {
  await page.goto('/')
  await openSettings(page)
  const shell = page.locator('.workspace')
  const instance = await settings(page).elementHandle()
  const main = shell.locator('.shell-main')
  const rail = shell.locator('.rail-nav')
  const gray = await rail.evaluate(el => getComputedStyle(el).backgroundImage)
  await expect(settings(page).getByRole('radiogroup', { name: '外观主题' }).getByRole('radio')).toHaveCount(8)
  const swatches = settings(page).locator('.theme-swatch')
  await expect(settings(page).locator('.plate-no')).toHaveText(['01', '02', '03', '04', '05', '06', '07', '08'])
  expect(await swatches.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-aye-swatch'))))
    .toEqual(['stone', 'seal', 'letterpress', 'atlas', 'kintsugi', 'nacre', 'sodium', 'melon'])
  expect(await swatches.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-aye-mode'))))
    .toEqual(['light', 'light', 'light', 'light', 'light', 'dark', 'dark', 'dark'])
  const stone = settings(page).getByRole('radio', { name: '01 原岩灰' })
  await expect(stone).toBeChecked()
  const all = new Set<string>()
  for (const palette of palettes) {
    const tile = settings(page).locator('[data-aye-swatch="' + palette.id + '"]')
    const colors = await tile.evaluate(el => ({
      frame: getComputedStyle(el).backgroundColor,
      canvas: getComputedStyle(el.querySelector('.swatch-canvas')!).backgroundColor,
      rail: getComputedStyle(el.querySelector('.swatch-rail')!).backgroundImage,
    }))
    all.add(colors.canvas)
    await tile.click()
    await expect(page.locator('html')).toHaveAttribute('data-aye-theme', palette.id)
    await expect(settings(page).locator('.theme-label').filter({ has: page.locator('[data-aye-swatch="' + palette.id + '"]') }).getByRole('radio')).toBeChecked()
    await expect(shell).toHaveCSS('color-scheme', palette.mode)
    await expect(page.locator('html')).toHaveCSS('background-color', colors.frame)
    await expect(main).toHaveCSS('background-color', colors.canvas)
    await expect(settings(page)).toHaveCSS('background-color', colors.frame)
    await expect(rail).toHaveCSS('background-image', colors.rail)
    expect(await instance?.evaluate(element => element.isConnected)).toBe(true)
  }
  expect(all.size).toBe(8)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'melon')
  await openSettings(page)
  await expect(settings(page).getByRole('radio', { name: '08 午夜西瓜' })).toBeChecked()
  const stoneSwatch = settings(page).locator('[data-aye-swatch="stone"]')
  await expect(stoneSwatch).toHaveCSS('color-scheme', 'light')
  await expect(stoneSwatch).toHaveCSS('background-color', 'rgb(168, 168, 168)')
  await stoneSwatch.click()
  await expect(stone).toBeChecked()
  await expect(main).toHaveCSS('background-color', 'rgb(163, 163, 163)')
  await expect(rail).toHaveCSS('background-image', gray)
})

test('each plate has readable surface text, action labels and selected rail glyphs', async ({ page }) => {
  await page.goto('/')
  await openSettings(page)
  const samples = await settings(page).locator('.theme-swatch').evaluateAll(nodes => nodes.flatMap(el => {
    const color = (token: string) => getComputedStyle(el).getPropertyValue('--' + token).trim()
    const keyInk = color('zj-rail-current-ink')
    return [
      ...['zj-main-surface', 'zj-surface', 'zj-select-menu'].flatMap(bg => ['zj-ink', 'zj-muted'].map(fg => [color(fg), color(bg)])),
      [color('zj-button-primary-ink'), color('zj-button-primary-surface')],
      ...(keyInk ? [[keyInk, color('aye-rail-key')]] : []),
    ]
  }))
  for (const [fg, bg] of samples) {
    const lum = [luminance(fg), luminance(bg)]
    expect((Math.max(...lum) + .05) / (Math.min(...lum) + .05), fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5)
  }
})

test('dark theme keeps Agent and chart markers readable against their own surfaces', { tag: ['@agent', '@components'] }, async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, 'nacre'), storageKey)
  await page.goto('/')
  const rail = primaryNav(page)
  const assertContrast = async (marker: Locator, surface: 'backgroundColor' | '--aye-rail-key', minimum: number) => {
    await expect(marker).toBeVisible()
    const [fg, bg] = await marker.evaluate((el, property) => {
      const style = getComputedStyle(el)
      return [style.color, property === 'backgroundColor' ? style.backgroundColor : style.getPropertyValue(property).trim()]
    }, surface)
    const lum = [luminance(fg), luminance(bg)]
    expect.soft((Math.max(...lum) + .05) / (Math.min(...lum) + .05), `${fg} on ${bg}`).toBeGreaterThanOrEqual(minimum)
  }

  await rail.getByRole('button', { name: 'Agent', exact: true }).click()
  await assertContrast(page.locator('.agent-mark'), '--aye-rail-key', 3)

  await rail.getByRole('button', { name: '组件库', exact: true }).click()
  const search = page.getByRole('searchbox', { name: '搜索组件' })
  for (const [name, id, selector] of [
    ['点阵分布图', 'DotDistributionChart', '.current-marker'],
    ['等距柱状图', 'IsometricBarChart', '.now-marker'],
  ]) {
    await search.fill(name)
    await page.getByRole('button', { name: id, exact: true }).click()
    await assertContrast(page.getByRole('region', { name: `${name} · ${id} · 交互预览`, exact: true }).locator(selector), 'backgroundColor', 4.5)
  }
})

test('retired preferences fall back; keyboard preview fits the narrow, reduced-motion shell', async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, 'desert-orbit'), storageKey)
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await openSettings(page)
  await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'stone')
  const stone = settings(page).getByRole('radio', { name: '01 原岩灰' })
  await expect(stone).toBeChecked()
  await stone.press('ArrowRight')
  const next = settings(page).getByRole('radio', { name: '02 宣纸朱印' })
  await expect(next).toBeFocused()
  await expect(next).toBeChecked()
  const tile = settings(page).locator('label:has(input:checked) .theme-tile')
  await expect(tile).toHaveCSS('outline-style', 'solid')
  await expect(tile).toHaveCSS('transition-duration', '0s')
  expect(await settings(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('desktop keeps a transparent gutter and dialogs and portalled bookmark menus use the live theme', async ({ page }) => {
  await page.addInitScript(key => {
    localStorage.setItem(key, 'nacre')
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        invoke: async (command: string) => command === 'plugin:event|listen' ? 1 : false,
      },
    })
  }, storageKey)
  await page.goto('/')
  await expect(page.locator('.workbench')).toHaveClass(/is-desktop/)
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.workbench')).toHaveCSS('background-image', 'none')
  await page.getByRole('button', { name: '添加书签' }).click()
  const dialog = page.getByRole('dialog', { name: '添加书签' })
  await expect(dialog).toHaveCSS('background-color', 'rgb(48, 58, 58)')
  await dialog.getByRole('textbox', { name: '书签名称' }).fill('换肤测试书签')
  await dialog.getByRole('textbox', { name: '书签网址' }).fill('https://example.com')
  await dialog.getByRole('button', { name: '保存' }).click()
  await page.getByRole('button', { name: '换肤测试书签' }).press('Shift+F10')
  const menu = page.getByRole('menu', { name: '书签操作' })
  await expect(menu).toHaveCSS('background-color', 'rgb(48, 58, 58)')
  await expect(menu.getByRole('menuitem', { name: '编辑书签' })).toBeFocused()
})

test('storage errors do not prevent switching themes or using flyouts', async ({ page }) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'aye.settings.theme') throw new DOMException('Storage disabled', 'SecurityError')
      return setItem.call(this, key, value)
    }
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await openSettings(page)
  await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'stone')
  await settings(page).getByText('宣纸朱印', { exact: true }).click()
  await expect(page.locator('.shell-main')).toHaveCSS('background-color', 'rgb(245, 238, 224)')
  await page.getByRole('button', { name: '收起侧栏' }).click()
  const rail = primaryNav(page)
  await rail.getByRole('button', { name: '梦幻助手', exact: true }).hover()
  await expect(rail.locator('.hover-flyout:popover-open')).toHaveCSS('background-color', 'rgb(247, 241, 231)')
})
