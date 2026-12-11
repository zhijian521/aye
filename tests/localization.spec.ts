import { expect, test, type Page } from '@playwright/test'

const storageKey = 'aye.settings.language'
const root = (page: Page) => page.locator('html')
const rail = (page: Page) => page.getByRole('navigation', { name: /^(一级导航|Main navigation)$/ })
const languageOptions = (page: Page) => page.getByRole('radiogroup', { name: /^(界面语言|Interface language)$/ })
const readPreference = (page: Page) => page.evaluate(key => localStorage.getItem(key), storageKey)

async function openSettings(page: Page, name: '设置' | 'Settings' = '设置') {
  await rail(page).getByRole('button', { name, exact: true }).click()
  await expect(languageOptions(page)).toBeVisible()
}

async function readSystemFromPage(page: Page, languages: string[]) {
  await page.evaluate(values => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => values })
    window.dispatchEvent(new Event('languagechange'))
  }, languages)
}

test('changes language by keyboard in place, persists it and keeps English usable with the desktop CSP', async ({ page, context }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1,
      invoke: async (command: string) => command === 'plugin:event|listen' ? 1 : false,
    } })
  })
  await page.route('/', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: {
      ...response.headers(),
      'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ipc: http://ipc.localhost",
    } })
  })
  const englishRequests: string[] = []
  page.on('request', request => { if (/\/en-US-[^/]+\.js$/.test(request.url())) englishRequests.push(request.url()) })

  await page.goto('/')
  await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
  await expect(page.getByRole('heading', { name: 'Aye', exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: '窗口控制' }).getByRole('button', { name: '最大化' })).toBeVisible()
  await openSettings(page)
  expect(englishRequests).toHaveLength(0)
  expect(await readPreference(page)).toBeNull()
  const general = await page.getByRole('navigation', { name: '设置二级导航' }).getByRole('button', { name: '通用' }).elementHandle()
  const english = languageOptions(page).getByRole('radio', { name: 'English' })
  const chinese = languageOptions(page).getByRole('radio', { name: '简体中文' })
  await expect(chinese).toBeChecked()
  await chinese.press('ArrowRight')
  await expect(root(page)).toHaveAttribute('lang', 'en-US')
  expect(englishRequests).toHaveLength(1)
  await expect(english).toBeChecked()
  await expect(english).toBeFocused()
  expect(await readPreference(page)).toBe('en-US')
  expect(await general.evaluate(element => element.isConnected && element.textContent?.trim())).toBe('General')
  await expect(page.getByRole('heading', { name: 'General settings', exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Window controls' }).getByRole('button', { name: 'Maximize' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => Math.round(document.documentElement.getBoundingClientRect().width))).toBe(700)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  const width = await languageOptions(page).evaluate(el => ({ panel: el.clientWidth, content: el.scrollWidth }))
  expect(width.content).toBeLessThanOrEqual(width.panel + 1)

  await context.setOffline(true)
  await english.press('ArrowLeft')
  await expect(chinese).toBeChecked()
  await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
  await chinese.press('ArrowRight')
  await expect(root(page)).toHaveAttribute('lang', 'en-US')
  await expect(english).toBeFocused()
  expect(englishRequests).toHaveLength(1)
  await context.setOffline(false)

  await page.reload()
  await expect(root(page)).toHaveAttribute('lang', 'en-US')
  const home = page.getByRole('region', { name: 'Home', exact: true })
  const nav = page.getByRole('navigation', { name: 'Workbench navigation' })
  await expect(nav.getByRole('button', { name: 'Calendar', exact: true })).toBeVisible()
  await expect(nav.getByRole('button', { name: 'Notes', exact: true })).toBeVisible()
  await expect(home.getByRole('searchbox', { name: 'Search the web or enter a URL' })).toBeVisible()
  await expect(home.getByRole('heading', { name: 'Today’s tasks' })).toBeVisible()
  await expect(home.getByRole('button', { name: 'Add task', exact: true })).toBeVisible()
  await expect(home.getByRole('heading', { name: 'Recent notes' })).toBeVisible()
  await expect(home.getByRole('heading', { name: 'Shortcuts' })).toBeVisible()
  await home.getByRole('button', { name: 'Add bookmark' }).click()
  const add = page.getByRole('dialog', { name: 'Add bookmark' })
  await expect(add.getByRole('button', { name: 'Close dialog' })).toBeVisible()
  await add.getByRole('textbox', { name: 'Bookmark title' }).press('Escape')
  await expect(add).toBeHidden()
  await openSettings(page, 'Settings')
  await english.press('ArrowLeft')
  await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
  expect(await readPreference(page)).toBe('zh-CN')
})

test('follows supported system languages without reloading or remounting grouped navigation', async ({ page }) => {
  await page.addInitScript(({ key }) => {
    localStorage.setItem(key, 'system')
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['fr-FR', 'en-GB'] })
  }, { key: storageKey })
  await page.goto('/')
  await expect(root(page)).toHaveAttribute('lang', 'en-US')
  const notes = page.getByRole('navigation', { name: 'Workbench navigation' }).getByRole('button', { name: 'Notes' })
  await notes.focus()
  const node = await notes.elementHandle()
  await readSystemFromPage(page, ['zh-Hans-CN', 'en-GB'])
  await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
  expect(await node.evaluate(el => el.isConnected && el === document.activeElement)).toBe(true)
  expect(await node.evaluate(el => el.textContent?.trim())).toBe('笔记文档')
  await openSettings(page)
  await expect(languageOptions(page).getByRole('radio', { name: '跟随系统' })).toBeChecked()
  await readSystemFromPage(page, ['fr-FR'])
  await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
  await readSystemFromPage(page, ['en-CA'])
  await expect(root(page)).toHaveAttribute('lang', 'en-US')
  expect(await readPreference(page)).toBe('system')
})

test('falls back for an unknown preference or when the language chunk cannot load', async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, 'it-IT'), storageKey)
  await page.route(/\/en-US-[^/]+\.js$/, route => route.abort())
  await page.goto('/')
  await openSettings(page)
  await expect(languageOptions(page).getByRole('radio', { name: '简体中文' })).toBeChecked()
  await languageOptions(page).getByText('English', { exact: true }).click()
  await expect(page.getByText('未能加载语言包。请重新打开应用后再试。')).toBeVisible()
  await expect(root(page)).toHaveAttribute('lang', 'zh-CN')
  await expect(languageOptions(page).getByRole('radio', { name: '简体中文' })).toBeChecked()
  expect(await readPreference(page)).toBe('it-IT')
})
