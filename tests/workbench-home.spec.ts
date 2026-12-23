import { createHash, randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page, type BrowserContext } from '@playwright/test'
import { compactViewport, minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { useDesktopShell } from './fixtures/workbench'

import type { Bookmark, BookmarkChange } from '../src/contracts/bookmarks'
import type { ProjectBoard, ProjectTask } from '../src/contracts/project-todos'

const home = (page: Page) => page.getByRole('region', { name: '首页', exact: true })
const navigation = (page: Page) => page.getByRole('navigation', { name: '工作台二级导航' })
const bookmarks = (page: Page) => home(page).getByRole('region', { name: '我的书签' })

async function dropTileWithoutRebound(page: Page, tile: Locator, axis: 'x' | 'y') {
  const recording = await tile.evaluateHandle((element, positionAxis) => {
    const positions: number[] = []
    let frame = 0
    const sample = () => {
      positions.push(element.getBoundingClientRect()[positionAxis])
      frame = requestAnimationFrame(sample)
    }
    element.ownerDocument.addEventListener('pointerup', sample, { capture: true, once: true })
    return { stop() { cancelAnimationFrame(frame); return positions } }
  }, axis)
  try {
    await page.mouse.up()
    await expect(tile.locator('..')).not.toHaveAttribute('data-dnd-dragging', /.*/)
    await expect(tile.locator('..').locator('..').locator('[data-dnd-placeholder]')).toHaveCount(0)
    const positions = await recording.evaluate(recording => recording.stop())
    const settled = (await tile.boundingBox())![axis]
    expect(positions.length).toBeGreaterThan(0)
    expect(Math.min(...positions)).toBeGreaterThanOrEqual(Math.min(positions[0], settled) - 2)
    expect(Math.max(...positions)).toBeLessThanOrEqual(Math.max(positions[0], settled) + 2)
  } finally {
    await recording.dispose()
  }
}

test('home cards use compact icon actions and distribute quick links across wide cards', { tag: ['@home', '@home.composer', '@home.shortcuts'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')

  const dashboard = home(page)
  const cardHeadings = dashboard.locator('.dashboard-card > .card-heading h2')
  await expect(cardHeadings).toHaveCount(4)
  expect(await cardHeadings.evaluateAll(headings => headings.map(heading => getComputedStyle(heading).fontWeight)))
    .toEqual(['400', '400', '400', '400'])
  const dashboardBox = await dashboard.locator('.workbench-dashboard').boundingBox()
  expect(dashboardBox).not.toBeNull()
  expect(dashboardBox!.width).toBeLessThanOrEqual(1440)
  const contentBox = await dashboard.locator('..').boundingBox()
  expect(contentBox).not.toBeNull()
  expect(Math.abs(dashboardBox!.x + dashboardBox!.width / 2 - (contentBox!.x + contentBox!.width / 2))).toBeLessThanOrEqual(1)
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
    search.boundingBox(), searchAction.boundingBox(), dashboard.locator('.dashboard-grid').boundingBox(),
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
  await expect(bookmarks(page).getByRole('button', { name: '添加书签' })).toBeVisible()
  await expect(dashboard.getByText(/项待处理|条书签/)).toHaveCount(0)

  const shortcuts = dashboard.getByRole('list', { name: '快捷入口' })
  const columnCount = await shortcuts.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)
  expect(columnCount).toBeGreaterThan(1)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(search).toHaveCSS('width', '720px')
  expect((await search.boundingBox())!.height).toBeGreaterThan(90)
})

for (const desktop of [true, false]) {
  test(`home cards stay at the bottom and expand the shelf on tall ${desktop ? 'desktop' : 'browser'} windows`,
    { tag: ['@home', '@home.shortcuts', '@bookmarks', '@home.composer'] }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    if (desktop) await useDesktopShell(page)
    await page.goto('/')
    await page.evaluate(items => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('aye.bookmarks', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('lists')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction('lists', 'readwrite')
        tx.objectStore('lists').put({ bookmarks: items, pending: [] }, 'guest')
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => { db.close(); reject(tx.error) }
      }
    }), Array.from({ length: 72 }, (_, index) => ({ id: randomUUID(), title: `书签 ${index}`, url: `https://example.org/${index}` })))
    await page.route('**/api/v1/bookmark-icon?*', route => route.abort())
    await page.goto('/')
    const dashboard = home(page)
    const list = bookmarks(page).locator('.bookmark-list')
    await expect(list.locator('li')).toHaveCount(72)
    const shortcuts = dashboard.locator('.compact-list')
    const order = await shortcuts.locator('li').allTextContents()
    expect(order).toHaveLength(4)
    const tileColors = await dashboard.locator('.shelf .site-icon, .shelf .item-mark')
      .evaluateAll(tiles => tiles.map(tile => getComputedStyle(tile).backgroundColor))
    expect(tileColors).toHaveLength(72 + order.length)
    expect(new Set(tileColors).size).toBe(1)
    const input = dashboard.getByRole('searchbox')
    await input.fill('保留搜索内容')
    await input.blur()
    for (const viewport of [minimumViewport, compactViewport, { ...compactViewport, height: 860 },
      standardViewport, { width: 1920, height: 1080 }, minimumViewport]) {
      await page.setViewportSize(viewport)
      const tall = viewport.height >= 860
      const shelf = dashboard.locator('.shelf')
      await expect(shelf).toBeInViewport({ ratio: 0.99 })
      const bounds = await dashboard.locator('.workbench-dashboard').evaluate(element => {
        const box = (selector: string) => element.querySelector(selector)!.getBoundingClientRect()
        return {
          bottom: element.getBoundingClientRect().bottom - parseFloat(getComputedStyle(element).paddingBottom) - box('.shelf').bottom,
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
        const rows = await region.evaluate(element => {
          const { top, bottom } = element.getBoundingClientRect()
          const items = Array.from(element.children, item => item.getBoundingClientRect())
          const visible = items.filter(item => item.top < bottom && item.bottom > top)
          return new Set(visible.map(item => item.top)).size
        })
        expect(rows).toBe(region === list ? (tall ? 3 : 2) : (tall ? 2 : 1))
      }
      await expect(shortcuts.locator('li')).toHaveText(order)
      await expect(input).toHaveValue('保留搜索内容')
    }
    const last = list.getByRole('button').last()
    await last.focus()
    await expect(last).toBeInViewport()
    await expect(last).toBeFocused()
  })
}

test('home engine icons share the picker hit area beside square mode buttons', { tag: ['@home', '@home.composer'] }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const bar = home(page).locator('.home-composer')
  const modes = bar.getByRole('group', { name: '输入方式' }).getByRole('button')
  await expect(modes).toHaveCount(3)
  for (const viewport of [{ width: 1440, height: 900 }, minimumViewport]) {
    await page.setViewportSize(viewport)
    const sizes = await modes.evaluateAll(buttons => buttons.map(button => {
      const { width, height } = button.getBoundingClientRect()
      return { width, height, radius: parseFloat(getComputedStyle(button).borderRadius) }
    }))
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
    expect(await picker.evaluate(select => select.matches(':hover'))).toBe(true)
  }
  expect(icons.size).toBe(3)
  await page.mouse.down()
  await page.mouse.up()
  await expect(bar.locator('select:open')).toBeVisible()
  await page.keyboard.press('Escape')
  await picker.selectOption('local')
  await expect(icon).toHaveCount(0)
  await expect(bar.locator('.local-icon')).toBeVisible()
})

