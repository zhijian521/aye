import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import type { NotesCatalog, NotesEntry } from '../src/contracts/notes'

const notes = (page: Page) => page.getByRole('region', { name: '笔记工作区', exact: true })
const editor = (page: Page) => notes(page).locator('[contenteditable][aria-label="Markdown 正文"]')
const heading = (page: Page, name: string) => notes(page).getByRole('heading', { name, exact: true })
const side = (page: Page) => page.getByRole('region', { name: '笔记目录', exact: true }).filter({ visible: true })
const directoryToggle = (page: Page) => notes(page).getByRole('button', { name: /^(展开|收起)目录$/ })

async function openNotes(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
  await expect(notes(page)).toBeVisible()
}
async function action(page: Page, title: string) {
  await notes(page).getByRole('button', { name: '笔记操作', exact: true }).press('Enter')
  await notes(page).getByRole('button', { name: title, exact: true }).press('Enter')
}
async function openLibrary(page: Page) {
  if (!(await side(page).count())) await directoryToggle(page).press('Enter')
  await expect(side(page)).toBeVisible()
}
async function createFolder(page: Page, title: string) {
  await openLibrary(page)
  await side(page).getByRole('button', { name: '新建文件夹', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '新建文件夹', exact: true })
  await dialog.getByLabel('名称', { exact: true }).fill(title)
  await dialog.getByRole('button', { name: '确认' }).press('Enter')
  await expect(dialog).toBeHidden()
}
async function rename(page: Page, title: string) {
  await notes(page).getByRole('button', { name: '重命名文档', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '重命名', exact: true })
  await dialog.getByLabel('名称').fill(title)
  await dialog.getByRole('button', { name: '确认' }).press('Enter')
  await expect(dialog).toBeHidden()
}

async function edit(page: Page, markdown: string) {
  const resume = notes(page).getByRole('button', { name: '继续编辑', exact: true })
  if (await resume.isVisible()) await resume.press('Enter')
  await editor(page).fill(markdown)
  await editor(page).press('Control+s')
  const hash = createHash('sha256').update(markdown).digest('hex')
  await expect.poll(() => page.evaluate(() => new Promise<string | undefined>((resolve, reject) => {
    const { selected } = JSON.parse(localStorage.getItem('aye.notes.preferences') ?? '{}')
    const open = indexedDB.open('aye.notes')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction('library').objectStore('library').get('current')
      db.close()
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result?.entries.find((entry: NotesEntry) => entry.id === selected)?.hash)
    }
  }))).toBe(hash)
}

