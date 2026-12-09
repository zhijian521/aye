import { randomUUID } from 'node:crypto'
import { expect, test, type Page, type BrowserContext } from '@playwright/test'

import type { Bookmark, BookmarkChange } from '../src/contracts/bookmarks'

const home = (page: Page) => page.getByRole('region', { name: '首页', exact: true })
const navigation = (page: Page) => page.getByRole('navigation', { name: '工作台二级导航' })
const bookmarks = (page: Page) => home(page).getByRole('region', { name: '我的书签' })

test('home and the agenda agree on today, with working capture and completion focus', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' })
  await page.clock.setFixedTime(new Date(2026, 11, 9, 12))
  await page.goto('/')
  const search = home(page).getByRole('searchbox')
  await search.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(search).toBeFocused()
  await expect(search.locator('..')).toHaveCSS('outline-style', 'solid')
  const tasks = home(page).getByRole('region', { name: '今天待办' })
  const headingTop = await tasks.getByRole('heading').evaluate(heading => heading.getBoundingClientRect().top + scrollY)
  expect(headingTop).toBeLessThan(600)
  await tasks.getByRole('button', { name: '新增待办' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '新增待办' })
  const title = dialog.getByRole('textbox', { name: '今天的任务标题' })
  await expect(title).toBeFocused()
  await dialog.getByLabel('计划处理日', { exact: true }).fill('2026-12-10')
  await title.fill('明天计划但今天截止')
  await title.press('Enter')
  const agenda = page.getByRole('region', { name: '待办清单', exact: true })
  await expect(agenda.getByRole('button', { name: '新增待办', exact: true })).toBeFocused()
  await expect(agenda.getByRole('button', { name: '明天计划但今天截止', exact: true })).toBeVisible()
  await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
  await expect(tasks.getByText('待办', { exact: true })).toBeVisible()
  await tasks.getByRole('checkbox', { name: '明天计划但今天截止' }).press('Space')
  await expect(tasks.getByRole('checkbox')).toHaveCount(0)
  await expect(tasks.getByRole('button', { name: '查看全部' })).toBeFocused()
  await page.clock.setFixedTime(new Date(2026, 11, 10, 12))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(home(page).locator('.daily-line')).toContainText('12月10日')
  await tasks.getByRole('button', { name: '查看全部' }).press('Enter')
  await expect(agenda.getByText('今天暂无待办')).toBeVisible()
})

test('home refreshes recent note titles edited in another window', async ({ page, context }) => {
  await page.goto('/')
  await navigation(page).getByRole('button', { name: '笔记文档' }).press('Enter')
  await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档' }).press('Enter')
  await expect(page.getByRole('heading', { name: '无标题', exact: true })).toBeVisible()
  await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
  const recent = home(page).getByRole('region', { name: '最近编辑的笔记' })
  await expect(recent.getByRole('button', { name: /^无标题/ })).toBeVisible()
  const other = await context.newPage()
  await other.goto('/')
  await navigation(other).getByRole('button', { name: '笔记文档' }).press('Enter')
  await other.getByRole('button', { name: '重命名文档' }).press('Enter')
  const form = other.getByRole('dialog', { name: '重命名', exact: true })
  await form.getByRole('textbox', { name: '名称' }).fill('另一窗口的标题')
  await form.getByRole('button', { name: '确认' }).press('Enter')
  await recent.getByRole('button', { name: /^另一窗口的标题/ }).press('Enter')
  await expect(page.getByRole('heading', { name: '另一窗口的标题', exact: true })).toBeVisible()
})

const settings = (page: Page) => page.getByRole('region', { name: '书签', exact: true })
const goHome = (page: Page) => page.getByRole('button', { name: '工作台', exact: true }).press('Enter')

async function addBookmark(page: Page, title: string) {
  const opener = settings(page).getByRole('button', { name: '添加书签' })
  await opener.press('Enter')
  const dialog = page.getByRole('dialog', { name: '添加书签' })
  const name = dialog.getByRole('textbox', { name: '书签名称' })
  await expect(dialog).toBeVisible()
  await expect(name).toBeFocused()
  await name.fill(title)
  await dialog.getByRole('textbox', { name: '书签网址' }).fill('https://example.com/')
  await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(name).toBeHidden()
  await expect(opener).toBeFocused()
}