test('home modes are icon-only and keep the input and local search without a network', { tag: ['@home', '@home-tasks', '@home.composer'] }, async ({ page }) => {
  await page.goto('/')
  const bar = home(page).locator('.home-composer')
  const modes = bar.getByRole('group', { name: '输入方式' })
  await expect(modes.getByRole('button')).toHaveText(['', '', ''])
  await expect(modes.locator('svg')).toHaveCount(3)
  await bar.getByRole('searchbox').press('Tab')
  const searchMode = modes.getByRole('button', { name: '搜索', exact: true })
  await expect(searchMode).toBeFocused()
  expect(await searchMode.evaluate(button => getComputedStyle(button, '::after').content)).toContain('搜索')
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
  await home(page).getByRole('button', { name: '新增待办' }).click()
  const title = page.getByRole('textbox', { name: '今天的任务标题' })
  await title.fill('设计首页待办')
  await title.press('Enter')
  await expect(title).toBeHidden()
  await expect(home(page).getByRole('checkbox', { name: '设计首页待办' })).toBeVisible()
  await bar.getByRole('searchbox').fill('首页待办')
  await expect(bar.getByRole('option', { name: /设计首页待办/ })).toBeVisible()
  await bar.getByRole('searchbox').press('Enter')
  await expect(page.getByRole('dialog').locator('textarea').first()).toHaveValue('设计首页待办')
  await page.keyboard.press('Escape')
})

test('home shortcut cards show selection order in a grid and restore focus when saved', { tag: ['@home', '@home.shortcuts'] }, async ({ page }) => {
  await page.goto('/')
  const opener = home(page).getByRole('button', { name: '编辑快捷入口' })
  await opener.click()
  const edit = page.getByRole('dialog', { name: '编辑快捷入口' })
  const cards = edit.locator('.shortcut-option')
  await expect(cards).toHaveCount(18)
  await expect(cards.locator('.shortcut-option-order')).toHaveText(['1', '2', '3', '4'])
  const rows = await cards.evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
  expect(rows.slice(0, 3)).toEqual([rows[0], rows[0], rows[0]])
  expect(rows[3]).toBeGreaterThan(rows[0])
  const option = (name: string) => edit.getByRole('checkbox', { name, exact: true })
  for (const name of ['笔记文档', '待办清单', '角色档案', '养成目标']) await option(name).press('Space')
  await expect(edit.locator('output')).toHaveText('8 / 8')
  await expect(option('活动日历')).toBeDisabled()
  await option('养成目标').press('Space')
  await expect(option('活动日历')).toBeEnabled()
  await option('活动日历').press('Space')
  await expect(cards.locator('.shortcut-option-order')).toHaveText(['1', '2', '3', '4', '6', '5', '7', '8'])
  await edit.getByRole('button', { name: '保存' }).click()
  await expect(opener).toBeFocused()
  await page.setViewportSize(minimumViewport)
  await page.reload()
  const shortcuts = home(page).getByRole('region', { name: '快捷入口' })
  const items = shortcuts.getByRole('listitem')
  await expect(items).toHaveCount(8)
  await expect(items.nth(4)).toHaveText('笔记文档')
  await expect(items.nth(5)).toHaveText('待办清单')
  const calendar = shortcuts.getByRole('button', { name: '快捷打开活动日历' })
  await expect(calendar).toBeInViewport({ ratio: 1 })
  await calendar.focus()
  await expect(page.getByRole('tooltip')).toHaveText('活动日历')
  await calendar.press('Enter')
  await expect(page.getByRole('region', { name: '活动日历', exact: true })).toBeVisible()
})

test('home shortcut drag, cancel and keyboard reorder preserve grid, focus and saved order without opening a page',
  { tag: ['@home', '@home.shortcuts'] }, async ({ page }) => {
  await page.setViewportSize(standardViewport)
  await page.goto('/')
  const list = home(page).getByRole('list', { name: '快捷入口' })
  const buttons = list.getByRole('button')
  const calendar = list.getByRole('button', { name: '快捷打开日历' })
  const initial = ['日历', '梦幻助手', 'Agent', '设置']
  const moved = ['梦幻助手', '日历', 'Agent', '设置']
  await expect(buttons).toHaveText(initial)
  const mark = calendar.locator('.tile-face')
  const calendarColor = await mark.evaluate(el => getComputedStyle(el).color)
  const idleShadow = await mark.evaluate(el => getComputedStyle(el).boxShadow)
  await calendar.hover()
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
  await dropTileWithoutRebound(page, calendar, 'x')
  await expect(buttons).toHaveText(moved)
  await expect(mark).toHaveCSS('color', calendarColor)
  await page.reload()
  await expect(buttons).toHaveText(moved)
  await expect(mark).toHaveCSS('color', calendarColor)
  await home(page).getByRole('button', { name: '编辑快捷入口' }).click()
  const edit = page.getByRole('dialog', { name: '编辑快捷入口' })
  await expect(edit.locator('.shortcut-option-order')).toHaveText(['2', '1', '3', '4'])
  await page.keyboard.press('Escape')
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await calendar.press('Space')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Escape')
  await expect(list.locator('[data-dnd-placeholder]')).toHaveCount(0)
  await expect(buttons).toHaveText(moved)
  await expect(calendar).toBeFocused()
  await calendar.press('Space')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Space')
  await expect(buttons).toHaveText(initial)
  await expect(calendar).toBeFocused()
  await expect(mark).toHaveCSS('transform', 'none')
  await page.reload()
  await expect(buttons).toHaveText(initial)
  await calendar.hover()
  await page.mouse.down()
  await expect(list.locator('[data-dnd-dragging]')).toHaveCount(1)
  await page.mouse.up()
  await expect(list.locator('[data-dnd-placeholder]')).toHaveCount(0)
  await expect(buttons).toHaveText(initial)
  await list.getByRole('button', { name: '快捷打开设置' }).click()
  await expect(page.getByRole('heading', { name: '通用设置', exact: true })).toBeVisible()
})

test('desktop home shortcuts open the selected Agent workspace', { tag: ['@home', '@home.shortcuts'] }, async ({ page }) => {
  await useDesktopShell(page)
  await page.setViewportSize(minimumViewport)
  await page.goto('/')
  await home(page).getByRole('button', { name: '编辑快捷入口' }).click()
  const edit = page.getByRole('dialog', { name: '编辑快捷入口' })
  await expect(edit.getByRole('checkbox')).toHaveCount(21)
  await edit.getByRole('checkbox', { name: '工程开发' }).press('Space')
  const save = edit.getByRole('button', { name: '保存' })
  await expect(save).toBeInViewport({ ratio: 1 })
  await save.click()
  await home(page).getByRole('button', { name: '快捷打开工程开发' }).click()
  await expect(page.getByRole('region', { name: '工程开发', exact: true })).toBeVisible()
})

test('home suggestions find notes and bookmarks and honor keyboard selection', { tag: ['@home', '@home-notes', '@bookmarks', '@home.composer'] }, async ({ page, context }) => {
  const url = 'https://example.com/'
  await context.route(url, route => route.fulfill({ body: 'bookmark' }))
  await page.route('**/api/v1/bookmark-icon?*', route => route.abort())
  await page.goto('/')
  await addBookmark(page, '无标题参考')
  await expect(bookmarks(page).locator('.initial')).toHaveAttribute('data-initial', '无')
  await navigation(page).getByRole('button', { name: '笔记文档' }).click()
  await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档' }).click()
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
})

