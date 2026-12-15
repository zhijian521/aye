import { expect, test, type Locator, type Page } from '@playwright/test'

import { openComponentGallery } from './fixtures/component-gallery'

import { palettes } from '../src/features/settings/theme-catalog'

const storageKey = 'aye.settings.theme'
const primaryNav = (page: Page) => page.getByRole('navigation', { name: '一级导航', exact: true })
const settings = (page: Page) => page.getByRole('region', { name: '外观主题' })

async function openSettings(page: Page) {
  await primaryNav(page).getByRole('button', { name: '设置', exact: true }).click()
  await expect(settings(page)).toBeVisible()
}

function iconColors(icon: Locator, layers: ['stroke', 'fill'] | ['fill', 'stroke']) {
  return icon.evaluate((el, properties) => properties.map(property =>
    getComputedStyle(el.querySelector(`path[${property}]`)!).getPropertyValue(property)), layers)
}

function toggleIconColors(page: Page) {
  return iconColors(page.locator('.workspace .sidebar-toggle svg'), ['stroke', 'fill'])
}

function luminance(color: string) {
  const bytes = color.startsWith('#') ? color.match(/[a-f0-9]{2}/gi)?.map((pair) => parseInt(pair, 16)) : color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1).map(Number)
  if (bytes?.length !== 3) throw new Error(`Expected a solid sRGB color: ${color}`)
  const channels = bytes.map(value => value / 255)
  return channels.reduce((value, channel, index) => value + [0.2126, 0.7152, 0.0722][index] *
    (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4), 0)
}

