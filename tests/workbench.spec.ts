import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

function rail(page: Page) {
  return page.getByRole('navigation', { name: '一级导航', exact: true })
}

test('all five entries show their content and keep rail, sidebar and home shortcuts in sync', async ({ page }) => {
  const primary = rail(page)
  await page.goto('/')
  const home = page.getByRole('region', { name: '首页', exact: true })
  const sidebar = page.locator('.workspace > .shell-window > .shell-sidebar')
  await expect(sidebar.getByRole('heading')).toHaveCount(0)
  const shortcuts = home.getByRole('region', { name: '快捷入口' })
  await expect(home.getByRole('heading', { name: 'Aye' })).toBeVisible()
  await expect(primary.getByRole('button')).toHaveCount(5)
  await expect(primary.getByRole('button').nth(0)).toHaveAccessibleName('工作台')
  await expect(primary.getByRole('button').nth(1)).toHaveAccessibleName('原版首页')
  await expect(primary.getByRole('button').nth(2)).toHaveAccessibleName('组件库')
  await expect(primary.getByRole('button').nth(3)).toHaveAccessibleName('梦幻助手')
  await expect(primary.getByRole('button').nth(4)).toHaveAccessibleName('设置')
  await expect(primary.getByRole('button', { name: '工作台' })).toHaveAttribute('aria-current', 'location')
  await expect(page.getByRole('navigation', { name: '工作台二级导航' }).getByRole('button', { name: '首页' }))
    .toHaveAttribute('aria-current', 'page')
  await expect(shortcuts.getByRole('button')).toHaveText(['梦幻助手', '组件库', '原版首页', '设置'])

  await shortcuts.getByRole('button', { name: '梦幻助手' }).click()
  await expect(primary.getByRole('button', { name: '梦幻助手' })).toHaveAttribute('aria-current', 'location')
  await expect(sidebar.getByRole('heading', { name: '梦幻助手', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '收益账本' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '收益账本' }))
    .toHaveAttribute('aria-current', 'page')
  await primary.getByRole('button', { name: '工作台' }).click()

  await shortcuts.getByRole('button', { name: '原版首页' }).click()
  await expect(primary.getByRole('button', { name: '原版首页' })).toHaveAttribute('aria-current', 'location')
  await expect(sidebar.getByRole('heading', { name: '原版首页', exact: true })).toBeVisible()
  const legacy = page.getByRole('region', { name: '原版首页', exact: true })
  await expect(legacy.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Library' }).click()
  await expect(legacy.getByRole('heading', { name: 'Library' })).toBeVisible()
  await expect(legacy).toBeFocused()

  await primary.getByRole('button', { name: '组件库' }).click()
  await expect(sidebar.getByRole('heading', { name: '组件库', exact: true })).toBeVisible()
  const gallery = page.getByRole('region', { name: '组件库', exact: true })
  await expect(gallery.getByRole('heading', { name: 'AppShell' })).toBeVisible()
  const search = page.getByRole('searchbox', { name: '搜索组件' })
  await search.fill('no component matches this')
  await expect(page.getByRole('status').filter({ hasText: '没有匹配的组件' })).toBeVisible()
  await search.fill('Button')
  await page.getByRole('navigation', { name: '组件分类' }).getByRole('button', { name: 'Button', exact: true }).click()
  await expect(gallery.getByRole('heading', { name: 'Button', exact: true })).toBeVisible()

  await primary.getByRole('button', { name: '设置' }).click()
  const settings = page.getByRole('region', { name: '外观', exact: true })
  const sidebarTitle = sidebar.getByRole('heading', { name: '设置', exact: true })
  await expect(sidebarTitle).toBeVisible()
  await expect(settings.getByRole('heading', { name: '外观设置' })).toBeVisible()
  const sidebarPreference = settings.getByRole('switch', { name: '展开二级侧栏' })
  await sidebarPreference.uncheck()
  await expect(sidebarTitle).toBeHidden()
  await expect(page.getByRole('navigation', { name: '设置二级导航' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '展开侧栏' })).toHaveAttribute('aria-expanded', 'false')
  await primary.getByRole('button', { name: '设置' }).click()
  await expect(sidebarPreference).not.toBeChecked()
  await page.getByRole('button', { name: '展开侧栏' }).click()
  await expect(sidebarPreference).toBeChecked()
  await expect(page.getByRole('navigation', { name: '设置二级导航' }).getByRole('button', { name: '外观' }))
    .toHaveAttribute('aria-current', 'page')

  await primary.getByRole('button', { name: '原版首页' }).click()
  await expect(legacy.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await primary.getByRole('button', { name: '组件库' }).click()
  await expect(gallery.getByRole('heading', { name: 'Button', exact: true })).toBeVisible()
  await primary.getByRole('button', { name: '工作台' }).click()
  await expect(home).toBeFocused()
  await expect(sidebar.getByRole('heading')).toHaveCount(0)
  await expect(home.getByRole('heading', { name: 'Aye' })).toBeVisible()
})

test('fantasy assistant groups legacy entries and links each tool directly without changing its default', async ({ page }) => {
  await page.goto('/')
  const assistant = rail(page).getByRole('button', { name: '梦幻助手' })
  await assistant.click()
  const menu = page.getByRole('navigation', { name: '梦幻助手二级导航' })
  const ledger = page.getByRole('region', { name: '收益账本', exact: true })
  const groups = {
    经营账目: ['总览', '收益账本', '账号', '物价', '仓库'],
    角色养成: ['角色', '目标'],
    游戏工具: ['提醒助手', '捉鬼助手', '养成计算器', 'OCR 与匹配'],
    日程与资料: ['闹钟', '活动日历', '维护公告', '游戏资源'],
    偏好: ['设置'],
  }
  await expect(menu.getByRole('list')).toHaveCount(Object.keys(groups).length)
  for (const [group, items] of Object.entries(groups)) {
    await expect(menu.getByRole('list', { name: group, exact: true }).getByRole('button')).toHaveText(items)
  }
  const entries = Object.values(groups).flat()
  await expect(menu.getByRole('button')).toHaveText(entries)
  for (const name of entries.filter((label) => label !== '收益账本')) {
    const entry = menu.getByRole('button', { name, exact: true })
    await entry.press('Enter')
    await expect(entry).toHaveAttribute('aria-current', 'page')
    const panel = page.getByRole('region', { name, exact: true })
    await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible()
    if (['提醒助手', '捉鬼助手', 'OCR 与匹配'].includes(name)) {
      await expect(panel.getByRole('region', { name: '文字匹配' })).toBeVisible()
    } else if (['账号', '物价', '仓库'].includes(name)) {
      await expect(panel.getByText(`请在 Aye 桌面应用中管理${name}。`)).toBeVisible()
    } else if (name === '总览') {
      await expect(panel.getByText('请在 Aye 桌面应用中查看已保存的收益账本与点卡数据。')).toBeVisible()
    } else if (name === '角色') {
      await expect(panel.getByText('请在 Aye 桌面应用中管理角色档案。')).toBeVisible()
    } else if (name === '目标') {
      await expect(panel.getByText('请在 Aye 桌面应用中管理目标。')).toBeVisible()
    } else {
      await expect(panel.getByText('内容待迁移。')).toBeVisible()
    }
    await expect(assistant).toHaveAttribute('aria-current', 'location')
  }
  await menu.getByRole('button', { name: '收益账本' }).press('Enter')
  await expect(ledger.getByRole('heading', { name: '收益账本' })).toBeVisible()
  await menu.getByRole('button', { name: '总览' }).click()
  await assistant.click()
  await expect(ledger).toBeVisible()
  await expect(menu.getByRole('button', { name: '收益账本' })).toHaveAttribute('aria-current', 'page')
})

test('collapsed rail shows grouped flyouts, navigates directly and remains collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const primary = rail(page)
  const assistant = primary.getByRole('button', { name: '梦幻助手', exact: true })
  const components = primary.getByRole('button', { name: '组件库', exact: true })
  const collapsed = page.getByRole('button', { name: '展开侧栏' })
  const popup = primary.getByRole('navigation', { name: '梦幻助手', exact: true })
  await expect(assistant).not.toHaveAttribute('aria-expanded')
  await page.getByRole('button', { name: '收起侧栏' }).click()
  await expect(collapsed).toHaveAttribute('aria-expanded', 'false')
  await expect(assistant).toHaveAttribute('aria-expanded', 'false')

  await assistant.hover()
  await expect(assistant).toHaveAttribute('aria-expanded', 'true')
  await expect(popup.getByRole('list')).toHaveCount(5)
  const surface = primary.locator('.rail-flyout:popover-open')
  const title = surface.getByRole('heading', { name: '梦幻助手', exact: true })
  const scroller = surface.locator('.rail-flyout-scroll')
  const contrast = await surface.locator('.group-label').first().evaluate((label) => {
    function luminance(color: string) {
      return (color.match(/\d+/g) ?? []).slice(0, 3).map((channel) => {
        const value = Number(channel) / 255
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
    }
    const levels = [getComputedStyle(label).color, getComputedStyle(label.closest('[popover]')!).backgroundColor]
      .map(luminance)
    return (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05)
  })
  expect(contrast).toBeGreaterThanOrEqual(4.5)
  expect((await surface.boundingBox())?.height).toBeLessThanOrEqual(300)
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
  const tool = popup.getByRole('list', { name: '游戏工具' }).getByRole('button', { name: '捉鬼助手' })
  await tool.hover()
  await expect(tool).toBeVisible()
  await tool.click()
  const toolPanel = page.getByRole('region', { name: '捉鬼助手', exact: true })
  await expect(toolPanel.getByRole('heading')).toHaveText('捉鬼助手')
  await expect(toolPanel).toBeFocused()
  await expect(popup).toHaveCount(0)
  await expect(collapsed).toBeVisible()

  await assistant.hover()
  await expect(tool).toHaveAttribute('aria-current', 'page')
  await assistant.click()
  await expect(page.getByRole('region', { name: '总览', exact: true })).toBeFocused()
  await expect(popup).toHaveCount(0)
  await expect(collapsed).toBeVisible()

  await components.press('ArrowRight')
  const componentPopup = primary.getByRole('navigation', { name: '组件库', exact: true })
  await expect(componentPopup.getByRole('button', { name: 'AppShell', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(componentPopup).toHaveCount(0)
  await expect(components).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await componentPopup.getByRole('list', { name: '基础控件' }).getByRole('button', { name: 'Button', exact: true }).press('Enter')
  await expect(page.getByRole('region', { name: '组件库', exact: true }).getByRole('heading', { name: 'Button', exact: true })).toBeVisible()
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
  await expect(page.getByRole('heading', { name: '收益账本', exact: true })).toBeVisible()
})

test('collapsed rail skips brief pointer passes and fades a short flyout without blocking focus', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const primary = rail(page)
  const assistant = primary.getByRole('button', { name: '梦幻助手', exact: true })
  const settings = primary.getByRole('button', { name: '设置', exact: true })
  await page.getByRole('button', { name: '收起侧栏' }).click()
  const panelFor = async (button: typeof settings) => primary.locator(`[id="${await button.getAttribute('aria-controls')}"]`)
  const assistantPanel = await panelFor(assistant)
  const settingsPanel = await panelFor(settings)

  await assistantPanel.evaluate((panel) => {
    panel.addEventListener('beforetoggle', () => { panel.dataset.toggled = 'true' })
  })
  await settingsPanel.evaluate((panel) => {
    panel.addEventListener('transitionrun', (event) => {
      if (event.target === panel && event.propertyName === 'opacity') {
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
  await expect(settingsPanel.getByRole('button', { name: '外观' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
  await expect(settingsPanel).toHaveAttribute('inert')
  await expect(settingsPanel).toHaveCSS('pointer-events', 'none')
  await expect(settingsPanel).toHaveAttribute('data-fade', 'out')
  await expect(settingsPanel).toBeHidden()
})

test('narrow keyboard navigation reveals the loading state and content with reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  let releaseGallery = () => {}
  const galleryReady = new Promise<void>((resolve) => { releaseGallery = resolve })
  await page.route(/ComponentGallery-.*\.js$/, async (route) => {
    await galleryReady
    await route.continue()
  })

  try {
    await page.goto('/')
    await expect(page.locator('html')).toHaveCSS('scrollbar-width', 'none')
    await expect(page.getByRole('heading', { name: 'Aye' })).toBeVisible()
    expect(requested.filter((url) => /(?:ComponentGallery|LegacyDashboard|EarningsPage|LedgerPreview)-.*\.js$/.test(url))).toEqual([])
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab')
    await expect(rail(page).getByRole('button', { name: '组件库' })).toBeFocused()
    await page.keyboard.press('Enter')
    const gallery = page.getByRole('region', { name: '组件库', exact: true })
    const loading = gallery.getByRole('status').filter({ hasText: '正在加载页面' })
    await expect(gallery).toBeFocused()
    await expect(loading).toBeInViewport({ ratio: 1 })
    expect(await loading.locator('.loading-line').first().evaluate((line) => getComputedStyle(line, '::after').animationName))
      .toBe('none')
    releaseGallery()
    await expect(gallery.getByRole('heading', { name: 'AppShell' })).toBeInViewport({ ratio: 1 })
    await expect(gallery).toBeFocused()
  } finally {
    releaseGallery()
  }
})

test('a failed page chunk leaves navigation usable and shows a recovery message', async ({ page }) => {
  await page.route(/LegacyDashboard-.*\.js$/, (route) => route.fulfill({ status: 503 }))
  await page.goto('/')
  await rail(page).getByRole('button', { name: '原版首页' }).click()
  await expect(page.getByRole('alert')).toContainText('页面加载失败')
  await rail(page).getByRole('button', { name: '工作台' }).click()
  await expect(page.getByRole('heading', { name: 'Aye' })).toBeVisible()
  await rail(page).getByRole('button', { name: '组件库' }).click()
  await expect(page.getByRole('heading', { name: 'AppShell' })).toBeVisible()
})

test('the reusable modal traps focus, blocks implicit dismissal when locked and restores its opener', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await rail(page).getByRole('button', { name: '组件库' }).click()
  await page.getByRole('searchbox', { name: '搜索组件' }).fill('Dialog')
  await page.getByRole('navigation', { name: '组件分类' }).getByRole('button', { name: 'Dialog', exact: true }).click()
  const trigger = page.getByRole('button', { name: '打开示例弹窗' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '编辑示例' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('switch', { name: '阻止意外关闭' }).check()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeDisabled()
  await page.mouse.click(8, 8)
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => document.activeElement?.closest('dialog')?.open ?? false)).toBe(true)
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})