test('home search uses the selected provider and keeps the preference after reload', { tag: ['@home', '@settings', '@home.composer', '@settings.search'] }, async ({ page, context }) => {
  const destination = 'https://duckduckgo.com/?q=notes%20and%20tasks'
  await context.route('https://duckduckgo.com/**', route => route.fulfill({ body: 'Search result' }))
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
})

test('home and the agenda agree on today, with working capture and completion focus', { tag: ['@home', '@home-tasks', '@todo-agenda'] }, async ({ page }) => {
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
  const addTask = tasks.getByRole('button', { name: '新增待办', exact: true })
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
  const title = dialog.getByRole('textbox', { name: '今天的任务标题' })
  await expect(title).toBeFocused()
  await expect(dialog.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-09')
  await title.fill('今天核对清单')
  await title.press('Enter')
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
  await expect(agenda.getByText('今天暂无待办')).toBeVisible()
})

test('one or two tasks use regular rows and only share a row on wide home cards', { tag: ['@home', '@home-tasks'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const card = home(page).getByRole('region', { name: '今天待办' })
  const list = card.getByRole('list')
  const items = list.getByRole('listitem')
  for (const [index, text] of ['取快递', '整理资料'].entries()) {
    await card.getByRole('button', { name: '新增待办' }).press('Enter')
    const title = page.getByRole('textbox', { name: '今天的任务标题' })
    await title.fill(text)
    await title.press('Enter')
    await expect(items).toHaveCount(index + 1)
    for (const size of [{ width: 1920, height: 1000 }, minimumViewport]) {
      await page.setViewportSize(size)
      const box = (await list.boundingBox())!
      const gap = await list.evaluate(element => parseFloat(getComputedStyle(element).columnGap))
      const row = (await items.nth(index).boundingBox())!
      const wide = size.width === 1920
      expect(wide ? row.width * 2 + gap : row.width).toBeCloseTo(box.width, 0)
      expect(row.x).toBeCloseTo(box.x + (wide ? index * (row.width + gap) : 0), 0)
      expect(row.y).toBeCloseTo(box.y + (wide ? 0 : index * row.height), 0)
      expect(row.height * 3).toBeCloseTo(box.height, 0)
    }
  }
})

async function checkHomeRows(page: Page, list: Locator) {
  for (const [size, columns] of [[{ width: 1920, height: 1000 }, 2], [minimumViewport, 1]] as const) {
    await page.setViewportSize(size)
    await expect(list).toHaveCSS('scrollbar-width', 'none')
    const rows = await list.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      const items = Array.from(element.children, item => item.getBoundingClientRect())
      const visible = items.filter(item => item.bottom > bounds.top && item.top < bounds.bottom)
      return {
        count: visible.length,
        rows: new Set(visible.map(item => item.top)).size,
        complete: visible.every(item => item.top >= bounds.top && item.bottom <= bounds.bottom),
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

test('home scrolls through all pending and completed tasks for today', { tag: ['@home', '@home-tasks'] }, async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 9, 12))
  const longTitle = '待处理任务说明很长，需要在首页卡片中控制为两行并通过滚动查看其余待办内容。'.repeat(3)
  const task = (title: string, fields: Partial<ProjectTask> = {}): ProjectTask => ({
    id: randomUUID(), title, description: '', dueDate: null, completed: false, ...fields,
  })
  const board: ProjectBoard = {
    revision: 1,
    projects: [{ id: randomUUID(), title: '项目', archived: false, tasks: [
      task('明天的待办', { dueDate: '2026-12-10' }),
      task('今天完成且没有计划日', { completed: true, completedOn: '2026-12-09' }),
      ...Array.from({ length: 7 }, (_, index) => task(index === 0 ? longTitle : `待处理 ${index + 1}`, { dueDate: '2026-12-09' })),
      task('今天完成且明天到期', { completed: true, completedOn: '2026-12-09', dueDate: '2026-12-10' }),
      ...Array.from({ length: 14 }, (_, index) => task(`今天完成的任务 ${index + 1}`, { completed: true, completedOn: '2026-12-09' })),
      task('昨天完成但今天到期', { completed: true, completedOn: '2026-12-08', dueDate: '2026-12-09' }),
      task('无完成日期', { completed: true, dueDate: '2026-12-09' }),
    ] }],
  }
  await page.goto('/')
  await page.evaluate(snapshot => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('aye.project-todos', 1)
    open.onupgradeneeded = () => { open.result.createObjectStore('boards') }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('boards', 'readwrite')
      transaction.objectStore('boards').put(snapshot, 'local')
      transaction.oncomplete = () => { db.close(); resolve() }
      transaction.onabort = () => { db.close(); reject(transaction.error) }
    }
  }), board)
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
  await expect.poll(() => taskList.evaluate(list => list.scrollHeight > list.clientHeight)).toBe(true)
  const longLabel = taskList.locator('.checkbox-field > span:last-child').first()
  await expect(longLabel).toHaveCSS('-webkit-line-clamp', '2')
  await expect(longLabel).toHaveCSS('overflow', 'hidden')
  await checkHomeRows(page, taskList)
  await tasks.last().focus()
  await expect(tasks.last()).toBeFocused()
})

async function openHomeWithNotes(page: Page) {
  await useDesktopShell(page)
  await page.goto('/')
  await expect(home(page).locator('.notes-card .card-empty')).toBeVisible()
  const notes = Array.from({ length: 7 }, (_, index) => {
    const text = `正文摘要 ${index + 1}`
    const entry = {
      id: randomUUID(), title: `笔记 ${index + 1}`, kind: 'document', parentId: null, deletedAt: null,
      updatedAt: Date.now() - index * 86_400_000, hash: createHash('sha256').update(text).digest('hex'),
    }
    return { entry, text }
  })
  const write = (generation: number) => page.evaluate(({ notes, generation }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('aye.notes', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['library', 'bodies'], 'readwrite')
      tx.objectStore('library').put({ generation, entries: notes.map(note => note.entry) }, 'current')
      for (const { entry, text } of notes) tx.objectStore('bodies').put(text, entry.hash)
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), { notes: [...notes].reverse(), generation })
  await write(1)
  await page.reload()
  const list = home(page).getByRole('region', { name: '最近笔记' }).getByRole('list')
  const buttons = list.getByRole('button')
  await expect(list.locator('.item-label')).toHaveText(notes.slice(0, 6).map(note => note.entry.title))
  await expect(buttons.last()).toContainText('正文摘要 6')
  return { list, buttons, notes, write }
}

test('home shows the six most recent notes in three rows with keyboard and wheel access', { tag: ['@home', '@home-notes'] }, async ({ page }) => {
  const { list, buttons } = await openHomeWithNotes(page)
  await checkHomeRows(page, list)
  await buttons.nth(2).focus()
  await page.keyboard.press('Tab')
  await expect(buttons.nth(3)).toBeFocused()
  await expect(buttons.nth(3)).toBeInViewport({ ratio: 0.99 })
  await page.setViewportSize(standardViewport)
  await expect(buttons.first()).toBeInViewport({ ratio: 0.99 })
  await expect(buttons.last()).toBeInViewport({ ratio: 0.99 })
})