test('all palettes match live surfaces and can revert without remounting', async ({ page }) => {
  await page.goto('/')
  await openSettings(page)
  const shell = page.locator('.workspace')
  const instance = await settings(page).elementHandle()
  const main = shell.locator('.shell-main')
  const rail = shell.locator('.rail-nav')
  const gray = await rail.evaluate(el => getComputedStyle(el).backgroundImage)
  const light = ['stone', 'mist', 'seal', 'letterpress', 'atlas', 'kintsugi', 'mint', 'cobalt', 'apricot', 'iris', 'porcelain', 'bamboo', 'oat']
  const dark = ['nacre', 'sodium', 'melon', 'aurora', 'malachite', 'carbon', 'cocoa', 'vermilion', 'dunhuang', 'frost', 'dusk', 'lime']
  const ids = [...light, ...dark]
  await expect(settings(page).getByRole('radiogroup', { name: '外观主题' }).getByRole('radio')).toHaveCount(ids.length)
  const swatches = settings(page).locator('.theme-swatch')
  await expect(settings(page).locator('.plate-no')).toHaveText(ids.map((_, i) => String(i + 1).padStart(2, '0')))
  expect(await swatches.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-aye-swatch'))))
    .toEqual(ids)
  expect(await swatches.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-aye-mode'))))
    .toEqual([...light.map(() => 'light'), ...dark.map(() => 'dark')])
  const stone = settings(page).getByRole('radio', { name: '01 原岩灰' })
  await expect(stone).toBeChecked()
  const all = new Set<string>()
  const iconTones = new Set<string>()
  const railSettings = shell.locator('.rail-settings svg')
  const readRailColors = () => iconColors(railSettings, ['fill', 'stroke'])
  const defaultRail = await readRailColors()
  const scrollbarColors = new Set<string>()
  for (const palette of palettes) {
    const tile = settings(page).locator('[data-aye-swatch="' + palette.id + '"]')
    const colors = await tile.evaluate(el => ({
      frame: getComputedStyle(el).backgroundColor,
      canvas: getComputedStyle(el.querySelector('.swatch-canvas')!).backgroundColor,
      finish: getComputedStyle(el.querySelector('.swatch-canvas')!).backgroundImage,
      homeOnly: Boolean(getComputedStyle(el).getPropertyValue('--aye-home-finish')),
      rail: getComputedStyle(el.querySelector('.swatch-rail')!).backgroundImage,
      key: getComputedStyle(el.querySelector('.swatch-rail i')!).backgroundImage,
    }))
    all.add(colors.canvas)
    await tile.click()
    await expect(page.locator('html')).toHaveAttribute('data-aye-theme', palette.id)
    await expect(settings(page).locator('.theme-label').filter({ has: page.locator('[data-aye-swatch="' + palette.id + '"]') }).getByRole('radio')).toBeChecked()
    await expect(shell).toHaveCSS('color-scheme', palette.mode)
    await expect(page.locator('html')).toHaveCSS('background-color', colors.frame)
    await expect(main).toHaveCSS('background-color', colors.canvas)
    const scrollbar = await main.evaluate(el => getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor)
    expect(scrollbar, palette.id).toMatch(/ \/ 0\.5\)$/)
    scrollbarColors.add(scrollbar)
    if (colors.homeOnly) await expect(main).not.toHaveCSS('background-image', colors.finish)
    else await expect(main).toHaveCSS('background-image', colors.finish)
    await expect(settings(page)).toHaveCSS('background-color', colors.frame)
    await expect(rail).toHaveCSS('background-image', colors.rail)
    await expect(shell.locator('.rail-settings')).toHaveCSS('background-image', colors.key)
    const tones = await toggleIconColors(page)
    const selectedTones = await readRailColors()
    expect(tones[0], palette.id).not.toBe(tones[1])
    expect(selectedTones[0], palette.id).not.toBe(selectedTones[1])
    if (palette.id !== 'stone') expect(selectedTones, palette.id).not.toEqual(defaultRail)
    iconTones.add(tones.join(','))
    expect(await instance?.evaluate(element => element.isConnected)).toBe(true)
  }
  expect(all.size).toBe(ids.length)
  expect(scrollbarColors.size).toBeGreaterThan(1)
  expect(iconTones.size).toBe(ids.length)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'lime')
  await openSettings(page)
  await expect(settings(page).getByRole('radio', { name: '25 青柠石墨' })).toBeChecked()
  const stoneSwatch = settings(page).locator('[data-aye-swatch="stone"]')
  await expect(stoneSwatch).toHaveCSS('color-scheme', 'light')
  await expect(stoneSwatch).toHaveCSS('background-color', 'rgb(168, 168, 168)')
  await expect(stoneSwatch.locator('.swatch-canvas')).toHaveCSS('background-image', 'none')
  const fantasyShade = primaryNav(page).getByRole('button', { name: '梦幻助手', exact: true }).locator('stop').first()
  await expect(fantasyShade).toHaveCSS('stop-color', /\/ 0\.82\)$/)
  await stoneSwatch.click()
  await expect(stone).toBeChecked()
  await expect(main).toHaveCSS('background-color', 'rgb(163, 163, 163)')
  await expect(rail).toHaveCSS('background-image', gray)
  expect(await toggleIconColors(page)).toEqual(['rgb(86, 86, 86)', 'rgb(23, 23, 23)'])
  expect(await readRailColors()).toEqual(defaultRail)
})

test('the decorative preview matches the dashboard and clears behind note controls', async ({ page }) => {
  await page.goto('/')
  await openSettings(page)
  const tile = settings(page).locator('[data-aye-swatch="dunhuang"] .swatch-canvas')
  const finish = await tile.evaluate(el => getComputedStyle(el).backgroundImage)
  expect(finish).toContain('radial-gradient')
  await tile.click()
  await primaryNav(page).getByRole('button', { name: '工作台', exact: true }).click()
  const main = page.locator('.workspace .shell-main')
  await expect(main).toHaveCSS('background-image', finish)
  await page.getByRole('button', { name: '笔记文档', exact: true }).click()
  await expect(page.getByRole('region', { name: '笔记工作区' })).toBeVisible()
  await expect(main).not.toHaveCSS('background-image', /radial-gradient/)
  await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'dunhuang')
})