test('notes create, preview safely, switch, reload, search, move and recover from trash', { tag: ['@shared.markdown', '@notes.editor', '@notes.tree'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 820 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const external: string[] = []
  await page.route('https://notes-preview.invalid/**', route => { external.push(route.request().url()); return route.abort() })
  await openNotes(page)
  await expect(heading(page, '笔记文档')).toHaveCSS('font-size', '18px')
  await expect(notes(page).getByText('新建、整理和编辑 Markdown 文档。')).toBeVisible()
  await createFolder(page, '研发目录')
  await notes(page).getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  await expect(editor(page)).toBeFocused()
  await expect(notes(page).locator('.markdown-editor')).toHaveCSS('outline-style', 'none')
  await expect(notes(page).locator('.cm-editor')).toHaveCSS('outline-style', 'none')
  await rename(page, '发布说明')
  await edit(page, '# 发布准备\n\n| 项目 | 状态 |\n| --- | --- |\n| 文档 | ~~旧~~ |\n\n![站外图](https://notes-preview.invalid/pixel)\n\n<img src="https://notes-preview.invalid/html">\n\n[网页](https://example.com)')
  const headline = editor(page).getByRole('heading', { level: 1 })
  await editor(page).press('Control+Home')
  await expect(headline).toHaveText('# 发布准备')
  await editor(page).press('End')
  await page.keyboard.insertText('更新')
  await editor(page).press('ArrowDown')
  await expect(headline).toHaveText('发布准备更新')
  await editor(page).press('Control+z')
  await expect(headline).toHaveText('# 发布准备')
  await editor(page).press('ArrowDown')
  await expect(headline).toHaveText('发布准备')
  await expect(editor(page).getByRole('table')).toBeVisible()
  await editor(page).getByRole('button', { name: '编辑表格' }).press('Enter')
  await expect(editor(page).getByRole('table')).toHaveCount(0)
  await expect(editor(page)).toContainText('| 项目 | 状态 |')
  await editor(page).press('Control+End')
  await expect(editor(page).getByRole('table')).toBeVisible()
  const sourceToggle = notes(page).getByRole('button', { name: '源码', exact: true })
  await sourceToggle.press('Enter')
  await expect(sourceToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(editor(page).getByRole('heading')).toHaveCount(0)
  await expect(editor(page)).toContainText('# 发布准备')
  await sourceToggle.press('Enter')
  await expect(headline).toHaveText('发布准备')
  await expect(editor(page).locator('img[src]')).toHaveCount(0)

  const directory = directoryToggle(page)
  const pane = notes(page).getByRole('complementary', { name: '文档目录面板' })
  const writing = notes(page).getByRole('region', { name: 'Markdown 编辑' })
  const panel = writing.locator('..')
  await expect(panel).toHaveClass(/\bsurface-panel\b.*\bis-raised\b/)
  await expect(pane).toHaveClass(/\bsurface-panel\b.*\bis-raised\b/)
  await expect(pane.locator(':scope > .panel-corner')).toHaveCount(0)
  const paperPadding = await editor(page).evaluate(element => getComputedStyle(element).padding)
  await expect(editor(page)).toHaveCSS('padding-top', '12px')
  await expect(editor(page)).toHaveCSS('padding-left', /^(1[4-9]|2[0-2])(?:\.\d+)?px$/)
  await expect(panel.locator(':scope > svg.panel-corner')).toHaveCount(4)
  await expect(panel.locator(':scope > footer')).toHaveCount(0)
  await expect(notes(page).getByText('已保存到本机', { exact: true })).toHaveCount(0)
  const pathNav = notes(page).getByRole('navigation', { name: '文档路径' })
  await expect(pathNav.getByRole('button')).toHaveText(['根目录', '研发目录'])
  await expect(heading(page, '发布说明')).toHaveCSS('font-size', '18px')
  await expect(pathNav).toHaveCSS('font-size', '12px')
  await expect(notes(page).getByText('新建、整理和编辑 Markdown 文档。')).toHaveCount(0)
  expect((await pathNav.boundingBox())!.x).toBeGreaterThan((await heading(page, '发布说明').boundingBox())!.x)
  const selectedRow = pane.getByRole('button', { name: '发布说明', exact: true })
  await expect(selectedRow).toHaveAttribute('aria-current', 'true')
  await expect(selectedRow).toHaveCSS('background-color', 'rgba(36, 36, 36, 0.098)')
  await expect(directory).toHaveText('')
  await expect(directory).toHaveAccessibleName('收起目录')
  const directoryIcon = directory.locator('svg[aria-hidden=true]')
  await expect(directoryIcon).toHaveCSS('scale', '-1 1')
  const widthWithDirectory = (await writing.boundingBox())!.width
  expect((await pane.boundingBox())!.x).toBeGreaterThan((await writing.boundingBox())!.x)
  await expect.poll(() => pane.evaluate(element => Math.abs(
    element.getBoundingClientRect().top - document.querySelector('.writing-surface')!.getBoundingClientRect().top,
  ))).toBeLessThan(1)
  await directory.press('Enter')
  await expect(directory).toHaveAttribute('aria-expanded', 'false')
  await expect(directory).toHaveAccessibleName('展开目录')
  await expect(directoryIcon).toHaveCSS('scale', 'none')
  await expect(pane).toHaveCount(0)
  await expect(directory).toBeFocused()
  await expect.poll(async () => (await writing.boundingBox())!.width).toBeGreaterThan(widthWithDirectory)
  await directory.press('Enter')
  await expect(pane).toBeVisible()

  await pathNav.getByRole('button', { name: '研发目录' }).press('Enter')
  await expect(heading(page, '研发目录')).toBeVisible()
  await pane.getByRole('button', { name: '发布说明' }).press('Enter')
  await expect(heading(page, '发布说明')).toBeVisible()

  await action(page, '阅读模式')
  const preview = notes(page).getByRole('region', { name: 'Markdown 阅读' })
  await expect(preview.getByRole('heading', { name: '发布准备' })).toBeVisible()
  await expect(preview.locator('article')).toHaveCSS('padding', paperPadding)
  await expect(preview.getByRole('table')).toBeVisible()
  await expect(preview.locator('img')).toHaveCount(0)
  await expect(preview.getByRole('link', { name: '网页' })).toHaveAttribute('rel', 'noopener noreferrer')
  expect(external).toEqual([])
  await notes(page).getByRole('button', { name: '继续编辑', exact: true }).press('Enter')
  await expect(editor(page)).toBeFocused()

  await openLibrary(page)
  await side(page).getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  await expect(editor(page)).toBeFocused()
  await rename(page, '第二篇')
  await edit(page, '# 第二篇正文')
  await side(page).getByRole('button', { name: '发布说明', exact: true }).press('Enter')
  await expect(editor(page)).toContainText('发布准备')
  await openNotes(page)
  await expect(heading(page, '发布说明')).toBeVisible()
  const search = side(page).getByRole('searchbox', { name: '搜索文件夹和文档标题' })
  await search.fill('第二')
  await expect(side(page).getByRole('button', { name: '第二篇 研发目录' })).toBeVisible()
  await side(page).getByRole('button', { name: '第二篇 研发目录' }).press('Enter')
  await action(page, '移动到…')
  const move = page.getByRole('dialog', { name: '移动到文件夹' })
  await move.locator('select').selectOption('')
  await move.getByRole('button', { name: '确认' }).press('Enter')
  await expect(move).toBeHidden()
  await expect(notes(page).getByRole('navigation', { name: '文档路径' }).getByRole('button')).toHaveText(['根目录'])
  await action(page, '移入回收站')
  await page.getByRole('dialog', { name: '移入回收站' }).getByRole('button', { name: '移入回收站' }).press('Enter')
  await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toHaveCount(0)
  await action(page, '回收站')
  const trash = page.getByRole('dialog', { name: '笔记回收站' })
  await trash.getByRole('button', { name: '恢复', exact: true }).press('Enter')
  await expect(trash.getByText('回收站为空')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toBeVisible()
  await side(page).getByRole('button', { name: '第二篇', exact: true }).press('Enter')
  await action(page, '移入回收站')
  await page.getByRole('dialog', { name: '移入回收站' }).getByRole('button', { name: '移入回收站' }).press('Enter')
  await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toHaveCount(0)
  await action(page, '回收站')
  await trash.getByRole('button', { name: '永久删除' }).press('Enter')
  await page.getByRole('dialog', { name: '永久删除' }).getByRole('button', { name: '永久删除' }).press('Enter')
  await expect(trash.getByText('回收站为空')).toBeVisible()
  await openNotes(page)
  await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toHaveCount(0)
})

test('notes style Markdown across editing modes and keep reader overflow inside each block', { tag: ['@notes', '@shared.markdown', '@notes.editor'] }, async ({ page, context }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openNotes(page)
  await notes(page).getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档', exact: true }).press('Enter')

  const code = `const label = "${'示例'.repeat(80)}"\n\n\tconsole.log(label)\n`
  const cells = Array.from({ length: 12 }, (_, index) => `列 ${index + 1}`)
  const source = [
    '# 语法示例',
    '段落带有 `inline` 代码。',
    '> 引用正文',
    `\`\`\`js\n${code}\`\`\``,
    ['| ' + cells.join(' | ') + ' |', '| ' + cells.map(() => '---:').join(' | ') + ' |'].join('\n'),
    '```py\nreturn True\n```',
    '```custom\n未知语言\n```',
  ].join('\n\n')
  await edit(page, source)
  const liveKeyword = editor(page).locator('.md-keyword').getByText('const', { exact: true })
  await expect(liveKeyword).toBeVisible()
  const lightKeyword = await liveKeyword.evaluate(element => getComputedStyle(element).color)
  const liveTable = editor(page).getByRole('region', { name: '表格内容', exact: true })
  const editTable = editor(page).getByRole('button', { name: '编辑表格' })
  const buttonLeft = (await editTable.boundingBox())!.x
  await liveTable.press('End')
  await liveTable.press('ArrowRight')
  await expect(liveTable).toBeFocused()
  await expect.poll(() => liveTable.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  expect((await editTable.boundingBox())!.x).toBe(buttonLeft)
  await editTable.press('Enter')
  await expect(editor(page)).toBeFocused()
  await expect(liveTable).toHaveCount(0)
  const sourceToggle = notes(page).getByRole('button', { name: '源码', exact: true })
  await sourceToggle.press('Enter')
  await expect(editor(page)).toContainText('```js')
  await expect(liveKeyword).toHaveCSS('color', lightKeyword)

  await action(page, '阅读模式')
  const reader = notes(page).getByRole('region', { name: 'Markdown 阅读' })
  const previewCode = reader.getByRole('region', { name: 'JavaScript', exact: true })
  const previewKeyword = previewCode.getByText('const', { exact: true })
  await expect(previewKeyword).toHaveCSS('color', lightKeyword)
  const python = reader.getByRole('region', { name: 'Python', exact: true })
  await expect(python.getByText('return', { exact: true })).toHaveCSS('color', lightKeyword)
  await expect(reader.getByRole('region', { name: 'custom', exact: true })).toContainText('未知语言')
  const table = reader.getByRole('region', { name: '表格内容', exact: true })
  await expect(table.getByRole('columnheader', { name: '列 1', exact: true })).toHaveCSS('text-align', 'right')
  for (const block of [previewCode, table]) {
    await expect.poll(() => block.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
    await block.press('ArrowRight')
    await expect(block).toBeFocused()
    await expect.poll(() => block.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
  }
  expect(await reader.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)

  const copy = reader.getByRole('button', { name: '复制代码', exact: true }).first()
  await copy.press('Enter')
  await expect(copy).toBeFocused()
  await expect(reader.getByRole('status')).toHaveText('已复制')
  expect(await previewCode.locator('code').textContent()).toBe(code)
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied.replace(/\r\n/g, '\n')).toBe(code)

  const navigation = page.getByRole('navigation', { name: '一级导航', exact: true })
  await navigation.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('[data-aye-swatch="nacre"]').click()
  await navigation.getByRole('button', { name: '工作台', exact: true }).press('Enter')
  const notesPage = page.getByRole('button', { name: '笔记文档', exact: true })
  if (!(await notes(page).isVisible())) await notesPage.press('Enter')
  await expect(notes(page)).toBeVisible()
  if (!(await reader.isVisible())) await action(page, '阅读模式')
  await expect(reader).toHaveCSS('color-scheme', 'dark')
  await expect(previewKeyword).not.toHaveCSS('color', lightKeyword)
})

test('notes expand the directory smoothly and keep long documents inside the available space', { tag: '@notes.tree' }, async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 820 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openNotes(page)
  await notes(page).getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  await expect(editor(page)).toBeFocused()
  const layout = notes(page).locator('.notes-layout')
  const directory = directoryToggle(page)
  const scroller = notes(page).locator('.cm-scroller')
  const initial = (await scroller.boundingBox())!
  const fits = () => layout.evaluate(element => {
    const body = element.querySelector('.writing-surface')!.getBoundingClientRect()
    const viewport = element.closest('.workspace-page-content')!
    const padding = parseFloat(getComputedStyle(viewport).paddingBottom)
    return Math.abs(body.bottom + padding - viewport.getBoundingClientRect().bottom)
  })
  await expect.poll(fits).toBeLessThan(1)
  const source = Array.from({ length: 100 }, (_, index) => `正文 ${index + 1}`).join('\n\n')
  await edit(page, source)
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  await expect.poll(fits).toBeLessThan(1)

  const properties = await directory.evaluate(async (button: HTMLButtonElement) => {
    button.click()
    await new Promise(requestAnimationFrame)
    return document.querySelector('.notes-layout')!.getAnimations().map(animation =>
      animation instanceof CSSTransition ? animation.transitionProperty : '')
  })
  expect(properties).toContain('grid-template-columns')
  await expect(notes(page).getByRole('complementary', { name: '文档目录面板' })).toHaveCount(0)
  await expect.poll(async () => (await scroller.boundingBox())!.width).toBeGreaterThan(initial.width + 180)

  await action(page, '阅读模式')
  const reader = notes(page).getByRole('region', { name: 'Markdown 阅读' })
  await expect.poll(() => reader.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
  await expect.poll(fits).toBeLessThan(1)
})

test('entering notes does not animate the initial directory layout', { tag: '@notes.tree' }, async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 820 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await page.evaluate(() => {
    const transitions: string[] = []
    document.addEventListener('transitionrun', event => {
      const target = event.target
      if (target instanceof Element && target.matches('.notes-layout, .notes-directory-track')) {
        transitions.push(`${target.className}:${(event as TransitionEvent).propertyName}`)
      }
    }, true)
    Object.assign(window, { __notesEntryTransitions: transitions })
  })

  await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
  await expect(notes(page)).toBeVisible()
  await expect(notes(page).locator('.notes-layout')).toHaveClass(/\bis-layout-ready\b/)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__notesEntryTransitions') as string[]))
    .toEqual([])
  await expect(page.locator('.workspace-page-content')).toHaveCSS('animation-name', 'none')

  const directory = directoryToggle(page)
  await directory.press('Enter')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  const properties = await page.evaluate(() => document.querySelector('.notes-layout')!.getAnimations().map(animation =>
    animation instanceof CSSTransition ? animation.transitionProperty : ''))
  expect(properties).toContain('grid-template-columns')
})

test('notes round-trip UTF-8 Markdown and a local backup in a narrow window', { tag: '@notes.editor' }, async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openNotes(page)
  await expect(page.getByRole('complementary').getByRole('region', { name: '笔记目录' })).toHaveCount(0)
  await openLibrary(page)
  const drawer = page.getByRole('dialog', { name: '文档目录' })
  await expect(drawer.getByRole('region', { name: '笔记目录' })).toBeVisible()
  expect((await drawer.boundingBox())!.x).toBeGreaterThan(300)
  await page.keyboard.press('Escape')
  await expect(directoryToggle(page)).toBeFocused()
  await openLibrary(page)
  await side(page).getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  await expect(editor(page)).toBeFocused()
  await action(page, '导入 Markdown')
  const source = '# 见面笔记\n\n用 Markdown 保存。\n'
  const modal = page.getByRole('dialog', { name: '导入 Markdown' })
  await modal.locator('input[type=file]').setInputFiles({ name: '见面笔记.md', mimeType: 'text/markdown', buffer: Buffer.from(source) })
  await modal.getByRole('button', { name: '确认' }).press('Enter')
  await expect(modal).toBeHidden()
  await expect(editor(page).getByRole('heading', { name: '见面笔记' })).toBeVisible()
  await expect.poll(() => notes(page).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  async function download(command: string) {
    const [completed] = await Promise.all([page.waitForEvent('download'), action(page, command)])
    const chunks: Buffer[] = []
    for await (const chunk of (await completed.createReadStream())!) chunks.push(chunk)
    return Buffer.concat(chunks)
  }
  expect((await download('导出 Markdown')).toString('utf8')).toBe(source)
  const backup = await download('导出整库备份')
  await rename(page, '恢复前改名')
  await action(page, '从备份恢复')
  const restore = page.getByRole('dialog', { name: '从备份恢复' })
  await restore.locator('input[type=file]').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: backup })
  await restore.getByRole('button', { name: '替换本机笔记' }).press('Enter')
  await expect(restore).toBeHidden()
  await openLibrary(page)
  await expect(side(page).getByRole('button', { name: '恢复前改名', exact: true })).toHaveCount(0)
  await side(page).getByRole('button', { name: '见面笔记', exact: true }).press('Enter')
  await expect(editor(page).getByRole('heading', { name: '见面笔记' })).toBeVisible()
})

test('notes save the latest body when immediately leaving and returning to the page', { tag: '@notes.editor' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  await openNotes(page)
  await notes(page).getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
  await editor(page).fill('切页前的最新正文')
  await navigation.getByRole('button', { name: '日历', exact: true }).press('Enter')
  await expect(notes(page)).toHaveCount(0)
  await navigation.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
  await expect(editor(page)).toContainText('切页前的最新正文')
  await expect(notes(page).getByRole('button', { name: '恢复草稿' })).toHaveCount(0)
  await openNotes(page)
  await expect(editor(page)).toContainText('切页前的最新正文')
})

test('notes preserve unsaved drafts across reload and prevent silent multi-window overwrite', { tag: ['@notes.editor', '@notes.sync'] }, async ({ page, context }) => {
  await page.setViewportSize({ width: 1250, height: 780 })
  await openNotes(page)
  await notes(page).getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  await edit(page, '共同版本')
  const other = await context.newPage()
  await openNotes(other)
  await expect(editor(other)).toContainText('共同版本')
  await page.clock.install()
  await editor(page).fill('本机草稿')
  await page.clock.runFor(160)
  await expect.poll(async () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open('aye.notes')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction('drafts').objectStore('drafts').count()
      request.onsuccess = () => { db.close(); resolve(request.result) }
      request.onerror = () => reject(request.error)
    }
  }))).toBe(1)
  await edit(other, '第二个窗口的保存')
  await editor(page).press('Control+s')
  await expect(notes(page).getByRole('alert').filter({ hasText: '已更新正文' })).toBeVisible()
  await openNotes(page)
  await expect(notes(page).getByRole('button', { name: '恢复草稿' })).toBeVisible()
  await expect(editor(page)).toContainText('第二个窗口的保存')
  await openNotes(other)
  await expect(notes(other).getByRole('button', { name: '恢复草稿' })).toBeVisible()
  await notes(page).getByRole('button', { name: '恢复草稿' }).press('Enter')
  await notes(other).getByRole('button', { name: '恢复草稿' }).press('Enter')
  await expect(editor(page)).toContainText('本机草稿')
  await expect(editor(other)).toContainText('本机草稿')
  await other.clock.install()
  await editor(page).fill('第一个窗口还在编辑')
  await editor(other).fill('第二个窗口也在编辑')
  await page.clock.runFor(160)
  await other.clock.runFor(160)
  await expect.poll(() => page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open('aye.notes')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction('drafts').objectStore('drafts').getAll()
      db.close()
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result.map(draft => draft.markdown).sort())
    }
  }))).toEqual(['第一个窗口还在编辑', '第二个窗口也在编辑'])
  await notes(page).getByRole('button', { name: '另存副本', exact: true }).press('Enter')
  await expect(heading(page, '无标题（副本）')).toBeVisible()
  await expect(editor(page)).toContainText('第一个窗口还在编辑')
})