test('refocusing home keeps recent excerpts mounted and reads only changed bodies', { tag: ['@home', '@home-notes'] }, async ({ page }) => {
  const { list, buttons, notes, write } = await openHomeWithNotes(page)
  await buttons.first().focus()
  const probe = await list.evaluateHandle(list => {
    const excerpts = Array.from(list.querySelectorAll('.excerpt'))
    const reads: IDBValidKey[] = []
    let catalogs = 0
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key)
      if (this.transaction.db.name === 'aye.notes') {
        if (this.name === 'bodies') reads.push(key as IDBValidKey)
        if (this.name === 'library') this.transaction.addEventListener('complete', () => catalogs++)
      }
      return request
    }
    return {
      state: () => ({ catalogs, reads, retained: excerpts.map(node => list.contains(node)) }),
      restore: () => { IDBObjectStore.prototype.get = get },
    }
  })
  const state = () => probe.evaluate(probe => probe.state())
  try {
    for (const count of [1, 2]) {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(async () => (await state()).catalogs).toBe(count)
      expect((await state()).retained).toEqual(Array(6).fill(true))
      expect((await state()).reads).toEqual([])
      await expect(buttons.first()).toBeFocused()
    }
    notes[2].text = '另一窗口编辑后的正文'
    notes[2].entry.hash = createHash('sha256').update(notes[2].text).digest('hex')
    notes[2].entry.updatedAt = notes[0].entry.updatedAt + 1
    await write(2)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(buttons.first()).toContainText(notes[2].text)
    await expect(buttons.nth(1)).toContainText(notes[0].text)
    expect((await state()).reads).toEqual([notes[2].entry.hash])
  } finally {
    await probe.evaluate(probe => probe.restore())
    await probe.dispose()
  }
})

test('home keeps the keyboard suggestion on the same note when a focus refresh reorders matches', { tag: ['@home', '@home.composer', '@home-notes'] }, async ({ page }) => {
  const { notes, write, buttons } = await openHomeWithNotes(page)
  const input = home(page).getByRole('searchbox')
  const selected = home(page).getByRole('listbox', { name: '搜索建议' }).getByRole('option', { selected: true })
  await input.fill('笔记')
  await input.press('ArrowDown')
  await input.press('ArrowDown')
  await expect(selected).toContainText('笔记 2')
  notes[2].entry.updatedAt = notes[0].entry.updatedAt + 1
  await write(2)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(buttons.first()).toContainText('笔记 3')
  await expect(selected).toContainText('笔记 2')
  await expect(input).toBeFocused()
  await input.press('Enter')
  await expect(page.getByRole('heading', { name: '笔记 2', exact: true })).toBeVisible()
})

test('a removed search match cannot redirect Enter to a web search on focus', { tag: ['@home', '@home.composer', '@home-notes'] }, async ({ page }) => {
  const { notes, write, buttons } = await openHomeWithNotes(page)
  const input = home(page).getByRole('searchbox')
  const suggestions = home(page).getByRole('listbox', { name: '搜索建议' })
  const selected = suggestions.getByRole('option', { selected: true })
  await input.fill('笔记')
  await input.press('ArrowDown')
  await expect(selected).toContainText('笔记 1')
  notes[0].entry.title = '更名后的文档'
  await write(2)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(buttons.first()).toContainText('更名后的文档')
  await expect(selected).toHaveCount(0)
  await expect(input).not.toHaveAttribute('aria-activedescendant')
  await input.press('Enter')
  await expect(suggestions).toBeVisible()
  await input.press('ArrowDown')
  await expect(selected).toContainText('Google')
})

test('home refreshes recent note titles edited in another window', { tag: ['@home', '@home-notes'] }, async ({ page, context }) => {
  await page.goto('/')
  await navigation(page).getByRole('button', { name: '笔记文档' }).press('Enter')
  await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档' }).press('Enter')
  await expect(page.getByRole('heading', { name: '无标题', exact: true })).toBeVisible()
  await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
  const recent = home(page).getByRole('region', { name: '最近笔记' })
  await expect(recent.getByRole('button', { name: /^无标题/ })).toBeVisible()
  const other = await context.newPage()
  await other.goto('/')
  await navigation(other).getByRole('button', { name: '笔记文档' }).press('Enter')
  await other.locator('.library-tree .tree-row[aria-current="true"]').press('F2')
  const field = other.getByRole('textbox', { name: '名称', exact: true })
  await field.fill('另一窗口的标题')
  await field.press('Enter')
  await expect(field).toHaveCount(0)
  await recent.getByRole('button', { name: /^另一窗口的标题/ }).press('Enter')
  await expect(page.getByRole('heading', { name: '另一窗口的标题', exact: true })).toBeVisible()
})