test('home icons and note tools pick up the palette across light and dark themes', { tag: ['@home', '@notes'] }, async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const rail = primaryNav(page)
  const home = page.getByRole('region', { name: '首页', exact: true })
  const cardIcons = home.locator('.section-mark svg path[stroke]')
  const searchIcon = home.locator('.search-submit svg path[stroke]').first()
  const readColors = (paths: Locator) => paths.evaluateAll(elements => elements.map(el => getComputedStyle(el).stroke))
  const stone = await readColors(cardIcons)
  expect(stone.length).toBeGreaterThan(4)
  const searchStone = await readColors(searchIcon)
  const variants = new Set([stone.join(',')])

  for (const theme of ['seal', 'nacre', 'stone']) {
    await openSettings(page)
    await settings(page).locator(`[data-aye-swatch="${theme}"]`).click()
    await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
    await expect(home).toBeVisible()
    const colors = await readColors(cardIcons)
    const search = await readColors(searchIcon)
    if (theme === 'stone') {
      expect(colors).toEqual(stone)
      expect(search).toEqual(searchStone)
      continue
    }
    expect(colors).not.toEqual(stone)
    expect(search).not.toEqual(searchStone)
    variants.add(colors.join(','))
    await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
    const directoryToggle = page.locator('.notes-page .directory-toggle svg path[stroke]')
    await expect(directoryToggle).toBeVisible()
    await expect(directoryToggle).toHaveCSS('stroke', /color\(srgb /)
  }
  expect(variants.size).toBe(3)
})

test('each palette keeps text, code comments, button states and rail glyphs readable', async ({ page }) => {
  await page.goto('/')
  await openSettings(page)
  const samples = await settings(page).locator('.theme-swatch').evaluateAll(nodes => {
    // Resolve color-mix() and composite the translucent code block over the note paper.
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    return nodes.flatMap(el => {
      const style = getComputedStyle(el)
      function paint(...tokens: string[]) {
        ctx.clearRect(0, 0, 1, 1)
        for (const token of tokens) {
          const color = style.getPropertyValue('--' + token).trim()
          if (!CSS.supports('color', color)) throw new Error(`Invalid ${token}: ${color}`)
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 1, 1)
        }
        const [red, green, blue] = ctx.getImageData(0, 0, 1, 1).data
        return `rgb(${red}, ${green}, ${blue})`
      }
      const sample = (ink: string, surface: string, minimum = 4.5, base?: string) => ({
        theme: el.getAttribute('data-aye-swatch'), ink, surface, minimum,
        fg: paint(ink), bg: base ? paint(base, surface) : paint(surface),
      })
      const pairs = ['zj-main-surface', 'zj-surface', 'zj-select-menu'].flatMap(bg => [
        sample('zj-ink', bg), sample('zj-muted', bg), sample('zj-focus', bg, 3),
      ])
      pairs.push(sample('zj-muted', 'zj-control-track', 4.5, 'zj-surface'))
      for (const state of ['surface', 'hover', 'pressed']) {
        pairs.push(sample('zj-button-primary-ink', 'zj-button-primary-' + state))
        if (style.getPropertyValue('--zj-icon-on-primary')) pairs.push(sample('zj-icon-on-primary', 'zj-button-primary-' + state, 3))
      }
      if (style.getPropertyValue('--zj-rail-current-ink')) pairs.push(sample('zj-rail-current-ink', 'aye-rail-key'))
      if (style.getPropertyValue('--aye-key-light')) pairs.push(sample('zj-rail-current-ink', 'aye-key-light'))
      if (style.getPropertyValue('--aye-nav-tint')) pairs.push(sample('zj-ink', 'aye-nav-tint'))
      if (el.getAttribute('data-aye-swatch') !== 'stone') {
        for (const ink of ['zj-sidebar-icon-outline', 'zj-sidebar-icon-detail']) {
          for (const bg of ['zj-surface', 'zj-main-surface', 'zj-select-menu']) pairs.push(sample(ink, bg, 3))
          if (style.getPropertyValue('--aye-nav-tint')) pairs.push(sample(ink, 'aye-nav-tint', 3))
        }
        for (const ink of ['zj-rail-icon', 'zj-rail-icon-active', 'zj-rail-icon-outline']) {
          pairs.push(sample(ink, 'aye-rail', 3), sample(ink, 'zj-rail-hover', 3))
        }
        pairs.push(sample('zj-rail-current-icon-outline', 'aye-rail-key', 3))
        if (style.getPropertyValue('--aye-key-light')) pairs.push(sample('zj-rail-current-icon-outline', 'aye-key-light', 3))
      }
      return pairs
    })
  })
  for (const { theme, ink, surface, fg, bg, minimum } of samples) {
    const lum = [luminance(fg), luminance(bg)]
    expect.soft((Math.max(...lum) + .05) / (Math.min(...lum) + .05), `${theme}: ${ink} on ${surface}`).toBeGreaterThanOrEqual(minimum)
  }
})