async function signIn(page: Page, username: string) {
  await page.getByRole('button', { name: '账号登录' }).click()
  const dialog = page.getByRole('dialog', { name: 'Aye App' })
  await dialog.getByLabel('用户名', { exact: true }).fill(username)
  await dialog.getByLabel('密码', { exact: true }).fill('integration-test-only')
  await dialog.getByRole('button', { name: '登录工作台' }).click()
  await expect(dialog).toBeHidden()
}

test('bookmark settings flatten imports and share the scrollable, sortable home grid', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let iconRequests = 0
  await page.route('**/api/v1/bookmark-icon?*', route => {
    iconRequests++
    expect(new URL(route.request().url()).searchParams.get('host')).toBe('example.com')
    expect(route.request().headers().authorization).toBeUndefined()
    return route.fulfill({ json: { icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==' } })
  })
  await page.goto('/')
  await bookmarks(page).getByRole('button', { name: '书签设置' }).press('Enter')
  const panel = settings(page)
  const html = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1><TITLE>Bookmarks</TITLE>',
    '<DL><p><DT><H3>书签栏</H3><DL><p><DT><H3>资料</H3><DL><p><DT><H3>开发</H3><DL><p>',
    ...Array.from({ length: 23 }, (_, i) => `<DT><A HREF="https://example.com/guide/${i + 1}">指南 ${i + 1}</A>`),
    '<DT><A HREF="chrome://settings/">浏览器设置</A></DL><p></DL><p></DL><p></DL><p>',
  ].join('\n')
  async function importHtml() {
    await panel.getByRole('button', { name: '导入 HTML' }).press('Enter')
    const dialog = page.getByRole('dialog', { name: '导入 HTML 书签' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('HTML 书签文件').setInputFiles({
      name: 'bookmarks.html', mimeType: 'text/html', buffer: Buffer.from(html),
    })
    await dialog.getByRole('button', { name: '导入书签', exact: true }).press('Enter')
  }
  await importHtml()
  await expect(panel.getByText('已导入 23 条书签，已跳过 1 条不支持的书签。')).toBeVisible()
  await expect(panel.getByRole('listitem')).toHaveCount(23)
  await expect(panel.getByText('开发', { exact: true })).toHaveCount(0)
  const firstTile = panel.getByRole('listitem').first()
  await expect(firstTile).toBeVisible()
  await firstTile.scrollIntoViewIfNeeded()

  await expect(firstTile.locator('.bookmark-mark img')).toBeVisible()
  expect((await firstTile.boundingBox())!.width).toBeLessThan(260)
  const settingsScrollMetrics = await panel.getByRole('list').evaluate(el => ({
    overflows: el.scrollHeight > el.clientHeight,
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
  }))
  expect(settingsScrollMetrics.overflows).toBe(true)
  expect(settingsScrollMetrics.scrollbarWidth).toBe('none')
  await importHtml()
  await expect(panel.getByText('已导入 0 条书签，已跳过 23 条重复书签，已跳过 1 条不支持的书签。')).toBeVisible()
  await panel.getByRole('button', { name: '编辑书签：指南 1', exact: true }).press('Enter')
  const editDialog = page.getByRole('dialog', { name: '编辑书签' })
  await expect(editDialog).toBeVisible()
  await editDialog.getByRole('textbox', { name: '书签名称' }).fill('新名称')
  await editDialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(panel.getByText('新名称', { exact: true })).toBeVisible()
  await goHome(page)
  const list = bookmarks(page).getByRole('list', { name: '书签列表' })
  await expect(list.getByRole('listitem')).toHaveCount(23)
  await list.scrollIntoViewIfNeeded()
  await expect(list.locator('img').first()).toBeVisible()
  const scrollMetrics = await list.evaluate(el => ({
    overflows: el.scrollHeight > el.clientHeight,
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
    bottomGap: el.parentElement!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
  }))
  expect(scrollMetrics.overflows).toBe(true)
  expect(scrollMetrics.scrollbarWidth).toBe('none')
  expect(scrollMetrics.bottomGap).toBeLessThan(24)
  const first = list.getByRole('button', { name: '新名称', exact: true })
  const second = list.getByRole('button', { name: '指南 2', exact: true })
  await first.scrollIntoViewIfNeeded()
  const a = (await first.boundingBox())!
  const b = (await second.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(list.getByRole('button').first()).toHaveText('指南 2')
  await page.reload()
  await expect(list.getByRole('button').first()).toHaveText('指南 2')
  await expect(list.locator('img').first()).toBeVisible()
  expect(iconRequests).toBe(1)
  await bookmarks(page).getByRole('button', { name: '书签设置' }).press('Enter')
  const handles = panel.getByRole('button', { name: /^排序：/ })
  await expect(handles.first()).toHaveAccessibleName('排序：指南 2')
  await handles.first().press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(handles.first()).toHaveAccessibleName('排序：新名称')
})

test('bookmarks migrate once, sync on another device, replay after reconnect, and stay account scoped', async ({ page, browser }) => {
  const remote = new Map<string, Map<string, Bookmark>>()
  const nested: Bookmark = {
    id: randomUUID(), title: '跨设备目录书签', url: 'https://example.com/nested', folderPath: ['工具', '参考'],
  }
  remote.set('a', new Map([[nested.id, nested]]))
  const second = await browser.newContext()
  async function mock(context: BrowserContext) {
    await context.route('**/api/v1/login', route => {
      const { username } = route.request().postDataJSON() as { username: string }
      return route.fulfill({ json: {
        token: username[0].repeat(43), user: { id: username, username, nickname: username, role: 'member' },
      } })
    })
    await context.route('**/api/v1/project-todos', route => route.fulfill({ json: { revision: 0, projects: [] } }))
    await context.route('**/api/v1/habits**', route => route.fulfill({ status: 404, json: { error: '旧习惯接口' } }))
    await context.route('**/api/v1/bookmarks', route => {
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
            const ordered = [...list.values()].filter(item => item.id !== moved.id)
            const target = change.beforeId === null ? ordered.length : ordered.findIndex(item => item.id === change.beforeId)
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
    await page.addInitScript(({ id }) => {
      if (!localStorage.getItem('aye.workbench.bookmarks')) {
        localStorage.setItem('aye.workbench.bookmarks', JSON.stringify([{ id, title: '旧书签', url: 'https://example.com/old' }]))
      }
    }, { id: randomUUID() })
    await page.goto('/')
    const original = bookmarks(page).getByRole('button', { name: '旧书签', exact: true })
    await expect(original).toBeVisible()
    await signIn(page, 'alice')
    await expect.poll(() => remote.get('a')?.size).toBe(2)
    await expect(page.locator('.workspace-sync-text')).toHaveText('已同步')
    await expect(bookmarks(page).getByText('正在同步', { exact: true })).toHaveCount(0)

    const other = await second.newPage()
    await other.goto('/')
    await signIn(other, 'alice')
    await expect(bookmarks(other).getByRole('button', { name: '旧书签', exact: true })).toBeVisible()
    await expect(bookmarks(other).getByRole('button', { name: '跨设备目录书签', exact: true })).toBeVisible()
    await page.route('**/api/v1/bookmarks', route => route.abort())
    await bookmarks(page).getByRole('button', { name: '书签设置' }).press('Enter')
    await addBookmark(page, '离线新增')
    const sort = settings(page).getByRole('button', { name: '排序：离线新增' })
    await sort.press('Space')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Space')
    await expect(settings(page).getByRole('button', { name: /^排序：/ }).first()).toHaveAccessibleName('排序：离线新增')
    await settings(page).getByRole('button', { name: '删除书签：旧书签' }).press('Enter')
    await expect(settings(page).getByText('旧书签', { exact: true })).toBeHidden()
    await expect(settings(page).getByRole('button', { name: '添加书签' })).toBeFocused()
    await expect(settings(page).getByText('书签暂未同步，重连后会重试。')).toBeVisible()
    await goHome(page)
    await expect(original).toBeHidden()
    await expect(page.locator('.workspace-sync-text')).toHaveText('书签未同步')
    await page.unroute('**/api/v1/bookmarks')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => [...(remote.get('a')?.values() ?? [])].map(item => item.title)).toEqual(['离线新增', '跨设备目录书签'])
    await expect(page.locator('.workspace-sync-text')).toHaveText('已同步')
    await other.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(bookmarks(other).getByRole('button', { name: '离线新增', exact: true })).toBeVisible()
    await expect(bookmarks(other).getByRole('list').getByRole('button').first()).toHaveText('离线新增')
    await expect(bookmarks(other).getByRole('button', { name: '旧书签', exact: true })).toBeHidden()

    await page.reload()
    await expect(bookmarks(page).getByText('暂无书签')).toBeVisible()
    await signIn(page, 'bob')
    await expect.poll(() => remote.get('b')?.size).toBe(0)
    await expect(bookmarks(page).getByRole('button', { name: '离线新增', exact: true })).toBeHidden()
  } finally {
    await second.close()
  }
})
