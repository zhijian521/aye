import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

function rail(page: Page) {
  return page.getByRole('navigation', { name: '一级导航', exact: true })
}

test('all four entries show their content and keep rail, sidebar and home shortcuts in sync', async ({ page }) => {
  const primary = rail(page)
  await page.goto('/')
  const home = page.getByRole('region', { name: '首页', exact: true })
  const shortcuts = home.getByRole('region', { name: '快捷入口' })
  await expect(home.getByRole('heading', { name: 'Aye' })).toBeVisible()
  await expect(primary.getByRole('button')).toHaveCount(4)
  await expect(primary.getByRole('button').nth(0)).toHaveAccessibleName('工作台')
  await expect(primary.getByRole('button').nth(1)).toHaveAccessibleName('原版首页')
  await expect(primary.getByRole('button').nth(2)).toHaveAccessibleName('组件库')
  await expect(primary.getByRole('button').nth(3)).toHaveAccessibleName('设置')
  await expect(primary.getByRole('button', { name: '工作台' })).toHaveAttribute('aria-current', 'location')
  await expect(page.getByRole('navigation', { name: '工作台二级导航' }).getByRole('button', { name: '首页' }))
    .toHaveAttribute('aria-current', 'page')
  await expect(shortcuts.getByRole('button')).toHaveText(['组件库', '原版首页', '设置'])

  await shortcuts.getByRole('button', { name: '原版首页' }).click()
  await expect(primary.getByRole('button', { name: '原版首页' })).toHaveAttribute('aria-current', 'location')
  const legacy = page.getByRole('region', { name: '原版首页', exact: true })
  await expect(legacy.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('button', { name: 'Library' }).click()
  await expect(legacy.getByRole('heading', { name: 'Library' })).toBeVisible()
  await expect(legacy).toBeFocused()

  await primary.getByRole('button', { name: '组件库' }).click()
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
  await expect(settings.getByRole('heading', { name: '外观设置' })).toBeVisible()
  const sidebarPreference = settings.getByRole('switch', { name: '展开二级侧栏' })
  await sidebarPreference.uncheck()
  await expect(page.getByRole('navigation', { name: '设置二级导航' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '展开侧栏' })).toHaveAttribute('aria-expanded', 'false')
  await primary.getByRole('button', { name: '设置' }).click()
  await expect(sidebarPreference).toBeChecked()
  await expect(page.getByRole('navigation', { name: '设置二级导航' }).getByRole('button', { name: '外观' }))
    .toHaveAttribute('aria-current', 'page')

  await primary.getByRole('button', { name: '原版首页' }).click()
  await expect(legacy.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
  await primary.getByRole('button', { name: '组件库' }).click()
  await expect(gallery.getByRole('heading', { name: 'Button', exact: true })).toBeVisible()
  await primary.getByRole('button', { name: '工作台' }).click()
  await expect(home).toBeFocused()
  await expect(home.getByRole('heading', { name: 'Aye' })).toBeVisible()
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
    await expect(page.getByRole('heading', { name: 'Aye' })).toBeVisible()
    expect(requested.filter((url) => /(?:ComponentGallery|LegacyDashboard)-.*\.js$/.test(url))).toEqual([])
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