async function addBookmark(page: Page, title: string) {
  const opener = bookmarks(page).getByRole('button', { name: '添加书签' })
  await opener.press('Enter')
  const dialog = page.getByRole('dialog', { name: '添加书签' })
  const name = dialog.getByRole('textbox', { name: '书签名称' })
  await expect(dialog).toBeVisible()
  await expect(name).toBeFocused()
  await name.fill(title)
  await dialog.getByRole('textbox', { name: '书签网址' }).fill('https://example.com/')
  await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(dialog).toBeHidden()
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

test('desktop sign-out keeps synced data editable offline and only the original account can resume uploads',
  { tag: ['@account', '@home-tasks', '@home-notes', '@todos', '@notes', '@bookmarks', '@habits', '@account.sync', '@notes.sync', '@account.service'] }, async ({ page }) => {
  const origin = 'https://workspace.example.test'
  let markdown = '离线可读的正文'
  let revision = 1
  let failNotes = true
  const note = { id: randomUUID(), title: '同步笔记', kind: 'document', hash: createHash('sha256').update(markdown).digest('hex'),
    updatedAt: Date.now(), deletedAt: null, parentId: null }
  const task = { id: randomUUID(), title: '同步待办', description: '', dueDate: '2020-01-01', completed: false }
  const project = { id: randomUUID(), title: '工作', archived: false, tasks: [task] }
  const habit = { type: 'goal', habitId: randomUUID(), value: { title: '同步习惯', period: 'week', unit: 'times', target: 3, paused: false, position: 0 } }
  const remote: Bookmark[] = [{ id: randomUUID(), title: '同步书签', url: 'https://example.org/' }]
  const objects = new Map<string, { version: number; data: unknown }>()
  const calls: string[] = []
  let selected = 'guest'
  let downloaded = false
  let delayTotals = false
  let releaseTotals: (() => void) | undefined
  let delayStats = false
  let releaseStats: (() => void) | undefined
  await page.exposeFunction('testWorkspace', (command: string, req: {
    op: string; operation: string; mode: string; origin: string; user: string; lease: string
    kind: string; version: number; data: unknown; body: { username: string; changes: BookmarkChange[]; inspect?: boolean; markdown: string; entries: typeof note[] }
  }) => {
    if (command === 'request_aye_account') {
      calls.push(req.operation)
      const ok = (data: unknown) => ({ status: 200, data })
      if (req.operation === 'login') {
        const { username } = req.body
        return ok({ user: { id: username, username, nickname: username, role: 'member' }, rolling: true, protectedToken: [1, 2] })
      }
      if (req.operation === 'readNotesCatalog') {
        if (selected === 'bob') return ok({ revision: 0, entries: [] })
        if (failNotes) return { status: 503, data: {} }
        return ok({ revision, entries: [note] })
      }
      if (req.operation === 'storeNoteBody') { markdown = req.body.markdown; return ok({}) }
      if (req.operation === 'updateNotesCatalog') {
        Object.assign(note, req.body.entries[0])
        return ok({ status: 'saved', catalog: { revision: ++revision, entries: [note] } })
      }
      if (req.operation === 'readBookmarks' && selected === 'bob') return ok({ bookmarks: [] })
      if (req.operation === 'readNoteBody') return ok({ markdown })
      if (req.operation === 'readHabitChanges') return ok({ status: 'ready', revision: 1, reset: true, nextOffset: null, changes: [habit] })
      if (req.operation === 'exchangeTodos' && req.body.inspect && delayTotals) {
        return new Promise(resolve => {
          releaseTotals = () => resolve(ok({ version: 1, tasks: 99, archives: 0, historyBytes: 0 }))
        })
      }
      if (req.operation === 'exchangeTodos') return ok(req.body.inspect ? { version: 1, tasks: 1, archives: 0, historyBytes: 0 }
        : { status: 'ready', through: 1, next: null, entries: [] })
      if (req.operation === 'updateBookmarks') {
        for (const change of req.body.changes) if (change.type === 'add') remote.push(change.bookmark)
      }
      return ok({ bookmarks: remote })
    }
    if (req.op === 'select') {
      if (req.mode === 'account') selected = req.origin === origin ? req.user : 'guest'
      if (req.mode === 'local' || (req.mode === 'resume' && req.origin !== origin)) selected = 'guest'
      return { id: selected, lease: selected, owner: selected === 'guest' ? null : JSON.stringify([origin, selected]),
        settings: selected === 'alice' ? { todos: true } : {} }
    }
    if (req.lease !== selected) throw new Error('changed')
    const key = selected + '/' + req.kind
    if (req.op === 'readObject') return objects.get(key) ?? null
    if (req.op === 'writeObject') {
      objects.set(key, { version: req.version + 1, data: req.data })
      return req.version + 1
    }
    const active = selected === 'alice' && downloaded
    if (req.op === 'board') return { revision: Number(active), projects: active ? [project] : [] }
    if (req.op === 'spaces') {
      const stats = { choices: [], backups: [], modules: [], bytes: 0, tasks: Number(active), archives: 0, pending: 0, downloaded: 0 }
      if (delayStats && active) return new Promise(resolve => { releaseStats = () => resolve(stats) })
      return stats
    }
    if (req.op === 'cursor') return { since: Number(active) }
    if (req.op === 'receive') { downloaded = true; return { changed: !active } }
    if (req.op === 'archive') return 0
    return null
  })
  await page.addInitScript(origin => {
    localStorage.setItem('aye.account.service-origin', origin)
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 1,
      invoke: async (command: string, args: { request: unknown }) => ['workspace_data', 'request_aye_account'].includes(command)
        ? Reflect.get(window, 'testWorkspace')(command, args.request) : command === 'plugin:event|listen' ? 1 : false,
    } })
  }, origin)
  const item = home(page).getByRole('checkbox', { name: task.title })
  const recent = home(page).getByRole('button', { name: /^同步笔记/ })
  const link = (title: string) => bookmarks(page).getByRole('button', { name: title, exact: true })
  const settings = page.getByRole('region', { name: '数据与同步' })
  const signOut = async (name: string) => {
    await page.getByRole('button', { name: '我的账号：' + name }).press('Enter')
    if (name === 'alice') {
      await settings.getByRole('button', { name: '同步设置' }).press('Enter')
      const compare = settings.getByRole('button', { name: '核对云端数量' })
      await compare.press('Enter')
      await expect(settings.getByText(/云端有 1 条/)).toBeVisible()
      delayTotals = true
      await compare.press('Enter')
      await expect.poll(() => !!releaseTotals).toBe(true)
      delayTotals = false
    }
    await page.getByRole('button', { name: '退出登录' }).press('Enter')
    await expect(page.getByText('未登录', { exact: true })).toBeVisible()
    await expect.poll(() => calls.at(-1)).toBe('logout')
    expect(await page.evaluate(() => localStorage.getItem('aye.account.session'))).toBeNull()
    await expect(settings.getByText(/云端有 1 条/)).toBeHidden()
    if (name === 'alice') {
      try {
        await expect(settings.getByRole('button', { name: '返回本机空间' })).toBeEnabled()
        await expect(settings.getByRole('button', { name: '立即备份' })).toBeEnabled()
      } finally {
        releaseTotals?.()
        releaseTotals = undefined
      }
      const syncOptions = settings.getByRole('button', { name: '同步设置' })
      await expect(syncOptions).toHaveAttribute('aria-expanded', 'false')
      await syncOptions.press('Enter')
      await expect(settings.getByRole('button', { name: '立即核对' })).toBeDisabled()
      await expect(settings.getByText(/云端有 99 条|当前连接或会话已更改/)).toBeHidden()
    }
    await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
  }
  await page.goto('/')
  await addBookmark(page, '访客书签')
  await signIn(page, 'alice')
  await expect(item).toBeVisible()
  await expect(link('同步书签')).toBeVisible()
  await expect.poll(() => calls).toContain('readNotesCatalog')
  const reads = () => calls.filter(op => op === 'readNotesCatalog').length
  const beforeOnline = reads()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(reads).toBeGreaterThan(beforeOnline)
  // The recovery itself has no online or focus event. The retry timer must resume the download.
  failNotes = false
  await expect.poll(() => objects.get('alice/notes')?.data, { timeout: 10000 }).toMatchObject({ bodies: { [note.hash]: markdown } })
  await expect(recent).toBeVisible()
  await signOut('alice')
  const offline = calls.length
  await expect(item).toBeVisible()
  await expect(recent).toBeVisible()
  await expect(link('同步书签')).toBeVisible()
  await expect(link('访客书签')).toBeHidden()
  await addBookmark(page, '退出后新增')
  await page.reload()
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(item).toBeVisible()
  await expect(link('退出后新增')).toBeVisible()
  await recent.press('Enter')
  await expect(page.getByLabel('Markdown 正文')).toContainText(markdown)
  const resume = page.getByRole('button', { name: '继续编辑', exact: true })
  if (await resume.isVisible()) await resume.press('Enter')
  const changed = '退出后编辑，登录时在首页补传'
  await page.getByLabel('Markdown 正文').fill(changed)
  await navigation(page).getByRole('button', { name: '待办清单', exact: true }).press('Enter')
  await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
  await expect(page.getByRole('article', { name: '同步习惯' })).toBeVisible()
  await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
  expect(calls.slice(offline)).toEqual([])
  await expect.poll(() => objects.get('alice/notes')?.data).toMatchObject({ bodies: { [createHash('sha256').update(changed).digest('hex')]: changed } })
  await signIn(page, 'bob')
  await expect.poll(() => objects.get('bob/notes')?.data).toMatchObject({ library: { entries: [] } })
  await expect(link('访客书签')).toBeHidden()
  await expect(link('退出后新增')).toBeHidden()
  await expect(item).toBeHidden()
  await expect(recent).toBeHidden()
  await signOut('bob')
  expect(calls.slice(offline)).not.toContain('updateBookmarks')
  expect(calls.slice(offline)).not.toContain('storeNoteBody')
  expect(calls.slice(offline)).not.toContain('updateNotesCatalog')
  await signIn(page, 'alice')
  await expect.poll(() => revision).toBe(2)
  expect(markdown).toBe(changed)
  await expect.poll(() => remote.map(item => item.title)).toEqual(['同步书签', '退出后新增'])
  await signOut('alice')
  await expect(link('退出后新增')).toBeVisible()
  delayStats = true
  const rail = page.getByRole('navigation', { name: '一级导航' })
  await rail.getByRole('button', { name: '设置', exact: true }).press('Enter')
  await page.getByRole('button', { name: '账号', exact: true }).press('Enter')
  await expect.poll(() => !!releaseStats).toBe(true)
  try {
    await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'aye.account.service-origin', newValue: 'https://other.example.test' })))
    await expect(settings.getByRole('region', { name: '活动待办' })).toContainText('0')
  } finally {
    releaseStats?.()
  }
  await expect(settings.getByRole('button', { name: '立即备份' })).toBeEnabled()
  await expect(settings.getByText('当前会话已更改，请重试。')).toBeHidden()
  await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
  await expect(link('访客书签')).toBeVisible()
  await expect(link('退出后新增')).toBeHidden()
})