test('selecting notes keeps the header, surface and directory steady during a slow body read', { tag: ['@notes.editor', '@notes.tree'] }, async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 820 })
  await openNotes(page)
  const folder: NotesEntry = { id: randomUUID(), parentId: null, title: '示例文件夹', kind: 'folder', hash: null, updatedAt: 1, deletedAt: null }
  const short = '短文档内容'
  const slow = '延迟返回的正文'
  const shortHash = createHash('sha256').update(short).digest('hex')
  const slowHash = createHash('sha256').update(slow).digest('hex')
  const longTitle = '特别长的测试标题'.repeat(8)
  const entries: NotesEntry[] = [folder,
    { ...folder, id: randomUUID(), parentId: folder.id, kind: 'document', title: '短标题', hash: shortHash },
    { ...folder, id: randomUUID(), parentId: folder.id, kind: 'document', title: longTitle, hash: slowHash },
  ]
  await action(page, '从备份恢复')
  const restore = page.getByRole('dialog', { name: '从备份恢复' })
  const backup = { format: 'aye-notes', version: 1, entries, bodies: { [shortHash]: short, [slowHash]: slow } }
  await restore.locator('input[type=file]').setInputFiles({ name: 'switch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await restore.getByRole('button', { name: '替换本机笔记' }).press('Enter')
  await expect(restore).toBeHidden()
  await openLibrary(page)
  await side(page).getByRole('button', { name: '展开 示例文件夹', exact: true }).click()
  const row = (name: string) => side(page).getByRole('button', { name, exact: true })
  await row('短标题').press('Enter')
  await expect(editor(page)).toContainText(short)
  const stable = await notes(page).evaluateHandle(root => {
    const nodes = ['.notes-heading .heading-title', '.directory-toggle', '.notes-surface', '.notes-directory-track'].map(selector => root.querySelector(selector)!)
    const position = () => {
      const origin = root.getBoundingClientRect()
      return nodes.map(node => {
        const { x, y, height } = node.getBoundingClientRect()
        return [x - origin.x, y - origin.y, height]
      })
    }
    const initial = position()
    return () => nodes.every(node => root.contains(node)) && position().every((rect, i) => rect.every((value, j) => Math.abs(value - initial[i][j]) < 1))
  })
  // Hold only the target's native body-read completion; do not delay Vue or the directory.
  const held = await page.evaluateHandle(hash => {
    const get = IDBObjectStore.prototype.get
    let pending: IDBRequest | undefined
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key)
      if (this.name === 'bodies' && key === hash) request.addEventListener('success', event => {
        event.stopImmediatePropagation()
        pending = request
      }, { once: true })
      return request
    }
    return { restore: () => { IDBObjectStore.prototype.get = get; pending?.dispatchEvent(new Event('success')) } }
  }, slowHash)
  const loading = notes(page).getByRole('status').filter({ hasText: '正在读取正文…' })
  try {
    await row(longTitle).click()
    await expect(heading(page, longTitle)).toBeVisible()
    await expect(loading).toBeVisible()
    await expect(editor(page)).toHaveCount(0)
    expect(await stable.evaluate(unchanged => unchanged())).toBe(true)

    await row(folder.title).press('Enter')
    await expect(notes(page).getByRole('region', { name: '文件夹内容', exact: true }).getByRole('heading', { name: folder.title })).toBeVisible()
    await expect(row(folder.title)).toBeFocused()
    await expect(loading).toHaveCount(0)
    expect(await stable.evaluate(unchanged => unchanged())).toBe(true)
    await row('短标题').press('Enter')
    await expect(editor(page)).toContainText(short)
  } finally {
    await held.evaluate(probe => probe.restore())
    await held.dispose()
  }
  await expect(editor(page)).toContainText(short)
  await expect(row('短标题')).toBeFocused()
  await expect(loading).toHaveCount(0)
  expect(await stable.evaluate(unchanged => unchanged())).toBe(true)
  await stable.dispose()
})