test('dark theme keeps Agent settings and chart markers readable against their own surfaces', { tag: ['@agent', '@components'] }, async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, 'nacre'), storageKey)
  await page.goto('/')
  const rail = primaryNav(page)
  const assertContrast = async (marker: Locator, minimum: number) => {
    await expect(marker).toBeVisible()
    const [fg, bg] = await marker.evaluate(el => {
      const style = getComputedStyle(el)
      return [style.color, style.backgroundColor]
    })
    const lum = [luminance(fg), luminance(bg)]
    expect.soft((Math.max(...lum) + .05) / (Math.min(...lum) + .05), `${fg} on ${bg}`).toBeGreaterThanOrEqual(minimum)
  }

  await rail.getByRole('button', { name: 'Agent', exact: true }).click()
  await assertContrast(page.getByRole('region', { name: 'Codex 引擎', exact: true }), 4.5)

  await openComponentGallery(page)
  const search = page.getByRole('searchbox', { name: '搜索组件' })
  for (const [name, id, selector] of [
    ['点阵分布图', 'DotDistributionChart', '.current-marker'],
    ['等距柱状图', 'IsometricBarChart', '.now-marker'],
  ]) {
    await search.fill(name)
    await page.getByRole('button', { name: id, exact: true }).click()
    await assertContrast(page.getByRole('region', { name: `${name} · ${id} · 交互预览`, exact: true }).locator(selector), 4.5)
  }
})

test('retired preferences fall back; keyboard preview fits the narrow, reduced-motion shell', async ({ page }) => {
  await page.addInitScript(key => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, 'desert-orbit')
  }, storageKey)
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await openSettings(page)
  await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'stone')
  const stone = settings(page).getByRole('radio', { name: '01 原岩灰' })
  await expect(stone).toBeChecked()
  const baseIcon = await toggleIconColors(page)
  await stone.press('ArrowRight')
  const next = settings(page).getByRole('radio', { name: '02 雾蓝暖灰' })
  await expect(next).toBeFocused()
  await expect(next).toBeChecked()
  expect(await toggleIconColors(page)).not.toEqual(baseIcon)
  const tile = settings(page).locator('label:has(input:checked) .theme-tile')
  await expect(tile).toHaveCSS('outline-style', 'solid')
  await expect(tile).toHaveCSS('transition-duration', '0s')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-aye-theme', 'mist')
  await expect(page.locator('.shell-main')).toHaveCSS('background-color', 'rgb(224, 216, 213)')
  await openSettings(page)
  await expect(next).toBeChecked()
  await next.press('ArrowLeft')
  await stone.press('ArrowLeft')
  const last = settings(page).getByRole('radio', { name: '25 青柠石墨' })
  await expect(last).toBeFocused()
  await expect(last).toBeChecked()
  expect(await toggleIconColors(page)).not.toEqual(baseIcon)
  await expect(tile).toBeInViewport()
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
  const tones = await toggleIconColors(page)
  await page.getByRole('button', { name: '收起侧栏' }).click()
  expect(await toggleIconColors(page)).toEqual(tones)
  const rail = primaryNav(page)
  await rail.getByRole('button', { name: '梦幻助手', exact: true }).hover()
  const flyout = rail.locator('.hover-flyout:popover-open')
  await expect(flyout).toHaveCSS('background-color', 'rgb(247, 241, 231)')
  expect(await iconColors(flyout.locator('.nav-item svg').last(), ['fill', 'stroke'])).toEqual(tones)

  await openComponentGallery(page, 'Enter')
  await page.getByRole('navigation', { name: '组件分类' }).getByRole('button', { name: '图标资源' }).press('Enter')
  const gallery = page.getByRole('list', { name: '双灰阶图标列表' })
  const toggle = gallery.getByRole('listitem').filter({ hasText: 'SidebarToggleIcon' }).first().locator('svg')
  expect(await iconColors(toggle, ['stroke', 'fill'])).toEqual(tones)
})