for (const paused of [true, false]) test('desktop service change protects notes when ' + (paused ? 'paused' : 'the old service recovers'),
  { tag: ['@account.service', '@account.sync', '@notes.sync', '@settings.general'] }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const origin = 'https://workspace.example.test'
  const owner = JSON.stringify([origin, 'alice'])
  const next = 'https://other.example.test'
  const markdown = '未上传'
  const hash = createHash('sha256').update(markdown).digest('hex')
  const entry = { id: randomUUID(), title: '离线笔记', kind: 'document', hash, updatedAt: Date.now(), deletedAt: null, parentId: null }
  const notes = { library: { generation: 1, entries: [entry], baseline: { owner, catalog: { revision: 1, entries: [] } } },
    bodies: { [hash]: markdown }, drafts: [] }
  const calls: string[] = []
  let local = false
  let unavailable = true
  await page.exposeFunction('testWorkspace', (command: string, req: { op: string; mode: string; kind: string; operation: string; origin: string; data: typeof notes; body: { entries: typeof entry[] } }) => {
    if (command === 'request_aye_account') {
      calls.push(req.operation)
      if (req.origin !== origin) calls.push('unexpectedOrigin')
      if (req.operation === 'readNotesCatalog') return unavailable ? { status: 503, data: {} } : { status: 200, data: { revision: 1, entries: [] } }
      if (req.operation === 'updateNotesCatalog') return { status: 200, data: { status: 'saved', catalog: { revision: 2, entries: req.body.entries } } }
      if (req.operation === 'login') return { status: 200, data: { user: { id: 'alice', username: 'alice', nickname: 'Alice', role: 'member' }, token: 'a'.repeat(43) } }
      return { status: 200, data: {} }
    }
    if (req.op === 'select') {
      local = req.mode === 'local'
      return { id: local ? 'guest' : 'alice', lease: req.mode, owner: local ? null : owner, settings: local ? {} : { paused, bookmarks: false, todos: false, habits: false } }
    }
    if (req.op === 'readObject') return req.kind === 'notes' && !local ? { version: 1, data: notes } : null
    if (req.op === 'writeObject') {
      if (!local && req.kind === 'notes') {
        calls.push('rewriteNotes')
        Object.assign(notes, req.data)
      }
      return 1
    }
    if (req.op === 'board') return { revision: 0, projects: [] }
    return null
  })
  await page.addInitScript(origin => {
    localStorage.setItem('aye.account.service-origin', origin)
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 1,
      invoke: async (command: string, args: { request: unknown }) => ['workspace_data', 'request_aye_account'].includes(command)
        ? Reflect.get(window, 'testWorkspace')(command, args.request) : command === 'plugin:event|listen' ? 1 : false,
    } })
  }, origin)
  await page.goto('/')
  await expect(home(page).getByRole('button', { name: /^离线笔记/ })).toBeVisible()
  await signIn(page, 'alice')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '设置', exact: true }).press('Enter')
  await page.setViewportSize(minimumViewport)
  await page.getByLabel('服务地址', { exact: true }).fill(next)
  const save = page.getByRole('button', { name: '保存地址' })
  const warning = page.getByRole('dialog', { name: '还有笔记未同步' })
  await save.press('Enter')
  await expect(warning).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(warning).toBeHidden()
  await expect(save).toBeFocused()
  expect(await page.evaluate(() => localStorage.getItem('aye.account.service-origin'))).toBe(origin)
  if (paused) expect(calls).toEqual(['login'])
  else expect(calls).toContain('readNotesCatalog')
  unavailable = false
  await save.press('Enter')
  if (paused) await warning.getByRole('button', { name: '仍然切换' }).press('Enter')
  await expect.poll(() => local).toBe(true)
  await expect.poll(() => calls.filter(op => op !== 'readNotesCatalog')).toEqual(paused ? ['login', 'logout']
    : ['login', 'storeNoteBody', 'updateNotesCatalog', 'rewriteNotes', 'logout'])
  expect(notes.library.baseline.catalog.revision).toBe(paused ? 1 : 2)
  expect(await page.evaluate(() => localStorage.getItem('aye.account.service-origin'))).toBe(next)
})