test('the deepest supported document remains visible and selectable in the right drawer', { tag: '@notes.tree' }, async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openNotes(page)
  const entries: NotesEntry[] = []
  let parentId: string | null = null
  for (let depth = 1; depth <= 12; depth++) {
    const id = randomUUID()
    entries.push({ id, parentId, title: `目录 ${depth}`, kind: 'folder', hash: null, updatedAt: 1, deletedAt: null })
    parentId = id
  }
  const text = '第十二层的内容'
  const hash = createHash('sha256').update(text).digest('hex')
  entries.push({ id: randomUUID(), parentId, title: '最深层文档', kind: 'document', hash, updatedAt: 1, deletedAt: null })
  await action(page, '从备份恢复')
  const restore = page.getByRole('dialog', { name: '从备份恢复' })
  const backup = { format: 'aye-notes', version: 1, entries, bodies: { [hash]: text } }
  await restore.locator('input[type=file]').setInputFiles({ name: 'deep.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await restore.getByRole('button', { name: '替换本机笔记' }).press('Enter')
  await expect(restore).toBeHidden()
  await openLibrary(page)
  for (let depth = 1; depth <= 12; depth++) {
    await side(page).getByRole('button', { name: `展开 目录 ${depth}`, exact: true }).click()
  }
  const surface = notes(page).locator('.notes-surface')
  const original = (await surface.boundingBox())!
  const document = side(page).getByRole('button', { name: '最深层文档', exact: true })
  await expect.poll(() => document.locator('.tree-label').evaluate(label => label.clientWidth)).toBeGreaterThan(60)
  await document.click()
  await expect(editor(page)).toContainText(text)
  expect((await surface.boundingBox())!.y).toBeCloseTo(original.y, 0)
  expect(await notes(page).evaluate(pane => pane.scrollWidth <= pane.clientWidth)).toBe(true)
})

test('notes sync compares first-use libraries, merges independent edits and resolves a document conflict', { tag: '@notes.sync' }, async ({ page }) => {
  await page.setViewportSize({ width: 1320, height: 820 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const hash = (body: string) => createHash('sha256').update(body).digest('hex')
  const note = (title: string, body: string): NotesEntry => ({
    id: randomUUID(), parentId: null, title, updatedAt: 100, deletedAt: null, kind: 'document', hash: hash(body),
  })
  let online = true
  let loseReceipt = false
  let holdReceipt: (() => Promise<void>) | undefined
  let holdCatalogRead: Promise<void> | undefined
  const initial = note('云端文档', '# 云端版本')
  let server: NotesCatalog = { revision: 1, entries: [initial] }
  const bodies = new Map([[initial.hash!, '# 云端版本']])
  await page.route('**/api/v1/login', route => route.fulfill({
    json: { token: 'a'.repeat(43), user: { id: 'notes-user', username: 'notes', nickname: '云笔记测试', role: 'member' } },
  }))
  await page.route('**/api/v1/project-todos', route => route.fulfill({ json: { revision: 0, projects: [] } }))
  await page.route('**/api/v1/notes/**', async route => {
    if (!online) return route.abort('internetdisconnected')
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith('/body')) {
      if (request.method() === 'GET') return route.fulfill({ json: { markdown: bodies.get(url.searchParams.get('hash')!) } })
      const { hash: contentHash, markdown } = request.postDataJSON()
      expect(contentHash).toBe(hash(markdown))
      bodies.set(contentHash, markdown)
      return route.fulfill({ json: { status: 'saved' } })
    }
    if (request.method() === 'GET') {
      await holdCatalogRead
      return route.fulfill({ json: server })
    }
    const update = request.postDataJSON() as NotesCatalog
    expect(update.revision).toBe(server.revision)
    server = { revision: server.revision + 1, entries: update.entries }
    const committed = server
    const hold = holdReceipt
    holdReceipt = undefined
    if (hold) await hold()
    if (loseReceipt) { loseReceipt = false; return route.abort('connectionreset') }
    return route.fulfill({ json: { status: 'saved', catalog: committed } })
  })
  await openNotes(page)
  await notes(page).getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  await expect(editor(page)).toBeFocused()
  await rename(page, '本机文档')
  await edit(page, '# 本机正文')
  await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
  const login = page.getByRole('dialog', { name: 'Aye App' })
  await login.getByLabel('用户名').fill('notes')
  await login.getByLabel('密码').fill('fixture-password')
  await login.getByRole('button', { name: '登录工作台' }).press('Enter')
  const conflict = notes(page).getByRole('dialog', { name: '笔记同步冲突' })
  await expect(conflict.getByText('本机和云端已有不同的笔记目录。')).toBeVisible()
  await conflict.press('Escape')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '设置', exact: true }).press('Enter')
  await page.getByRole('navigation', { name: '设置二级导航' }).getByRole('button', { name: '账号', exact: true }).press('Enter')
  const syncSettings = page.getByRole('region', { name: '数据同步', exact: true })
  await expect(syncSettings.getByRole('status')).toHaveText('待确认')
  await syncSettings.getByRole('button', { name: '处理笔记冲突' }).press('Enter')
  await expect(conflict).toBeVisible()
  await conflict.press('Escape')
  const indicator = page.locator('.workspace-toolbar .workspace-sync')
  const conflictAction = indicator.getByRole('button', { name: '同步待确认，处理笔记同步冲突' })
  await conflictAction.press('Enter')
  await expect(conflict).toBeVisible()
  await conflict.press('Escape')
  await expect(conflictAction).toBeFocused()
  await conflictAction.press('Enter')
  await expect(conflict.getByText('本机文档', { exact: true })).toBeVisible()
  await expect(conflict.getByText('云端文档', { exact: true })).toBeVisible()
  await conflict.getByRole('button', { name: '查看本机目录中的本机文档' }).press('Enter')
  await expect(conflict.getByText('# 本机正文', { exact: true })).toBeVisible()
  await conflict.getByRole('button', { name: '选择云端目录' }).press('Enter')
  await conflict.getByRole('button', { name: '确认使用该目录' }).press('Enter')
  await expect(conflict).toBeHidden()
  await expect(indicator.getByRole('status')).toHaveText('已同步')
  await expect(notes(page).getByText('已同步', { exact: true })).toHaveCount(0)
  await expect(indicator.getByRole('status')).toHaveText('')
  const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
  await navigation.getByRole('button', { name: '日历', exact: true }).press('Enter')
  await navigation.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
  let releaseCatalogRead = () => {}
  holdCatalogRead = new Promise<void>(resolve => { releaseCatalogRead = resolve })
  const catalogRead = page.waitForRequest(request => request.method() === 'GET' && request.url().endsWith('/notes/catalog'))
  const noChange = page.waitForResponse(response => response.request().method() === 'GET' && response.url().endsWith('/notes/catalog'))
  try {
    await navigation.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
    await catalogRead
    await expect(indicator.getByRole('status')).toHaveText('')
    await expect(indicator.locator('.workspace-sync-content')).toHaveCount(0)
  } finally {
    holdCatalogRead = undefined
    releaseCatalogRead()
  }
  await noChange
  const manualCheck = page.waitForResponse(response => response.request().method() === 'GET' && response.url().endsWith('/notes/catalog'))
  await action(page, '立即同步笔记')
  await manualCheck
  await expect(indicator.getByRole('status')).toHaveText('')
  const cloudDocument = side(page).getByRole('button', { name: '云端文档', exact: true })
  await cloudDocument.press('Enter')
  await expect(editor(page)).toContainText('云端版本')

  online = false
  await edit(page, '离线修改云端文档')
  const remote = note('在另一端新增', '新增的远端正文')
  bodies.set(remote.hash!, '新增的远端正文')
  server = { revision: server.revision + 1, entries: [...server.entries, remote] }
  online = true
  loseReceipt = true
  await action(page, '立即同步笔记')
  await expect(side(page).getByRole('button', { name: '在另一端新增', exact: true })).toBeVisible()
  expect(bodies.get(server.entries.find(item => item.id === initial.id)!.hash!)).toBe('离线修改云端文档')

  online = false
  await edit(page, '冲突中的本机内容')
  const cloudBody = '冲突中的云端内容'
  bodies.set(hash(cloudBody), cloudBody)
  server = { revision: server.revision + 1, entries: server.entries.map(item =>
    item.kind === 'document' && item.id === initial.id ? { ...item, hash: hash(cloudBody) } : item) }
  online = true
  await action(page, '立即同步笔记')
  await conflict.getByRole('button', { name: '比较正文' }).press('Enter')
  await expect(conflict.getByText('冲突中的本机内容', { exact: true })).toBeVisible()
  await expect(conflict.getByText('冲突中的云端内容', { exact: true })).toBeVisible()
  await conflict.locator('select').selectOption('cloud')
  await conflict.getByRole('button', { name: '应用所选版本' }).press('Enter')
  await expect(conflict).toBeHidden()
  await expect(editor(page)).toContainText(cloudBody)

  let release = () => {}
  const delayed = new Promise<void>(resolve => { release = resolve })
  holdReceipt = () => delayed
  await edit(page, '等待保存回执')
  const captured = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/notes/catalog'))
  await action(page, '立即同步笔记')
  await captured
  try {
    await expect(indicator.getByRole('status')).toHaveText('同步中')
    await edit(page, '等待期间的后续编辑')
  }
  finally { release() }
  await expect.poll(() => bodies.get(server.entries.find(item => item.id === initial.id)!.hash!)).toBe('等待期间的后续编辑')
  await expect(conflict).toBeHidden()

  const folder: NotesEntry = { id: randomUUID(), parentId: null, title: '同步中的文件夹', updatedAt: 101, deletedAt: null, kind: 'folder', hash: null }
  server = { revision: server.revision + 1, entries: [folder, ...server.entries.map(item => item.id === initial.id ? { ...item, parentId: folder.id } : item)] }
  await action(page, '立即同步笔记')
  const folderButton = side(page).getByRole('button', { name: folder.title, exact: true })
  await folderButton.press('Enter')
  await expect(indicator.getByRole('status')).toHaveText('已同步')
  online = false
  await action(page, '移入回收站')
  await page.getByRole('dialog', { name: '移入回收站' }).getByRole('button', { name: '移入回收站' }).press('Enter')
  await expect(folderButton).toHaveCount(0)
  const updated = '另一端刚编辑的正文'
  bodies.set(hash(updated), updated)
  server = { revision: server.revision + 1, entries: server.entries.map(item =>
    item.id === initial.id && item.kind === 'document' ? { ...item, hash: hash(updated) } : item) }
  online = true
  await action(page, '立即同步笔记')
  await expect(conflict.getByText('一端删除了文件夹，另一端修改了其中的内容。', { exact: false })).toBeVisible()
  expect(server.entries.find(item => item.id === folder.id)?.deletedAt).toBeNull()
  await conflict.getByRole('button', { name: '选择云端目录' }).press('Enter')
  await conflict.getByRole('button', { name: '确认使用该目录' }).press('Enter')
  await expect(conflict).toBeHidden()
  await expect(folderButton).toBeVisible()

  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '设置', exact: true }).press('Enter')
  await expect(notes(page)).toHaveCount(0)
  const unexpectedRead = page.waitForRequest(request => request.url().endsWith('/notes/catalog'), { timeout: 750 })
    .then(() => true, () => false)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect(await unexpectedRead).toBe(false)
})