test('home bookmarks import, open, edit, delete and reorder without a separate settings page', { tag: '@bookmarks' }, async ({ page, context }) => {
  // Initial popup navigation is routed on the context, not the opener page.
  await context.route('https://example.com/guide/**', route => route.fulfill({ status: 200, body: 'Bookmark destination' }))
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let iconRequests = 0
  await page.route('**/api/v1/bookmark-icon?*', route => {
    iconRequests++
    expect(new URL(route.request().url()).searchParams.get('host')).toBe('example.com')
    expect(route.request().headers().authorization).toBeUndefined()
    return route.fulfill({ json: { icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==' } })
  })
  await page.goto('/')
  const panel = bookmarks(page)
  const html = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1><TITLE>Bookmarks</TITLE>',
    '<DL><p><DT><H3>书签栏</H3><DL><p><DT><H3>资料</H3><DL><p><DT><H3>开发</H3><DL><p>',
    ...Array.from({ length: 23 }, (_, i) => `<DT><A HREF="https://example.com/guide/${i + 1}">指南 ${i + 1}</A>`),
    '<DT><A HREF="chrome://settings/">浏览器设置</A></DL><p></DL><p></DL><p></DL><p>',
  ].join('\n')
  async function importHtml() {
    await panel.getByRole('button', { name: '添加书签' }).press('Enter')
    const addDialog = page.getByRole('dialog', { name: '添加书签' })
    await addDialog.getByRole('button', { name: '导入 HTML' }).press('Enter')
    const dialog = page.getByRole('dialog', { name: '导入 HTML 书签' })
    await dialog.getByLabel('HTML 书签文件').setInputFiles({
      name: 'bookmarks.html', mimeType: 'text/html', buffer: Buffer.from(html),
    })
    await dialog.getByRole('button', { name: '导入书签', exact: true }).press('Enter')
    await expect(dialog).toBeHidden()
  }
  await importHtml()
  await expect(home(page).getByText('已导入 23 条书签，已跳过 1 条不支持的书签。')).toBeVisible()
  const list = panel.getByRole('list', { name: '书签列表' })
  await expect(list.getByRole('listitem')).toHaveCount(23)
  await expect(panel.getByText('开发', { exact: true })).toHaveCount(0)
  const firstTile = list.getByRole('listitem').first()
  await firstTile.scrollIntoViewIfNeeded()
  const icon = firstTile.locator('.site-icon img')
  await expect(icon).toBeVisible()
  await expect(icon).toHaveCSS('width', '24px')
  await expect(icon).toHaveCSS('height', '24px')
  await expect(icon).toHaveCSS('border-radius', '5px')
  expect((await firstTile.boundingBox())!.width).toBeLessThan(260)
  const scrollMetrics = await list.evaluate(el => ({
    overflows: el.scrollHeight > el.clientHeight,
    overflowsInline: el.scrollWidth > el.clientWidth,
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
    bottomGap: el.parentElement!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
  }))
  expect(scrollMetrics.overflows).toBe(true)
  expect(scrollMetrics.overflowsInline).toBe(false)
  expect(scrollMetrics.scrollbarWidth).toBe('none')
  expect(scrollMetrics.bottomGap).toBeLessThan(24)
  await importHtml()
  await expect(home(page).getByText('已导入 0 条书签，已跳过 23 条重复书签，已跳过 1 条不支持的书签。')).toBeVisible()

  const popupPromise = page.waitForEvent('popup')
  await list.getByRole('button', { name: '指南 1', exact: true }).click()
  const popup = await popupPromise
  await expect.poll(() => popup.url()).toBe('https://example.com/guide/1')
  await popup.close()
  const keyboardPopupPromise = page.waitForEvent('popup')
  await list.getByRole('button', { name: '指南 1', exact: true }).press('Enter')
  const keyboardPopup = await keyboardPopupPromise
  await expect.poll(() => keyboardPopup.url()).toBe('https://example.com/guide/1')
  await keyboardPopup.close()

  await list.getByRole('button', { name: '指南 1', exact: true }).click({ button: 'right' })
  const menu = page.getByRole('menu', { name: '书签操作' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: '删除书签' })).toBeFocused()
  await page.keyboard.press('Home')
  await expect(menu.getByRole('menuitem', { name: '编辑书签' })).toBeFocused()
  await menu.getByRole('menuitem', { name: '编辑书签' }).press('Enter')
  const editDialog = page.getByRole('dialog', { name: '编辑书签' })
  const editedTitle = '常用开发文档'
  await editDialog.getByRole('textbox', { name: '书签名称' }).fill(editedTitle)
  await editDialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(editDialog).toBeHidden()
  await expect(list.getByRole('button', { name: editedTitle, exact: true })).toBeVisible()

  const first = list.getByRole('button', { name: editedTitle, exact: true })
  const second = list.getByRole('button', { name: '指南 2', exact: true })
  await expect(list.locator('.bookmark-drag-handle')).toHaveCount(0)
  await expect(first).toHaveAttribute('data-bookmark-handle', '')
  await first.hover()
  await expect(page.getByRole('tooltip')).toHaveText(editedTitle)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toBeHidden()
  await first.scrollIntoViewIfNeeded()
  const a = (await first.boundingBox())!
  const b = (await second.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(350)
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await dropTileWithoutRebound(page, first, Math.abs(b.x - a.x) > Math.abs(b.y - a.y) ? 'x' : 'y')
  await expect(list.getByRole('button').first()).toHaveText('指南 2')
  await page.reload()
  await expect(list.getByRole('button').first()).toHaveText('指南 2')
  await expect(list.locator('img').first()).toBeVisible()
  expect(iconRequests).toBe(1)
  const sortableTile = list.getByRole('button', { name: '指南 2', exact: true })
  await sortableTile.press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(list.getByRole('button').first()).toHaveText(editedTitle)

  await list.getByRole('button', { name: editedTitle, exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除书签' }).press('Enter')
  const confirm = page.getByRole('dialog', { name: '删除书签' })
  await confirm.getByRole('button', { name: '删除书签', exact: true }).press('Enter')
  await expect(confirm).toBeHidden()
  await expect(list.getByRole('button', { name: editedTitle, exact: true })).toBeHidden()
  await expect(list.locator('.bookmark-tile:focus')).toHaveCount(1)
})

test('guest bookmarks import once, sync on another device, replay after reconnect, and stay account scoped', { tag: '@bookmarks' }, async ({ page, browser }) => {
  const remote = new Map<string, Map<string, Bookmark>>()
  const nested: Bookmark = {
    id: randomUUID(), title: '跨设备目录书签', url: 'https://example.com/nested', folderPath: ['工具', '参考'],
  }
  remote.set('a', new Map([[nested.id, nested]]))
  const second = await browser.newContext({ viewport: minimumViewport })
  async function mock(context: BrowserContext) {
    await context.route('**/api/v1/login', route => {
      const { username } = route.request().postDataJSON() as { username: string }
      return route.fulfill({ json: {
        token: username[0].repeat(43), user: { id: username, username, nickname: username, role: 'member' },
      } })
    })
    await context.route('**/api/v1/project-todos', route => route.fulfill({ json: { revision: 0, projects: [] } }))
    await context.route('**/api/v1/logout', route => route.fulfill({ json: { ok: true } }))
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
    await page.goto('/')
    await addBookmark(page, '访客书签')
    const original = bookmarks(page).getByRole('button', { name: '访客书签', exact: true })
    await expect(original).toBeVisible()
    await signIn(page, 'alice')
    await expect.poll(() => remote.get('a')?.size).toBe(2)
    await expect(page.locator('.workspace-sync-text')).toHaveText('已同步')
    await expect(bookmarks(page).getByText('正在同步', { exact: true })).toHaveCount(0)

    const other = await second.newPage()
    await other.goto('/')
    await signIn(other, 'alice')
    await expect(bookmarks(other).getByRole('button', { name: '访客书签', exact: true })).toBeVisible()
    await expect(bookmarks(other).getByRole('button', { name: '跨设备目录书签', exact: true })).toBeVisible()
    await page.route('**/api/v1/bookmarks', route => route.abort())
    await addBookmark(page, '离线新增')
    const sort = bookmarks(page).getByRole('button', { name: '离线新增', exact: true })
    await sort.press('Space')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Space')
    await expect(bookmarks(page).getByRole('list').getByRole('button').first()).toHaveText('离线新增')
    await bookmarks(page).getByRole('button', { name: '访客书签', exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '删除书签' }).press('Enter')
    const deleteDialog = page.getByRole('dialog', { name: '删除书签' })
    await deleteDialog.getByRole('button', { name: '删除书签', exact: true }).press('Enter')
    await expect(bookmarks(page).getByRole('button', { name: '访客书签', exact: true })).toBeHidden()
    await expect(bookmarks(page).getByText('书签暂未同步，重连后会重试。')).toBeVisible()
    await expect(original).toBeHidden()
    await expect(page.locator('.workspace-sync-text')).toHaveText('书签未同步')
    await page.unroute('**/api/v1/bookmarks')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => [...(remote.get('a')?.values() ?? [])].map(item => item.title)).toEqual(['离线新增', '跨设备目录书签'])
    await expect(page.locator('.workspace-sync-text')).toHaveText('已同步')
    await other.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(bookmarks(other).getByRole('button', { name: '离线新增', exact: true })).toBeVisible()
    await expect(bookmarks(other).getByRole('list').getByRole('button').first()).toHaveText('离线新增')
    await expect(bookmarks(other).getByRole('button', { name: '访客书签', exact: true })).toBeHidden()

    await page.getByRole('button', { name: '我的账号：alice' }).press('Enter')
    await page.getByRole('button', { name: '退出登录' }).press('Enter')
    await expect(page.getByRole('region', { name: '账号', exact: true }).getByText('未登录', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
    await expect(sort).toBeVisible()
    await sort.click({ button: 'right' })
    await page.getByRole('menuitem', { name: '编辑书签' }).press('Enter')
    const edit = page.getByRole('dialog', { name: '编辑书签' })
    await edit.getByRole('textbox', { name: '书签名称' }).fill('退出后改名')
    await edit.getByRole('button', { name: '保存', exact: true }).press('Enter')
    const renamed = bookmarks(page).getByRole('button', { name: '退出后改名', exact: true })
    await expect(renamed).toBeVisible()
    await page.reload()
    await expect(renamed).toBeVisible()
    expect([...remote.get('a')!.values()].map(item => item.title)).toEqual(['离线新增', '跨设备目录书签'])

    await signIn(page, 'bob')
    await expect.poll(() => remote.get('b')?.size).toBe(0)
    await expect(renamed).toBeHidden()
    await page.getByRole('button', { name: '我的账号：bob' }).press('Enter')
    await page.getByRole('button', { name: '退出登录' }).press('Enter')
    await expect(page.getByRole('region', { name: '账号', exact: true }).getByText('未登录', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
    await expect(bookmarks(page).getByText('暂无书签')).toBeVisible()
    await signIn(page, 'alice')
    await expect.poll(() => [...remote.get('a')!.values()].map(item => item.title)).toEqual(['退出后改名', '跨设备目录书签'])
    await expect(renamed).toBeVisible()
  } finally {
    await second.close()
  }
})

test('bookmark capacity conflicts survive cloud writes, reload and polling until resolved', { tag: '@bookmarks' }, async ({ page }) => {
  const old: Bookmark = { id: randomUUID(), title: '云端旧书签', url: 'https://example.com/old' }
  let remote = [old]
  let posts = 0
  await page.route('**/api/v1/login', route => {
    const { username } = route.request().postDataJSON() as { username: string }
    return route.fulfill({ json: {
      token: username[0].repeat(43), user: { id: username, username, nickname: username, role: 'member' },
    } })
  })
  await page.route('**/api/v1/project-todos', route => route.fulfill({ json: { revision: 0, projects: [] } }))
  await page.route('**/api/v1/habits/changes*', route => route.fulfill({ json: {
    status: 'ready', revision: 0, reset: !new URL(route.request().url()).searchParams.has('since'), changes: [], nextOffset: null,
  } }))
  await page.route('**/api/v1/notes/catalog', route => route.fulfill({ json: { revision: 0, entries: [] } }))
  await page.route('**/api/v1/bookmarks', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { bookmarks: remote } })
    posts++
    const { changes } = route.request().postDataJSON() as { changes: BookmarkChange[] }
    const next = new Map(remote.map(item => [item.id, item]))
    for (const change of changes) {
      if (change.type === 'remove') next.delete(change.id)
      if (change.type === 'add') next.set(change.bookmark.id, change.bookmark)
      if (change.type === 'edit') {
        const item = next.get(change.id)
        if (item) next.set(item.id, { ...item, title: change.title, url: change.url })
      }
    }
    if (next.size > 1) return route.fulfill({ status: 409, json: { error: '书签容量已满，请删除一些后重试。' } })
    remote = [...next.values()]
    return route.fulfill({ json: { bookmarks: remote } })
  })
  await page.goto('/')
  await signIn(page, 'carol')
  const panel = bookmarks(page)
  const notice = panel.getByText(/有 [0-9]+ 项本机修改未同步/)
  const indicator = page.locator('.workspace-toolbar .workspace-sync').getByRole('status')
  const oldTile = panel.getByRole('button', { name: old.title, exact: true })
  const staged = panel.getByRole('button', { name: '超额书签', exact: true })
  const edited = panel.getByRole('button', { name: '改名后的书签', exact: true })
  await expect(oldTile).toBeVisible()
  await addBookmark(page, '超额书签')
  await expect(notice).toBeVisible()
  await expect(staged).toBeVisible()
  expect(posts).toBe(1)

  // 只读轮询不会重试冲突，也不会把冲突误报为同步成功。
  const rechecked = page.waitForResponse(response => response.url().endsWith('/api/v1/bookmarks') && response.request().method() === 'GET')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await rechecked
  await expect(indicator).toHaveText('书签待确认')
  expect(posts).toBe(1)

  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '设置', exact: true }).press('Enter')
  await page.getByRole('navigation', { name: '设置二级导航' }).getByRole('button', { name: '账号', exact: true }).press('Enter')
  const syncSettings = page.getByRole('region', { name: '数据同步', exact: true })
  await syncSettings.getByRole('button', { name: '重新同步' }).press('Enter')
  const syncRows = syncSettings.getByRole('list', { name: '各项同步状态' })
  await expect(syncRows.getByRole('listitem').filter({ hasText: '清单与习惯' })).toContainText('已同步')
  await expect(syncRows.getByRole('listitem').filter({ hasText: '笔记' })).toContainText('已同步')
  await expect(syncRows.getByRole('listitem').filter({ hasText: '书签' })).toContainText('待确认')
  await expect(syncSettings.getByRole('status')).toHaveText('待确认')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台', exact: true }).press('Enter')

  await staged.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '编辑书签' }).press('Enter')
  const edit = page.getByRole('dialog', { name: '编辑书签' })
  await edit.getByRole('textbox', { name: '书签名称' }).fill('改名后的书签')
  await edit.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(edited).toBeVisible()

  await oldTile.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除书签' }).press('Enter')
  await page.getByRole('dialog', { name: '删除书签' }).getByRole('button', { name: '删除书签', exact: true }).press('Enter')
  await expect.poll(() => remote.length).toBe(0)
  expect(posts).toBe(2)
  await expect(notice).toBeVisible()
  await expect(edited).toBeVisible()

  await page.reload()
  await signIn(page, 'carol')
  await expect(notice).toBeVisible()
  await expect(edited).toBeVisible()
  await expect(indicator).toHaveText('书签待确认')
  await panel.getByRole('button', { name: '重新提交' }).click()
  await expect.poll(() => remote.map(item => item.title)).toEqual(['改名后的书签'])
  await expect(notice).toBeHidden()
  await expect(indicator).toHaveText('已同步')

  await addBookmark(page, '不再保留的书签')
  await expect(notice).toBeVisible()
  await panel.getByRole('button', { name: '放弃本机修改' }).click()
  await expect(notice).toBeHidden()
  await expect(panel.getByRole('button', { name: '不再保留的书签', exact: true })).toBeHidden()
  expect(posts).toBe(4)
})