test('a delayed notes response cannot replace the next account library', { tag: '@notes.sync' }, async ({ page }) => {
  const firstToken = 'a'.repeat(43)
  const secondToken = 'b'.repeat(43)
  const document = (title: string, markdown: string) => ({
    id: randomUUID(), parentId: null, title, updatedAt: 100, deletedAt: null, kind: 'document' as const,
    hash: createHash('sha256').update(markdown).digest('hex'),
  })
  const first = document('旧账号笔记', '第一份正文')
  const second = document('新账号笔记', '第二份正文')
  let release = () => {}
  const delayed = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v1/login', route => {
    const { username } = route.request().postDataJSON()
    return route.fulfill({ json: { token: username === 'first' ? firstToken : secondToken,
      user: { id: username, username, nickname: username, role: 'member' } } })
  })
  await page.route('**/api/v1/logout', route => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/v1/project-todos', route => route.fulfill({ json: { revision: 0, projects: [] } }))
  const bodyReads: string[] = []
  await page.route('**/api/v1/notes/**', async route => {
    const old = route.request().headers().authorization === `Bearer ${firstToken}`
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/catalog')) {
      if (old) await delayed
      return route.fulfill({ json: { revision: 1, entries: [old ? first : second] } })
    }
    bodyReads.push(url.searchParams.get('hash') ?? '')
    return route.fulfill({ json: { markdown: old ? '第一份正文' : '第二份正文' } })
  })
  async function signIn(username: string) {
    await page.getByRole('button', { name: '账号登录', exact: true }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Aye App' })
    await dialog.getByLabel('用户名').fill(username)
    await dialog.getByLabel('密码').fill('fixture-password')
    await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')
    await expect(dialog).toBeHidden()
  }
  await page.setViewportSize({ width: 1320, height: 820 })
  await openNotes(page)
  const request = page.waitForRequest(item => item.url().endsWith('/notes/catalog'))
  await signIn('first')
  await request
  try {
    await page.getByRole('button', { name: '我的账号：first' }).press('Enter')
    await page.getByRole('button', { name: '退出登录' }).press('Enter')
    await expect(page.getByRole('button', { name: '账号登录', exact: true }).first()).toBeVisible()
    await signIn('second')
    await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台', exact: true }).press('Enter')
    await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
  } finally { release() }
  await expect(side(page).getByRole('button', { name: '新账号笔记', exact: true })).toBeVisible()
  await expect(side(page).getByRole('button', { name: '旧账号笔记', exact: true })).toHaveCount(0)
  expect(bodyReads).toEqual([second.hash])
})
