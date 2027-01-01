import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { NotesCatalog, NotesEntry } from '../../app/src/contracts/notes'
import { applyNoteEdit, installNoteReads } from './fixtures/desktop-notes'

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
async function libraryAction(page: Page, title: string) {
    await openLibrary(page)
    await side(page).getByRole('button', { name: '管理笔记库' }).click()
    await page.getByRole('menuitem', { name: title, exact: true }).press('Enter')
}
async function documentAction(page: Page, title: string) {
    await openLibrary(page)
    await side(page).locator('.tree-row[aria-current="true"]').press('Shift+F10')
    await page.getByRole('menuitem', { name: title, exact: true }).press('Enter')
}
async function openLibrary(page: Page) {
    if (!(await side(page).count())) await directoryToggle(page).press('Enter')
    await expect(side(page)).toBeVisible()
}
async function directoryCreate(page: Page, kind: '新增文档' | '新增文件夹', title?: string) {
    await openLibrary(page)
    await side(page)
        .locator('.library-heading')
        .getByRole('button', { name: /中新增$/ })
        .press('Enter')
    await page.getByRole('menuitem', { name: kind }).click()
    const field = side(page).getByRole('textbox', { name: '名称', exact: true })
    if (title) await field.fill(title)
    await field.press('Enter')
    await expect(field).toHaveCount(0)
    // 创建文档会异步把焦点移回正文，等交接完成再操作下一次目录菜单。
    if (kind === '新增文档') await expect(editor(page)).toBeFocused()
}
async function createFolder(page: Page, title: string) {
    await directoryCreate(page, '新增文件夹', title)
    await side(page).getByRole('button', { name: title, exact: true }).press('Shift+F10')
    await page.getByRole('menuitem', { name: '查看文件夹内容' }).click()
}
async function rename(page: Page, title: string) {
    await documentAction(page, '重命名')
    const field = side(page).getByRole('textbox', { name: '名称', exact: true })
    await field.fill(title)
    await field.press('Enter')
    await expect(field).toHaveCount(0)
}

async function edit(page: Page, markdown: string) {
    const resume = notes(page).getByRole('button', { name: '继续编辑', exact: true })
    if (await resume.isVisible()) await resume.press('Enter')
    await editor(page).fill(markdown)
    await editor(page).press('Control+s')
    const hash = createHash('sha256').update(markdown).digest('hex')
    await expect
        .poll(() =>
            page.evaluate(
                () =>
                    new Promise<string | undefined>((resolve, reject) => {
                        const { selected } = JSON.parse(localStorage.getItem('aye.notes.preferences') ?? '{}')
                        const open = indexedDB.open('aye.notes')
                        open.onerror = () => reject(open.error)
                        open.onsuccess = () => {
                            const db = open.result
                            const request = db.transaction('library').objectStore('library').get('current')
                            db.close()
                            request.onerror = () => reject(request.error)
                            request.onsuccess = () =>
                                resolve(
                                    request.result?.entries.find((entry: NotesEntry) => entry.id === selected)?.hash,
                                )
                        }
                    }),
            ),
        )
        .toBe(hash)
}

test(
    'notes create, preview safely, switch, reload, search, move and recover from trash',
    { tag: ['@shared.markdown', '@notes.editor', '@notes.tree'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1320, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const external: string[] = []
        await page.route('https://notes-preview.invalid/**', (route) => {
            external.push(route.request().url())
            return route.abort()
        })
        await openNotes(page)
        await expect(heading(page, '笔记文档')).toHaveCSS('font-size', '18px')
        await createFolder(page, '研发目录')
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')
        await expect(editor(page)).toBeFocused()
        await expect(notes(page).locator('.markdown-editor')).toHaveCSS('outline-style', 'none')
        await expect(notes(page).locator('.cm-editor')).toHaveCSS('outline-style', 'none')
        await rename(page, '发布说明')
        await edit(
            page,
            '# 发布准备\n\n| 项目 | 状态 |\n| --- | --- |\n| 文档 | ~~旧~~ |\n\n![站外图](https://notes-preview.invalid/pixel)\n\n<img src="https://notes-preview.invalid/html">\n\n[网页](https://example.com)',
        )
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
        const paperPadding = await editor(page).evaluate((element) => getComputedStyle(element).padding)
        const inset = await editor(page).evaluate((element) => parseFloat(getComputedStyle(element).paddingLeft))
        expect(inset).toBeGreaterThanOrEqual(20)
        expect(inset).toBeLessThanOrEqual(44)
        await expect(panel.locator(':scope > svg.panel-corner')).toHaveCount(4)
        await expect(panel.locator(':scope > footer')).toHaveCount(0)
        await expect(notes(page).getByText('已保存到本机', { exact: true })).toHaveCount(0)
        const pathNav = notes(page).getByRole('navigation', { name: '文档路径' })
        await expect(pathNav.getByRole('button')).toHaveText(['根目录', '研发目录'])
        await expect(heading(page, '发布说明')).toHaveCSS('font-size', '18px')
        await expect(pathNav).toHaveCSS('font-size', '12px')
        expect((await pathNav.boundingBox())!.x).toBeGreaterThan((await heading(page, '发布说明').boundingBox())!.x)
        const selectedRow = pane.getByRole('button', { name: '发布说明', exact: true })
        await expect(selectedRow).toHaveAttribute('aria-current', 'true')
        await expect(selectedRow.locator('..')).toHaveCSS('box-shadow', 'none')
        await expect(selectedRow.locator('..')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(
            notes(page)
                .locator('.notes-heading')
                .getByRole('button', { name: /笔记操作|重命名文档/ }),
        ).toHaveCount(0)
        await expect(directory).toHaveText('')
        await expect(directory).toHaveAccessibleName('收起目录')
        const directoryIcon = directory.locator('svg[aria-hidden=true]')
        await expect(directoryIcon).toHaveCSS('scale', '-1 1')
        const widthWithDirectory = (await writing.boundingBox())!.width
        expect((await pane.boundingBox())!.x).toBeGreaterThan((await writing.boundingBox())!.x)
        await expect
            .poll(() =>
                pane.evaluate((element) =>
                    Math.abs(
                        element.getBoundingClientRect().top -
                            document.querySelector('.writing-surface')!.getBoundingClientRect().top,
                    ),
                ),
            )
            .toBeLessThan(1)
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

        await notes(page).getByRole('button', { name: '阅读模式', exact: true }).click()
        const preview = notes(page).getByRole('region', { name: 'Markdown 阅读' })
        await expect(preview).toBeFocused()
        await expect(preview.getByRole('heading', { name: '发布准备' })).toBeVisible()
        await expect(preview.locator('article')).toHaveCSS('padding', paperPadding)
        await expect(preview.getByRole('table')).toBeVisible()
        await expect(preview.locator('img')).toHaveCount(0)
        await expect(preview.getByRole('link', { name: '网页' })).toHaveAttribute('rel', 'noopener noreferrer')
        expect(external).toEqual([])
        await notes(page).getByRole('button', { name: '继续编辑', exact: true }).press('Enter')
        await expect(editor(page)).toBeFocused()

        await openLibrary(page)
        await directoryCreate(page, '新增文档')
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
        await documentAction(page, '移动到…')
        const move = page.getByRole('dialog', { name: '移动到文件夹' })
        await move.locator('select').selectOption('')
        await move.getByRole('button', { name: '确认' }).press('Enter')
        await expect(move).toBeHidden()
        await expect(notes(page).getByRole('navigation', { name: '文档路径' }).getByRole('button')).toHaveText([
            '根目录',
        ])
        await documentAction(page, '移入回收站')
        await page
            .getByRole('dialog', { name: '移入回收站' })
            .getByRole('button', { name: '移入回收站' })
            .press('Enter')
        await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toHaveCount(0)
        await libraryAction(page, '回收站')
        const trash = page.getByRole('dialog', { name: '笔记回收站' })
        await trash.getByRole('button', { name: '恢复', exact: true }).press('Enter')
        await expect(trash.getByText('回收站为空')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toBeVisible()
        await side(page).getByRole('button', { name: '第二篇', exact: true }).press('Enter')
        await documentAction(page, '移入回收站')
        await page
            .getByRole('dialog', { name: '移入回收站' })
            .getByRole('button', { name: '移入回收站' })
            .press('Enter')
        await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toHaveCount(0)
        await libraryAction(page, '回收站')
        await trash.getByRole('button', { name: '永久删除' }).press('Enter')
        await page.getByRole('dialog', { name: '永久删除' }).getByRole('button', { name: '永久删除' }).press('Enter')
        await expect(trash.getByText('回收站为空')).toBeVisible()
        await openNotes(page)
        await expect(side(page).getByRole('button', { name: '第二篇', exact: true })).toHaveCount(0)
    },
)

test(
    'notes style Markdown across editing modes and keep reader overflow inside each block',
    { tag: ['@notes', '@shared.markdown', '@notes.editor'] },
    async ({ page, context }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await openNotes(page)
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')

        const code = `const label = "${'示例'.repeat(80)}"\n\n\tconsole.log(label)\n`
        const cells = Array.from({ length: 12 }, (_, index) => `列 ${index + 1}`)
        const source = [
            '# 语法示例',
            '段落带有 `inline` 代码。',
            '> 引用正文',
            `\`\`\`js\n${code}\`\`\``,
            '```txt\n工作台 Aye 记事\n```',
            ['| ' + cells.join(' | ') + ' |', '| ' + cells.map(() => '---:').join(' | ') + ' |'].join('\n'),
            '```py\nreturn True\n```',
            '```custom\n未知语言\n```',
        ].join('\n\n')
        await edit(page, source)
        const liveKeyword = editor(page).locator('.md-keyword').getByText('const', { exact: true })
        await expect(liveKeyword).toBeVisible()
        const readingFont = await editor(page).evaluate((el) => getComputedStyle(el).fontFamily)
        expect(readingFont).toContain('Zhijian Rounded SC')
        await expect(editor(page).getByText('工作台 Aye 记事')).toHaveCSS('font-family', readingFont)
        await expect(editor(page).locator('.cm-markdown-inline-code')).toHaveCSS('font-family', readingFont)
        await expect(liveKeyword).toHaveCSS('font-family', /Consolas.*Zhijian Rounded SC/)
        const lightKeyword = await liveKeyword.evaluate((element) => getComputedStyle(element).color)
        const liveTable = editor(page).getByRole('region', { name: '表格内容', exact: true })
        const editTable = editor(page).getByRole('button', { name: '编辑表格' })
        const buttonLeft = (await editTable.boundingBox())!.x
        await liveTable.press('End')
        await liveTable.press('ArrowRight')
        await expect(liveTable).toBeFocused()
        await expect.poll(() => liveTable.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
        expect((await editTable.boundingBox())!.x).toBe(buttonLeft)
        await editTable.press('Enter')
        await expect(editor(page)).toBeFocused()
        await expect(liveTable).toHaveCount(0)
        const sourceToggle = notes(page).getByRole('button', { name: '源码', exact: true })
        await sourceToggle.press('Enter')
        await expect(editor(page)).toContainText('```js')
        await expect(editor(page)).toHaveCSS('font-family', /Consolas.*Zhijian Rounded SC/)
        await expect(liveKeyword).toHaveCSS('color', lightKeyword)

        await notes(page).getByRole('button', { name: '阅读模式', exact: true }).click()
        const reader = notes(page).getByRole('region', { name: 'Markdown 阅读' })
        const previewCode = reader.getByRole('region', { name: 'JavaScript', exact: true })
        await expect(reader.getByRole('region', { name: 'txt' }).locator('code')).toHaveCSS('font-family', readingFont)
        await expect(reader.getByText('inline', { exact: true })).toHaveCSS('font-family', readingFont)
        const previewKeyword = previewCode.getByText('const', { exact: true })
        await expect(previewKeyword).toHaveCSS('color', lightKeyword)
        const python = reader.getByRole('region', { name: 'Python', exact: true })
        await expect(python.getByText('return', { exact: true })).toHaveCSS('color', lightKeyword)
        await expect(reader.getByRole('region', { name: 'custom', exact: true })).toContainText('未知语言')
        const table = reader.getByRole('region', { name: '表格内容', exact: true })
        await expect(table.getByRole('columnheader', { name: '列 1', exact: true })).toHaveCSS('text-align', 'right')
        for (const block of [previewCode, table]) {
            await expect.poll(() => block.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
            await block.press('ArrowRight')
            await expect(block).toBeFocused()
            await expect.poll(() => block.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
        }
        expect(await reader.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)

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
        if (!(await reader.isVisible()))
            await notes(page).getByRole('button', { name: '阅读模式', exact: true }).click()
        await expect(reader).toHaveCSS('color-scheme', 'dark')
        await expect(previewKeyword).not.toHaveCSS('color', lightKeyword)
    },
)

test(
    'note typography, dividers and task markers stay consistent without changing the source',
    { tag: ['@notes.editor', '@shared.markdown'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await openNotes(page)
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')
        const source = [
            '# 采声日记',
            '',
            '## 清单',
            '',
            '> 第一行',
            '> 第二行',
            '',
            '**重点** 和 [链接](https://example.com)',
            '',
            '---',
            '',
            '- [X] 已录音',
            '- [ ] 待整理',
            '  - 核对录音日期',
            '- [x](https://example.com)',
            '- `[x]` 代码',
            '',
            '结束',
        ].join('\n')
        await edit(page, source)
        const live = editor(page)
        await live.press('Control+Home')
        const title = live.getByRole('heading', { level: 1 })
        const liveBounds = (await title.boundingBox())!
        const section = live.getByRole('heading', { level: 2 })
        const quote = live.locator('.cm-quote-start')
        expect(await section.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThan(10)
        expect(await quote.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThan(30)
        await expect(live.locator('.cm-markdown-quote')).toHaveCount(2)
        await expect(live.locator('.cm-markdown-divider')).toHaveCount(1)
        await expect(live.locator('.md-task-marker')).toHaveCount(2)
        await expect(live.getByRole('img', { name: '已完成' })).toHaveCount(1)
        await live.getByText('待整理', { exact: false }).click()
        await expect(live).toContainText('- [ ] 待整理')
        await notes(page).getByRole('button', { name: '源码', exact: true }).press('Enter')
        expect(await live.locator('.cm-line').allTextContents()).toEqual(source.split('\n'))
        await notes(page).getByRole('button', { name: '阅读模式', exact: true }).click()
        const reader = notes(page).getByRole('region', { name: 'Markdown 阅读' })
        const articleTitle = reader.getByRole('heading', { level: 1 })
        await expect(articleTitle).toBeVisible()
        const readBounds = (await articleTitle.boundingBox())!
        expect(readBounds.x).toBeCloseTo(liveBounds.x, 0)
        expect(readBounds.width).toBeCloseTo(liveBounds.width, 0)
        await expect(reader.getByRole('separator')).toHaveCount(1)
        await expect(reader.getByRole('img', { name: '已完成' })).toHaveCount(1)
        await expect(reader.getByRole('img', { name: '未完成' })).toHaveCount(1)
        expect(
            await reader.locator('li > ul').evaluate((list) => {
                const style = getComputedStyle(list)
                return parseFloat(style.marginTop) / parseFloat(style.fontSize)
            }),
        ).toBeLessThan(0.5)
        await expect(reader.getByRole('link', { name: 'x', exact: true })).toBeVisible()
        await expect(reader.locator('code')).toHaveText('[x]')
        await expect(reader.locator('strong')).toHaveCSS('text-decoration-line', 'none')
        await expect(reader.locator('strong')).not.toHaveCSS('background-image', 'none')
        await expect(reader.getByRole('link', { name: '链接' })).toHaveCSS('text-decoration-line', 'underline')
    },
)

test(
    'notes expand the directory smoothly and keep long documents inside the available space',
    { tag: '@notes.tree' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1320, height: 900 })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await openNotes(page)
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')
        await expect(editor(page)).toBeFocused()
        const layout = notes(page).locator('.notes-layout')
        const directory = directoryToggle(page)
        const scroller = notes(page).locator('.cm-scroller')
        const initial = (await scroller.boundingBox())!
        const fits = () =>
            layout.evaluate((element) => {
                const body = element.querySelector('.writing-surface')!.getBoundingClientRect()
                const viewport = element.closest('.workspace-page-content')!
                const padding = parseFloat(getComputedStyle(viewport).paddingBottom)
                return Math.abs(body.bottom + padding - viewport.getBoundingClientRect().bottom)
            })
        await expect.poll(fits).toBeLessThan(1)
        const source = Array.from({ length: 100 }, (_, index) => `正文 ${index + 1}`).join('\n\n')
        await edit(page, source)
        await expect.poll(() => scroller.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
        await expect.poll(fits).toBeLessThan(1)

        const properties = await directory.evaluate(async (button: HTMLButtonElement) => {
            button.click()
            await new Promise(requestAnimationFrame)
            return document
                .querySelector('.notes-layout')!
                .getAnimations()
                .map((animation) => (animation instanceof CSSTransition ? animation.transitionProperty : ''))
        })
        expect(properties).toContain('grid-template-columns')
        await expect(notes(page).getByRole('complementary', { name: '文档目录面板' })).toHaveCount(0)
        await expect.poll(async () => (await scroller.boundingBox())!.width).toBeGreaterThan(initial.width + 180)

        await notes(page).getByRole('button', { name: '阅读模式', exact: true }).click()
        const reader = notes(page).getByRole('region', { name: 'Markdown 阅读' })
        await expect.poll(() => reader.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
        await expect.poll(fits).toBeLessThan(1)
    },
)

test('entering notes does not animate the initial directory layout', { tag: '@notes.tree' }, async ({ page }) => {
    await page.setViewportSize({ width: 1320, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/')
    await page.evaluate(() => {
        const transitions: string[] = []
        document.addEventListener(
            'transitionrun',
            (event) => {
                const target = event.target
                if (target instanceof Element && target.matches('.notes-layout, .notes-directory-track')) {
                    transitions.push(`${target.className}:${(event as TransitionEvent).propertyName}`)
                }
            },
            true,
        )
        Object.assign(window, { __notesEntryTransitions: transitions })
    })

    await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
    await expect(notes(page)).toBeVisible()
    await expect(notes(page).locator('.notes-layout')).toHaveClass(/\bis-layout-ready\b/)
    await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__notesEntryTransitions') as string[])).toEqual([])
    await expect(page.locator('.workspace-page-content')).toHaveCSS('animation-name', 'none')

    const directory = directoryToggle(page)
    await directory.press('Enter')
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    const properties = await page.evaluate(() =>
        document
            .querySelector('.notes-layout')!
            .getAnimations()
            .map((animation) => (animation instanceof CSSTransition ? animation.transitionProperty : '')),
    )
    expect(properties).toContain('grid-template-columns')
})

test(
    'notes round-trip UTF-8 Markdown and a local backup in a narrow window',
    { tag: '@notes.editor' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await openNotes(page)
        await notes(page).evaluate((node) => {
            node.style.maxInlineSize = '650px'
        })
        await expect(page.getByRole('complementary').getByRole('region', { name: '笔记目录' })).toHaveCount(0)
        await openLibrary(page)
        const drawer = page.getByRole('dialog', { name: '文档目录' })
        await expect(drawer.getByRole('region', { name: '笔记目录' })).toBeVisible()
        expect((await drawer.boundingBox())!.x).toBeGreaterThan(300)
        await page.keyboard.press('Escape')
        await expect(directoryToggle(page)).toBeFocused()
        await openLibrary(page)
        await directoryCreate(page, '新增文档')
        await libraryAction(page, '导入 Markdown')
        const source = '# 见面笔记\n\n用 Markdown 保存。\n'
        const modal = page.getByRole('dialog', { name: '导入 Markdown' })
        await modal
            .locator('input[type=file]')
            .setInputFiles({ name: '见面笔记.md', mimeType: 'text/markdown', buffer: Buffer.from(source) })
        await modal.getByRole('button', { name: '确认' }).press('Enter')
        await expect(modal).toBeHidden()
        await expect(editor(page).getByRole('heading', { name: '见面笔记' })).toBeVisible()
        await expect
            .poll(() => notes(page).evaluate((element) => element.scrollWidth <= element.clientWidth))
            .toBe(true)
        async function download(command: string) {
            const [completed] = await Promise.all([
                page.waitForEvent('download'),
                command === '导出 Markdown' ? documentAction(page, command) : libraryAction(page, command),
            ])
            const chunks: Buffer[] = []
            for await (const chunk of (await completed.createReadStream())!) chunks.push(chunk)
            return Buffer.concat(chunks)
        }
        expect((await download('导出 Markdown')).toString('utf8')).toBe(source)
        const backup = await download('导出整库备份')
        await rename(page, '恢复前改名')
        await libraryAction(page, '从备份恢复')
        const restore = page.getByRole('dialog', { name: '从备份恢复' })
        await restore
            .locator('input[type=file]')
            .setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: backup })
        await restore.getByRole('button', { name: '替换本机笔记' }).press('Enter')
        await expect(restore).toBeHidden()
        await openLibrary(page)
        await expect(side(page).getByRole('button', { name: '恢复前改名', exact: true })).toHaveCount(0)
        await side(page).getByRole('button', { name: '见面笔记', exact: true }).press('Enter')
        await expect(editor(page).getByRole('heading', { name: '见面笔记' })).toBeVisible()
    },
)

test(
    'notes save the latest body when immediately leaving and returning to the page',
    { tag: '@notes.editor' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.install()
        await openNotes(page)
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')
        const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
        await editor(page).fill('切页前的最新正文')
        await navigation.getByRole('button', { name: '日历', exact: true }).press('Enter')
        await expect(notes(page)).toHaveCount(0)
        await navigation.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
        await expect(editor(page)).toContainText('切页前的最新正文')
        await expect(notes(page).getByRole('button', { name: '恢复草稿' })).toHaveCount(0)
        await openNotes(page)
        await expect(editor(page)).toContainText('切页前的最新正文')
    },
)

test(
    'notes restore the editor viewport and selection only for the same saved version',
    { tag: '@notes.editor' },
    async ({ page, context }) => {
        await openNotes(page)
        await notes(page).getByRole('button', { name: '新增文档', exact: true }).first().press('Enter')
        const body = editor(page)
        await expect(body).toBeFocused()
        await page.keyboard.insertText(Array.from({ length: 100 }, (_, i) => '正文 ' + i).join('\n'))
        await body.press('Control+End')
        await body.press('Shift+Home')
        const scroll = () =>
            notes(page)
                .locator('.cm-scroller')
                .evaluate((el) => el.scrollTop)
        await expect.poll(scroll).toBeGreaterThan(500)
        const top = await scroll()
        const nav = page.getByRole('navigation', { name: '工作台二级导航' })
        const calendar = nav.getByRole('button', { name: '日历', exact: true })
        const back = nav.getByRole('button', { name: '笔记文档', exact: true })
        await calendar.press('Enter')
        await expect(body).toHaveCount(0)
        await back.press('Enter')
        await expect(body).toBeVisible()
        await expect.poll(async () => Math.abs((await scroll()) - top)).toBeLessThan(2)
        await expect(back).toBeFocused()
        await body.focus()
        await page.keyboard.type('replaced')
        await expect(body).toContainText('replaced')
        await expect(body).not.toContainText('正文 99')
        await calendar.press('Enter')
        await expect(body).toHaveCount(0)
        const other = await context.newPage()
        await openNotes(other)
        await editor(other).press('Control+a')
        await editor(other).press('Backspace')
        await edit(other, '另一窗口的新正文')
        await other.close()
        await back.press('Enter')
        await expect(body).toHaveText('另一窗口的新正文')
        expect(await scroll()).toBe(0)
    },
)

test(
    'notes preserve unsaved drafts across reload and prevent silent multi-window overwrite',
    { tag: ['@notes.editor', '@notes.sync'] },
    async ({ page, context }) => {
        await page.setViewportSize({ width: 1250, height: 900 })
        await openNotes(page)
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')
        await edit(page, '共同版本')
        const other = await context.newPage()
        await openNotes(other)
        await expect(editor(other)).toContainText('共同版本')
        await page.clock.install()
        await editor(page).fill('本机草稿')
        await page.clock.runFor(160)
        await expect
            .poll(async () =>
                page.evaluate(
                    () =>
                        new Promise<number>((resolve, reject) => {
                            const open = indexedDB.open('aye.notes')
                            open.onerror = () => reject(open.error)
                            open.onsuccess = () => {
                                const db = open.result
                                const request = db.transaction('drafts').objectStore('drafts').count()
                                request.onsuccess = () => {
                                    db.close()
                                    resolve(request.result)
                                }
                                request.onerror = () => reject(request.error)
                            }
                        }),
                ),
            )
            .toBe(1)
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
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        new Promise<string[]>((resolve, reject) => {
                            const open = indexedDB.open('aye.notes')
                            open.onerror = () => reject(open.error)
                            open.onsuccess = () => {
                                const db = open.result
                                const request = db.transaction('drafts').objectStore('drafts').getAll()
                                db.close()
                                request.onerror = () => reject(request.error)
                                request.onsuccess = () => resolve(request.result.map((draft) => draft.markdown).sort())
                            }
                        }),
                ),
            )
            .toEqual(['第一个窗口还在编辑', '第二个窗口也在编辑'])
        await notes(page).getByRole('button', { name: '另存副本', exact: true }).press('Enter')
        await expect(heading(page, '无标题（副本）')).toBeVisible()
        await expect(editor(page)).toContainText('第一个窗口还在编辑')
    },
)

test(
    'selecting notes keeps the header, surface and directory steady during a slow body read',
    { tag: ['@notes.editor', '@notes.tree'] },
    async ({ page }) => {
        await page.setViewportSize({ width: 1320, height: 900 })
        await openNotes(page)
        const folder: NotesEntry = {
            id: randomUUID(),
            parentId: null,
            title: '示例文件夹',
            kind: 'folder',
            hash: null,
            updatedAt: 1,
            deletedAt: null,
        }
        const short = '短文档内容'
        const slow = '延迟返回的正文'
        const shortHash = createHash('sha256').update(short).digest('hex')
        const slowHash = createHash('sha256').update(slow).digest('hex')
        const longTitle = '特别长的测试标题'.repeat(8)
        const entries: NotesEntry[] = [
            folder,
            { ...folder, id: randomUUID(), parentId: folder.id, kind: 'document', title: '短标题', hash: shortHash },
            { ...folder, id: randomUUID(), parentId: folder.id, kind: 'document', title: longTitle, hash: slowHash },
        ]
        await libraryAction(page, '从备份恢复')
        const restore = page.getByRole('dialog', { name: '从备份恢复' })
        const backup = { format: 'aye-notes', version: 1, entries, bodies: { [shortHash]: short, [slowHash]: slow } }
        await restore.locator('input[type=file]').setInputFiles({
            name: 'switch.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(backup)),
        })
        await restore.getByRole('button', { name: '替换本机笔记' }).press('Enter')
        await expect(restore).toBeHidden()
        await openLibrary(page)
        await side(page).getByRole('button', { name: '展开 示例文件夹', exact: true }).click()
        const row = (name: string) => side(page).getByRole('button', { name, exact: true })
        await row('短标题').press('Enter')
        await expect(editor(page)).toContainText(short)
        const stable = await notes(page).evaluateHandle((root) => {
            const nodes = [
                '.notes-heading .heading-title',
                '.directory-toggle',
                '.notes-surface',
                '.notes-directory-track',
            ].map((selector) => root.querySelector(selector)!)
            const position = () => {
                const origin = root.getBoundingClientRect()
                return nodes.map((node) => {
                    const { x, y, height } = node.getBoundingClientRect()
                    return [x - origin.x, y - origin.y, height]
                })
            }
            const initial = position()
            return () =>
                nodes.every((node) => root.contains(node)) &&
                position().every((rect, i) => rect.every((value, j) => Math.abs(value - initial[i][j]) < 1))
        })
        // Hold only the target's native body-read completion; do not delay Vue or the directory.
        const held = await page.evaluateHandle((hash) => {
            const get = IDBObjectStore.prototype.get
            let pending: IDBRequest | undefined
            IDBObjectStore.prototype.get = function (key) {
                const request = get.call(this, key)
                if (this.name === 'bodies' && key === hash)
                    request.addEventListener(
                        'success',
                        (event) => {
                            event.stopImmediatePropagation()
                            pending = request
                        },
                        { once: true },
                    )
                return request
            }
            return {
                restore: () => {
                    IDBObjectStore.prototype.get = get
                    pending?.dispatchEvent(new Event('success'))
                },
            }
        }, slowHash)
        const loading = notes(page).getByRole('status').filter({ hasText: '正在读取正文…' })
        try {
            await row(longTitle).click()
            await expect(heading(page, longTitle)).toBeVisible()
            await expect(loading).toBeVisible()
            await expect(editor(page)).toHaveCount(0)
            expect(await stable.evaluate((unchanged) => unchanged())).toBe(true)

            await row(folder.title).press('Shift+F10')
            await page.getByRole('menuitem', { name: '查看文件夹内容' }).click()
            await expect(
                notes(page)
                    .getByRole('region', { name: '文件夹内容', exact: true })
                    .getByRole('heading', { name: folder.title }),
            ).toBeVisible()
            await expect(row(folder.title)).toBeFocused()
            await expect(loading).toHaveCount(0)
            expect(await stable.evaluate((unchanged) => unchanged())).toBe(true)
            await row('短标题').press('Enter')
            await expect(editor(page)).toContainText(short)
        } finally {
            await held.evaluate((probe) => probe.restore())
            await held.dispose()
        }
        await expect(editor(page)).toContainText(short)
        await expect(row('短标题')).toBeFocused()
        await expect(loading).toHaveCount(0)
        expect(await stable.evaluate((unchanged) => unchanged())).toBe(true)
        await stable.dispose()
    },
)

test(
    'the deepest supported document remains visible and selectable in the right drawer',
    { tag: '@notes.tree' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await openNotes(page)
        const entries: NotesEntry[] = []
        let parentId: string | null = null
        for (let depth = 1; depth <= 12; depth++) {
            const id = randomUUID()
            entries.push({
                id,
                parentId,
                title: `目录 ${depth}`,
                kind: 'folder',
                hash: null,
                updatedAt: 1,
                deletedAt: null,
            })
            parentId = id
        }
        const text = '第十二层的内容'
        const hash = createHash('sha256').update(text).digest('hex')
        entries.push({
            id: randomUUID(),
            parentId,
            title: '最深层文档',
            kind: 'document',
            hash,
            updatedAt: 1,
            deletedAt: null,
        })
        await libraryAction(page, '从备份恢复')
        const restore = page.getByRole('dialog', { name: '从备份恢复' })
        const backup = { format: 'aye-notes', version: 1, entries, bodies: { [hash]: text } }
        await restore.locator('input[type=file]').setInputFiles({
            name: 'deep.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(backup)),
        })
        await restore.getByRole('button', { name: '替换本机笔记' }).press('Enter')
        await expect(restore).toBeHidden()
        await openLibrary(page)
        for (let depth = 1; depth <= 12; depth++) {
            await side(page)
                .getByRole('button', { name: `展开 目录 ${depth}`, exact: true })
                .click()
        }
        const surface = notes(page).locator('.notes-surface')
        const original = (await surface.boundingBox())!
        const document = side(page).getByRole('button', { name: '最深层文档', exact: true })
        await expect
            .poll(() => document.locator('.tree-label').evaluate((label) => label.clientWidth))
            .toBeGreaterThan(60)
        await document.click()
        await expect(editor(page)).toContainText(text)
        expect((await surface.boundingBox())!.y).toBeCloseTo(original.y, 0)
        expect(await notes(page).evaluate((pane) => pane.scrollWidth <= pane.clientWidth)).toBe(true)
    },
)

test(
    'notes sync compares first-use libraries, merges independent edits and resolves a document conflict',
    { tag: '@notes.sync' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1320, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        const hash = (body: string) => createHash('sha256').update(body).digest('hex')
        const note = (title: string, body: string): NotesEntry => ({
            id: randomUUID(),
            parentId: null,
            title,
            updatedAt: 100,
            deletedAt: null,
            kind: 'document',
            hash: hash(body),
        })
        let online = true
        let loseReceipt = false
        let holdReceipt: (() => Promise<void>) | undefined
        let holdCatalogRead: Promise<void> | undefined
        let directoryMetadata = false
        const initial = note('云端文档', '# 云端版本')
        let server: NotesCatalog = { revision: 1, entries: [initial] }
        const bodies = new Map([[initial.hash!, '# 云端版本']])
        await page.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: {
                    token: 'a'.repeat(43),
                    user: { id: 'notes-user', username: 'notes', nickname: '云笔记测试', role: 'member' },
                },
            }),
        )
        await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
        await page.route('**/api/v1/notes/**', async (route) => {
            if (!online) return route.abort('internetdisconnected')
            const request = route.request()
            const url = new URL(request.url())
            if (url.pathname.endsWith('/body')) {
                if (request.method() === 'GET')
                    return route.fulfill({ json: { markdown: bodies.get(url.searchParams.get('hash')!) } })
                const { hash: contentHash, markdown } = request.postDataJSON()
                expect(contentHash).toBe(hash(markdown))
                bodies.set(contentHash, markdown)
                return route.fulfill({ json: { status: 'saved' } })
            }
            if (request.method() === 'GET') {
                await holdCatalogRead
                return route.fulfill({ json: directoryMetadata ? { ...server, directoryMetadata } : server })
            }
            const update = request.postDataJSON() as NotesCatalog
            expect(update.revision).toBe(server.revision)
            server = { revision: server.revision + 1, entries: update.entries }
            const committed = server
            const hold = holdReceipt
            holdReceipt = undefined
            if (hold) await hold()
            if (loseReceipt) {
                loseReceipt = false
                return route.abort('connectionreset')
            }
            return route.fulfill({ json: { status: 'saved', catalog: committed } })
        })
        await openNotes(page)
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')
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
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '设置', exact: true })
            .press('Enter')
        await page
            .getByRole('navigation', { name: '设置二级导航' })
            .getByRole('button', { name: '账号', exact: true })
            .press('Enter')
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
        holdCatalogRead = new Promise<void>((resolve) => {
            releaseCatalogRead = resolve
        })
        const catalogRead = page.waitForRequest(
            (request) => request.method() === 'GET' && request.url().endsWith('/notes/catalog'),
        )
        const noChange = page.waitForResponse(
            (response) => response.request().method() === 'GET' && response.url().endsWith('/notes/catalog'),
        )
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
        const manualCheck = page.waitForResponse(
            (response) => response.request().method() === 'GET' && response.url().endsWith('/notes/catalog'),
        )
        await libraryAction(page, '立即同步笔记')
        await manualCheck
        await expect(indicator.getByRole('status')).toHaveText('')
        const cloudDocument = side(page).locator('.library-tree').getByRole('button', { name: '云端文档', exact: true })
        await cloudDocument.press('Enter')
        await expect(editor(page)).toContainText('云端版本')

        online = false
        await cloudDocument.press('Shift+F10')
        await page.getByRole('menuitem', { name: '添加到收藏' }).click()
        await expect(side(page).locator('.favorites')).toContainText('云端文档')
        await edit(page, '离线修改云端文档')
        const remote = note('在另一端新增', '新增的远端正文')
        bodies.set(remote.hash!, '新增的远端正文')
        server = { revision: server.revision + 1, entries: [...server.entries, remote] }
        online = true
        loseReceipt = true
        await libraryAction(page, '立即同步笔记')
        await expect(side(page).getByRole('button', { name: '在另一端新增', exact: true })).toBeVisible()
        expect(bodies.get(server.entries.find((item) => item.id === initial.id)!.hash!)).toBe('离线修改云端文档')

        online = false
        expect(server.entries.find((item) => item.id === initial.id)?.favorite).toBeUndefined()
        await expect(side(page)).toContainText('收藏与排序已保存在本机')
        directoryMetadata = true
        online = true
        await libraryAction(page, '立即同步笔记')
        await expect.poll(() => server.entries.find((item) => item.id === initial.id)?.favorite).toBe(true)
        await expect(side(page)).not.toContainText('收藏与排序已保存在本机')
        online = false
        await edit(page, '冲突中的本机内容')
        const cloudBody = '冲突中的云端内容'
        bodies.set(hash(cloudBody), cloudBody)
        server = {
            revision: server.revision + 1,
            entries: server.entries.map((item) =>
                item.kind === 'document' && item.id === initial.id ? { ...item, hash: hash(cloudBody) } : item,
            ),
        }
        online = true
        await libraryAction(page, '立即同步笔记')
        await conflict.getByRole('button', { name: '比较正文' }).press('Enter')
        await expect(conflict.getByText('冲突中的本机内容', { exact: true })).toBeVisible()
        await expect(conflict.getByText('冲突中的云端内容', { exact: true })).toBeVisible()
        await conflict.locator('select').selectOption('cloud')
        await conflict.getByRole('button', { name: '应用所选版本' }).press('Enter')
        await expect(conflict).toBeHidden()
        await expect(editor(page)).toContainText(cloudBody)

        let release = () => {}
        const delayed = new Promise<void>((resolve) => {
            release = resolve
        })
        holdReceipt = () => delayed
        await edit(page, '等待保存回执')
        const captured = page.waitForRequest(
            (request) => request.method() === 'POST' && request.url().endsWith('/notes/catalog'),
        )
        await libraryAction(page, '立即同步笔记')
        await captured
        try {
            await expect(indicator.getByRole('status')).toHaveText('同步中')
            await edit(page, '等待期间的后续编辑')
        } finally {
            release()
        }
        await expect
            .poll(() => bodies.get(server.entries.find((item) => item.id === initial.id)!.hash!))
            .toBe('等待期间的后续编辑')
        await expect(conflict).toBeHidden()

        const folder: NotesEntry = {
            id: randomUUID(),
            parentId: null,
            title: '同步中的文件夹',
            updatedAt: 101,
            deletedAt: null,
            kind: 'folder',
            hash: null,
        }
        server = {
            revision: server.revision + 1,
            entries: [
                folder,
                ...server.entries.map((item) => (item.id === initial.id ? { ...item, parentId: folder.id } : item)),
            ],
        }
        await libraryAction(page, '立即同步笔记')
        const folderButton = side(page).getByRole('button', { name: folder.title, exact: true })
        await folderButton.press('Enter')
        await expect(cloudDocument).toHaveAttribute('aria-current', 'true')
        await expect(indicator.getByRole('status')).toHaveText('已同步')
        online = false
        await folderButton.click({ button: 'right' })
        await page.getByRole('menuitem', { name: '移入回收站' }).click()
        await page
            .getByRole('dialog', { name: '移入回收站' })
            .getByRole('button', { name: '移入回收站' })
            .press('Enter')
        await expect(folderButton).toHaveCount(0)
        const updated = '另一端刚编辑的正文'
        bodies.set(hash(updated), updated)
        server = {
            revision: server.revision + 1,
            entries: server.entries.map((item) =>
                item.id === initial.id && item.kind === 'document' ? { ...item, hash: hash(updated) } : item,
            ),
        }
        online = true
        await libraryAction(page, '立即同步笔记')
        await expect(conflict.getByText('一端删除了文件夹，另一端修改了其中的内容。', { exact: false })).toBeVisible()
        expect(server.entries.find((item) => item.id === folder.id)?.deletedAt).toBeNull()
        await conflict.getByRole('button', { name: '选择云端目录' }).press('Enter')
        await conflict.getByRole('button', { name: '确认使用该目录' }).press('Enter')
        await expect(conflict).toBeHidden()
        await expect(folderButton).toBeVisible()

        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '设置', exact: true })
            .press('Enter')
        await expect(notes(page)).toHaveCount(0)
        const unexpectedRead = page
            .waitForRequest((request) => request.url().endsWith('/notes/catalog'), { timeout: 750 })
            .then(
                () => true,
                () => false,
            )
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        expect(await unexpectedRead).toBe(false)
    },
)

test('a delayed notes response cannot replace the next account library', { tag: '@notes.sync' }, async ({ page }) => {
    const firstToken = 'a'.repeat(43)
    const secondToken = 'b'.repeat(43)
    const document = (title: string, markdown: string) => ({
        id: randomUUID(),
        parentId: null,
        title,
        updatedAt: 100,
        deletedAt: null,
        kind: 'document' as const,
        hash: createHash('sha256').update(markdown).digest('hex'),
    })
    const first = document('旧账号笔记', '第一份正文')
    const second = document('新账号笔记', '第二份正文')
    let release = () => {}
    const delayed = new Promise<void>((resolve) => {
        release = resolve
    })
    await page.route('**/api/v1/login', (route) => {
        const { username } = route.request().postDataJSON()
        return route.fulfill({
            json: {
                token: username === 'first' ? firstToken : secondToken,
                user: { id: username, username, nickname: username, role: 'member' },
            },
        })
    })
    await page.route('**/api/v1/logout', (route) => route.fulfill({ json: { ok: true } }))
    await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
    const bodyReads: string[] = []
    await page.route('**/api/v1/notes/**', async (route) => {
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
    await page.setViewportSize({ width: 1320, height: 900 })
    await openNotes(page)
    const request = page.waitForRequest((item) => item.url().endsWith('/notes/catalog'))
    await signIn('first')
    await request
    try {
        await page.getByRole('button', { name: '我的账号：first' }).press('Enter')
        await page.getByRole('button', { name: '退出登录' }).press('Enter')
        await expect(page.getByRole('button', { name: '账号登录', exact: true }).first()).toBeVisible()
        await signIn('second')
        await page
            .getByRole('navigation', { name: '一级导航' })
            .getByRole('button', { name: '工作台', exact: true })
            .press('Enter')
        await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
    } finally {
        release()
    }
    await expect(side(page).getByRole('button', { name: '新账号笔记', exact: true })).toBeVisible()
    await expect(side(page).getByRole('button', { name: '旧账号笔记', exact: true })).toHaveCount(0)
    expect(bodyReads).toEqual([second.hash])
})

const notePassword = '012345'
const privateText = '这段正文只能在解锁后出现'

async function protectNote(page: Page) {
    await openNotes(page)
    await notes(page)
        .getByRole('region', { name: '文件夹内容' })
        .getByRole('button', { name: '新增文档', exact: true })
        .press('Enter')
    await edit(page, privateText)
    await documentAction(page, '加密笔记')
    const dialog = page.getByRole('dialog', { name: '加密笔记' })
    await dialog.getByLabel('笔记密码').fill(notePassword)
    await dialog.getByLabel('确认密码').fill(notePassword)
    await dialog.getByRole('button', { name: '加密笔记' }).press('Enter')
    await expect(dialog).toBeHidden()
    await expect(notes(page).getByLabel('笔记密码')).toBeFocused()
    await expect(notes(page).getByRole('button', { name: '解锁笔记' })).toHaveCount(0)
    await expect(editor(page)).toHaveCount(0)
}

async function unlockNote(page: Page, duration = '仅本次', password = notePassword) {
    const form = notes(page).locator('.locked-note')
    await form.getByRole('radio', { name: duration, exact: true }).press('Space')
    await form.getByLabel('笔记密码').fill(password)
}

async function noteRecords(page: Page, store: 'bodies' | 'drafts') {
    return page.evaluate(
        (name) =>
            new Promise<string[]>((resolve, reject) => {
                const open = indexedDB.open('aye.notes')
                open.onerror = () => reject(open.error)
                open.onsuccess = () => {
                    const db = open.result
                    const request = db.transaction(name).objectStore(name).getAll()
                    db.close()
                    request.onerror = () => reject(request.error)
                    request.onsuccess = () =>
                        resolve(request.result.map((item) => (typeof item === 'string' ? item : item.markdown)))
                }
            }),
        store,
    )
}

test(
    'six PIN cells accept leading zeroes, restrict input and enforce a rolling cooldown across reloads',
    {
        tag: ['@notes.editor', '@notes.sync'],
    },
    async ({ page }) => {
        await protectNote(page)
        await page.clock.install()
        const field = notes(page).getByLabel('笔记密码')
        await expect(notes(page).locator('.cell')).toHaveCount(6)
        await field.pressSequentially('0a12')
        await field.press('Backspace')
        await expect(field).toHaveValue('01')
        await field.press('Enter')
        await expect(notes(page).getByRole('alert')).toContainText('6 位数字')
        const fail = async () => {
            await unlockNote(page, '仅本次', '345678')
            await expect(field).toHaveValue('')
        }
        await fail()
        await page.clock.fastForward(61000)
        await fail()
        await fail()
        await expect(field).toBeEnabled()
        await expect(field).toBeFocused()
        await field.pressSequentially('01234')
        await expect(field).toHaveValue('01234')
        await expect(editor(page)).toHaveCount(0)
        await field.press('5')
        await expect(editor(page)).toBeFocused()
        await notes(page).getByRole('button', { name: '立即锁定' }).press('Enter')
        for (let i = 0; i < 3; i++) await fail()
        await expect(field).toBeDisabled()
        await expect(notes(page).getByRole('alert')).toContainText('秒后再试')
        await openNotes(page)
        await expect(field).toBeDisabled()
        await page.clock.fastForward(61000)
        await expect(field).toBeEnabled()
        await field.evaluate((el) => {
            const clipboardData = new DataTransfer()
            clipboardData.setData('text/plain', '012 345')
            el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
        })
        await expect(editor(page)).toContainText(privateText)
        await expect(editor(page)).toBeFocused()
    },
)

test(
    'recent covers distinguish encryption from matching plain text and open the selected note',
    {
        tag: ['@notes.editor', '@home-notes', '@home-notes.display'],
    },
    async ({ page }) => {
        await protectNote(page)
        await rename(page, '私人笔记')
        await openLibrary(page)
        await directoryCreate(page, '新增文档')
        await rename(page, '公开笔记')
        await edit(page, '笔记已加密')
        await page.getByRole('button', { name: '首页', exact: true }).press('Enter')
        const recent = page.getByRole('region', { name: '最近笔记' })
        const locked = recent.getByRole('button', { name: /^私人笔记.*笔记已加密/ })
        const plain = recent.getByRole('button', { name: /^公开笔记.*笔记已加密/ })
        await expect(locked.locator('.note-cover.encrypted')).toBeVisible()
        await expect(plain.locator('.note-cover:not(.encrypted)')).toBeVisible()
        const lockedCover = locked.locator('.note-cover')
        const original = await lockedCover.evaluate((icon) => getComputedStyle(icon).color)
        await recent.evaluate((card) => card.style.setProperty('--zj-button-primary-surface', '#174da7'))
        await expect(plain.locator('.note-cover')).toHaveCSS('color', 'rgb(23, 77, 167)')
        await expect(lockedCover).not.toHaveCSS('color', original)
        for (const cover of [plain, locked]) {
            const tilt = await cover.locator('.note-cover > g').evaluate((group) => {
                const matrix = (group as SVGGElement).getCTM()!
                return [matrix.b, matrix.c]
            })
            expect(tilt).toEqual([0, 0])
        }
        await expect(recent).not.toContainText(privateText)
        await locked.press('Enter')
        await expect(notes(page).getByLabel('笔记密码')).toBeFocused()
        await unlockNote(page)
        await expect(editor(page)).toContainText(privateText)
    },
)

test(
    'local recovery is cancellable, survives reload and requires 72 hours before a one-time reset',
    {
        tag: ['@notes.editor', '@notes.sync'],
    },
    async ({ page }) => {
        await protectNote(page)
        await page.clock.install()
        const button = (name: string) => notes(page).getByRole('button', { name, exact: true })
        await button('忘记密码？').press('Enter')
        await button('申请强制解锁').press('Enter')
        await expect(notes(page).locator('output')).toBeVisible()
        await button('取消解锁申请').press('Enter')
        await button('申请强制解锁').press('Enter')
        await expect(notes(page).locator('output')).toBeVisible()
        await button('返回密码解锁').press('Enter')
        await unlockNote(page)
        await expect(editor(page)).toBeVisible()
        await button('立即锁定').press('Enter')
        await button('忘记密码？').press('Enter')
        await button('申请强制解锁').press('Enter')
        await expect(notes(page).locator('output')).toBeVisible()
        await page.clock.fastForward(71 * 3600000)
        await openNotes(page)
        await button('查看解锁申请').press('Enter')
        await expect(notes(page).locator('output')).toBeVisible()
        await expect(button('解锁并重设密码')).toHaveCount(0)
        await page.clock.fastForward(3601000)
        await button('解锁并重设密码').press('Enter')
        const dialog = page.getByRole('dialog', { name: '修改笔记密码' })
        await expect(dialog).toBeVisible()
        await expect(dialog.getByLabel('当前密码')).toHaveCount(0)
        await dialog.getByLabel('新密码').fill('457890')
        await dialog.getByLabel('确认密码').fill('457890')
        await dialog.getByRole('button', { name: '修改笔记密码' }).press('Enter')
        await expect(dialog).toBeHidden()
        await unlockNote(page, '仅本次', '457890')
        await expect(editor(page)).toContainText(privateText)
    },
)

test(
    'unsupported encrypted notes remain locked without password or recovery actions',
    {
        tag: ['@notes.editor', '@notes.sync'],
    },
    async ({ page }) => {
        const text = 'aye:encrypted-note:1:once:unrecognized:nonce:ciphertext'
        await openNotes(page)
        await libraryAction(page, '导入 Markdown')
        const modal = page.getByRole('dialog', { name: '导入 Markdown' })
        await modal
            .locator('input[type=file]')
            .setInputFiles({ name: 'legacy.md', mimeType: 'text/markdown', buffer: Buffer.from(text) })
        await modal.getByRole('button', { name: '确认' }).press('Enter')
        await expect(notes(page).getByRole('alert')).toContainText('不支持此笔记的加密格式')
        await expect(editor(page)).toHaveCount(0)
        await expect(notes(page).getByRole('button', { name: '忘记密码？' })).toHaveCount(0)
        await expect(notes(page).getByText(text)).toHaveCount(0)
        expect(await noteRecords(page, 'bodies')).toContain(text)
    },
)

test(
    'encrypted notes keep previews, backups and autosaved drafts private across reloads',
    {
        tag: ['@notes.editor', '@notes.sync', '@home-notes', '@home-notes.display'],
    },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await protectNote(page)
        const [sealed] = await noteRecords(page, 'bodies')
        expect(sealed).toMatch(/^aye:encrypted-note:2:once:/)
        expect(sealed).not.toContain(privateText)
        expect(sealed).not.toContain(notePassword)
        await unlockNote(page, '仅本次', '999999')
        await expect(notes(page).getByRole('alert')).toContainText('密码不正确')
        await expect(editor(page)).toHaveCount(0)
        await unlockNote(page)
        await expect(editor(page)).toContainText(privateText)
        await documentAction(page, '导出 Markdown')
        const confirm = page.getByRole('dialog', { name: '导出 Markdown' })
        await expect(confirm).toContainText('没有密码保护')
        await confirm.press('Escape')
        const [download] = await Promise.all([page.waitForEvent('download'), libraryAction(page, '导出整库备份')])
        const chunks: Buffer[] = []
        for await (const chunk of (await download.createReadStream())!) chunks.push(chunk)
        const backup = Buffer.concat(chunks).toString()
        expect(backup).toContain(sealed)
        expect(backup).not.toContain(privateText)
        expect(backup).not.toContain(notePassword)
        await page.getByRole('button', { name: '首页', exact: true }).press('Enter')
        await expect(page.getByText('笔记已加密', { exact: true })).toBeVisible()
        await expect(page.locator('body')).not.toContainText(privateText)
        await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
        await page.clock.install()
        await unlockNote(page)
        await expect(editor(page)).toBeFocused()
        await editor(page).fill('草稿保密内容')
        await page.clock.runFor(170)
        await expect.poll(() => noteRecords(page, 'drafts')).toEqual([expect.stringMatching(/^aye:encrypted-note:/)])
        await openNotes(page)
        await unlockNote(page)
        await expect(editor(page)).toBeFocused()
        await expect(editor(page)).toContainText(privateText)
        await notes(page).getByRole('button', { name: '恢复草稿' }).press('Enter')
        await expect(editor(page)).toContainText('草稿保密内容')
        await notes(page).getByRole('button', { name: '立即锁定' }).press('Enter')
        await unlockNote(page)
        await expect(editor(page)).toContainText('草稿保密内容')
        await expect.poll(() => noteRecords(page, 'drafts')).toEqual([])
    },
)

test(
    'note access expires while editing, survives navigation only when timed and supports password changes',
    {
        tag: ['@notes.editor', '@notes.sync'],
    },
    async ({ page }) => {
        await page.setViewportSize({ width: 1000, height: 640 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await protectNote(page)
        await page.clock.install()
        await unlockNote(page, '15 分钟')
        await expect(editor(page)).toContainText(privateText)
        await page.getByRole('button', { name: '首页', exact: true }).press('Enter')
        await expect(notes(page)).toHaveCount(0)
        await page.clock.fastForward(14 * 60000)
        await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
        await expect(editor(page)).toContainText(privateText)
        await editor(page).fill('过期前最后输入的内容')
        await page.clock.fastForward(60000)
        await expect(editor(page)).toHaveCount(0)
        await unlockNote(page)
        await expect(editor(page)).toContainText('过期前最后输入的内容')
        await documentAction(page, '修改笔记密码')
        const dialog = page.getByRole('dialog', { name: '修改笔记密码' })
        await dialog.getByLabel('当前密码').fill(notePassword)
        await dialog.getByLabel('新密码').fill('678901')
        await dialog.getByLabel('确认密码').fill('678901')
        await dialog.getByRole('radio', { name: '30 分钟' }).press('Space')
        await dialog.getByRole('button', { name: '修改笔记密码' }).press('Enter')
        await expect(dialog).toBeHidden()
        await expect(notes(page).getByRole('radio', { name: '30 分钟' })).toBeChecked()
        await unlockNote(page)
        await expect(notes(page).getByRole('alert')).toContainText('密码不正确')
        await unlockNote(page, '30 分钟', '678901')
        await expect(editor(page)).toContainText('过期前最后输入的内容')
        await page.clock.fastForward(30 * 60000)
        await expect(editor(page)).toHaveCount(0)
        await unlockNote(page, '仅本次', '678901')
        await expect(editor(page)).toBeVisible()
        await documentAction(page, '解除加密')
        const remove = page.getByRole('dialog', { name: '解除加密' })
        await remove.getByLabel('当前密码').fill('678901')
        await remove.getByRole('button', { name: '解除加密' }).press('Enter')
        await expect(remove).toBeHidden()
        await openNotes(page)
        await expect(editor(page)).toContainText('过期前最后输入的内容')
        expect(await noteRecords(page, 'bodies')).toEqual(['过期前最后输入的内容'])
    },
)

async function newDesktopNote(page: Page) {
    await page.addInitScript(installNoteReads)
    await page.exposeFunction('applyNoteEdit', applyNoteEdit)
    await page.addInitScript(() => {
        const objects = new Map<string, { version: number; data: unknown }>()
        const requests: string[] = []
        Object.assign(window, {
            isTauri: true,
            testWorkspace: true,
            noteRequests: requests,
            __TAURI_INTERNALS__: {
                metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                transformCallback: () => 1,
                invoke: async (
                    command: string,
                    args: {
                        request: {
                            op: string
                            kind: string
                            data: unknown
                            version: number
                            part?: string
                            edit?: Parameters<typeof applyNoteEdit>[1]
                        }
                    },
                ) => {
                    if (command !== 'workspace_data') return command === 'plugin:event|listen' ? 1 : false
                    const req = args.request
                    if (req.op === 'select') return { id: 'guest', lease: 'guest', owner: null, settings: {} }
                    if (req.kind === 'notes') requests.push(req.part ?? req.edit?.type ?? req.op)
                    if (req.op === 'readObject')
                        return Reflect.get(window, 'readTestObject')(req, objects.get(req.kind))
                    if (req.op === 'writeObject') {
                        const previous = objects.get(req.kind)
                        if ((previous?.version ?? 0) !== req.version) throw 'conflict'
                        if (previous && req.edit?.type === 'commit' && Reflect.get(window, 'conflictOnce')) {
                            Reflect.set(window, 'conflictOnce', false)
                            previous.version++
                            throw 'conflict'
                        }
                        const data = req.edit
                            ? await Reflect.get(window, 'applyNoteEdit')(previous?.data, req.edit)
                            : structuredClone(req.data)
                        objects.set(req.kind, { data, version: req.version + 1 })
                        if (req.kind === 'notes') Object.assign(window, { storedNotes: data })
                        return req.version + 1
                    }
                    if (req.op === 'board') return { revision: 1, projects: [] }
                    if (req.op === 'archive') return 0
                    return null
                },
            },
        })
    })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openNotes(page)
    await notes(page)
        .getByRole('region', { name: '文件夹内容' })
        .getByRole('button', { name: '新增文档', exact: true })
        .press('Enter')
    await expect(editor(page)).toBeFocused()
    await rename(page, '个人笔记')
}

test(
    'desktop autosave protects one draft, skips an identical write and rereads the catalog on conflict',
    { tag: ['@notes.sync', '@notes.editor', '@core.storage'] },
    async ({ page }) => {
        await newDesktopNote(page)
        await expect(editor(page)).toBeEditable()
        await page.evaluate(() => {
            Reflect.get(window, 'noteRequests').length = 0
            Reflect.set(window, 'conflictOnce', true)
        })
        const markdown = '一篇正文，不重传其他文档'
        const hash = createHash('sha256').update(markdown).digest('hex')
        await editor(page).fill(markdown)
        await expect
            .poll(() => page.evaluate(() => Reflect.get(window, 'storedNotes')))
            .toMatchObject({
                library: { entries: [{ hash }] },
                drafts: [],
                bodies: { [hash]: markdown },
            })
        const log: string[] = await page.evaluate(() => Reflect.get(window, 'noteRequests'))
        const start = log.indexOf('draftState')
        expect(start).toBeGreaterThanOrEqual(0)
        expect(
            log
                .slice(start)
                .filter((action) =>
                    ['draftState', 'draft', 'commit', 'writeObject', 'readObject', 'library'].includes(action),
                ),
        ).toEqual(['draftState', 'draft', 'draftState', 'library', 'commit', 'library', 'commit'])
    },
)

test(
    'desktop notes keep the workspace body encrypted when navigating and saving',
    {
        tag: ['@notes.sync', '@notes.editor'],
    },
    async ({ page }) => {
        await newDesktopNote(page)
        await documentAction(page, '加密笔记')
        const dialog = page.getByRole('dialog', { name: '加密笔记' })
        await dialog.getByLabel('笔记密码').fill(notePassword)
        await dialog.getByLabel('确认密码').fill(notePassword)
        await dialog.getByRole('button', { name: '加密笔记' }).press('Enter')
        await expect(dialog).toBeHidden()
        await unlockNote(page)
        await editor(page).fill(privateText)
        await page.getByRole('button', { name: '首页', exact: true }).press('Enter')
        await expect(page.getByText('笔记已加密', { exact: true })).toBeVisible()
        await page.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
        await unlockNote(page)
        await expect(editor(page)).toContainText(privateText)
        const snapshot = await page.evaluate(() =>
            JSON.stringify((window as Window & { storedNotes?: unknown }).storedNotes),
        )
        expect(snapshot).toContain('aye:encrypted-note:2:')
        expect(snapshot).not.toContain(notePassword)
        expect(snapshot).not.toContain(privateText)
    },
)

test(
    'a fresh client can sync and unlock a note without sending its password or plaintext',
    {
        tag: ['@notes.sync', '@notes.editor'],
    },
    async ({ page, browser }) => {
        let catalog: NotesCatalog = { revision: 0, entries: [] }
        const bodies = new Map<string, string>()
        const uploads: string[] = []
        const escrow = { ticket: randomBytes(60).toString('base64url'), key: randomBytes(32).toString('base64') }
        let available = false
        async function signIn(client: Page) {
            await client.route('**/api/v1/login', (route) =>
                route.fulfill({
                    json: {
                        token: 'a'.repeat(43),
                        user: { id: 'notes-user', username: 'notes', nickname: '云笔记测试', role: 'member' },
                    },
                }),
            )
            await client.route('**/api/v1/project-todos', (route) =>
                route.fulfill({ json: { revision: 0, projects: [] } }),
            )
            await client.route('**/api/v1/notes/**', (route) => {
                const request = route.request()
                const url = new URL(request.url())
                if (url.pathname.endsWith('/recovery/create')) {
                    expect(request.postDataJSON()).toEqual({})
                    if (!available) return route.fulfill({ status: 503, json: { code: 'note_recovery_disabled' } })
                    return route.fulfill({ json: escrow })
                }
                if (url.pathname.endsWith('/recovery/open')) {
                    const { ticket, password } = request.postDataJSON()
                    expect(ticket).toBe(escrow.ticket)
                    if (password !== 'fixture-password')
                        return route.fulfill({ status: 403, json: { code: 'invalid_credentials' } })
                    return route.fulfill({ json: { key: escrow.key } })
                }
                if (request.method() !== 'GET') uploads.push(request.postData() ?? '')
                if (url.pathname.endsWith('/body')) {
                    if (request.method() === 'GET')
                        return route.fulfill({ json: { markdown: bodies.get(url.searchParams.get('hash')!) } })
                    const { hash, markdown } = request.postDataJSON()
                    expect(hash).toBe(createHash('sha256').update(markdown).digest('hex'))
                    bodies.set(hash, markdown)
                    return route.fulfill({ json: { status: 'saved' } })
                }
                if (request.method() === 'GET') return route.fulfill({ json: catalog })
                catalog = { revision: catalog.revision + 1, entries: request.postDataJSON().entries }
                return route.fulfill({ json: { status: 'saved', catalog } })
            })
            await client.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
            const dialog = client.getByRole('dialog', { name: 'Aye App' })
            await dialog.getByLabel('用户名').fill('notes')
            await dialog.getByLabel('密码').fill('fixture-password')
            await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')
            await expect(dialog).toBeHidden()
        }
        await protectNote(page)
        await signIn(page)
        await expect.poll(() => catalog.entries.length).toBe(1)
        await unlockNote(page)
        await editor(page).fill(privateText + '已更新')
        await editor(page).press('Control+s')
        await expect.poll(() => catalog.revision).toBe(2)
        expect(bodies.size).toBe(2)
        for (const body of bodies.values()) expect(body).toMatch(/^aye:encrypted-note:2:/)
        await notes(page).getByRole('button', { name: '立即锁定' }).press('Enter')
        await notes(page).getByRole('button', { name: '忘记密码？' }).press('Enter')
        await expect(notes(page).getByText(/这篇笔记加密后才加入账号空间/)).toBeVisible()
        await notes(page).getByRole('button', { name: '返回密码解锁' }).press('Enter')
        await unlockNote(page)
        await expect(editor(page)).toBeVisible()
        await documentAction(page, '修改笔记密码')
        const change = page.getByRole('dialog', { name: '修改笔记密码' })
        await change.getByLabel('当前密码').fill(notePassword)
        await change.getByLabel('新密码').fill('002233')
        await change.getByLabel('确认密码').fill('002233')
        await change.getByRole('button', { name: '修改笔记密码' }).press('Enter')
        await expect(change.getByRole('alert')).toContainText('尚未启用')
        available = true
        await change.getByLabel('当前密码').fill(notePassword)
        await change.getByRole('button', { name: '修改笔记密码' }).press('Enter')
        await expect(change).toBeHidden()
        await expect.poll(() => catalog.revision).toBe(3)
        expect(uploads.join('')).not.toContain(privateText)
        expect(uploads.join('')).not.toContain(notePassword)
        expect(uploads.join('')).not.toContain(escrow.key)
        expect(uploads.join('')).toContain(escrow.ticket)
        await page.getByRole('button', { name: /我的账号：/ }).press('Enter')
        await page.getByRole('button', { name: '退出登录' }).press('Enter')
        await expect(page.getByRole('button', { name: '账号登录', exact: true }).first()).toBeVisible()
        await openNotes(page)
        await notes(page).getByRole('button', { name: '忘记密码？' }).press('Enter')
        await expect(notes(page).getByText(/请登录加密时使用的原账号/)).toBeVisible()
        await expect(notes(page).getByRole('button', { name: '申请强制解锁' })).toHaveCount(0)

        const other = await browser.newPage({ baseURL: new URL(page.url()).origin })
        try {
            await openNotes(other)
            await signIn(other)
            await side(other).getByRole('button', { name: '无标题', exact: true }).press('Enter')
            await expect(editor(other)).toHaveCount(0)
            await unlockNote(other, '仅本次', '002233')
            await expect(editor(other)).toContainText(privateText + '已更新')
            await notes(other).getByRole('button', { name: '立即锁定' }).press('Enter')
            await notes(other).getByRole('button', { name: '忘记密码？' }).press('Enter')
            const field = notes(other).getByLabel('账号登录密码')
            await field.fill('123456')
            await expect(field).toHaveValue('123456')
            await expect(notes(other).getByRole('alert')).toHaveCount(0)
            await field.press('Enter')
            await expect(notes(other).getByRole('alert')).toBeVisible()
            await expect(editor(other)).toHaveCount(0)
            await field.fill('fixture-password')
            await field.press('Enter')
            const reset = other.getByRole('dialog', { name: '修改笔记密码' })
            await expect(reset).toBeVisible()
            await reset.press('Escape')
            await expect(editor(other)).toContainText(privateText + '已更新')
        } finally {
            await other.close()
        }
    },
)

test(
    'encryption refuses to strand another window’s plaintext draft',
    {
        tag: ['@notes.sync', '@notes.editor'],
    },
    async ({ page, context }) => {
        await openNotes(page)
        await notes(page)
            .getByRole('region', { name: '文件夹内容' })
            .getByRole('button', { name: '新增文档', exact: true })
            .press('Enter')
        await edit(page, privateText)
        const other = await context.newPage()
        await openNotes(other)
        await expect(editor(other)).toContainText(privateText)
        await other.clock.install()
        await other.clock.pauseAt(new Date(Date.now() + 2000))
        await editor(other).fill('尚未保存的草稿')
        await other.clock.runFor(160)
        await expect.poll(() => noteRecords(page, 'drafts')).toEqual(['尚未保存的草稿'])
        await documentAction(page, '加密笔记')
        const dialog = page.getByRole('dialog', { name: '加密笔记' })
        await dialog.getByLabel('笔记密码').fill(notePassword)
        await dialog.getByLabel('确认密码').fill(notePassword)
        await dialog.getByRole('button', { name: '加密笔记' }).press('Enter')
        await expect(dialog.getByRole('alert')).toContainText('其他本机草稿')
        expect(await noteRecords(page, 'bodies')).toEqual([privateText])
        expect(await noteRecords(page, 'drafts')).toEqual(['尚未保存的草稿'])
    },
)

async function blockDraftWrites(page: Page) {
    await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put
        IDBObjectStore.prototype.put = function (...args) {
            if (this.name === 'drafts') throw new DOMException('Full', 'QuotaExceededError')
            return put.apply(this, args)
        }
        Object.assign(window, {
            resumeWrites: () => {
                IDBObjectStore.prototype.put = put
            },
        })
    })
}

test(
    'plain drafts survive a failed save on page leave, including clearing the last character',
    { tag: ['@notes.editor', '@notes.sync'] },
    async ({ page }) => {
        await openNotes(page)
        await directoryCreate(page, '新增文档', '清空正文')
        await edit(page, '原文')
        await blockDraftWrites(page)
        await editor(page).press('Control+a')
        await editor(page).press('Backspace')
        const navigation = page.getByRole('navigation', { name: '工作台二级导航' })
        await navigation.getByRole('button', { name: '日历', exact: true }).press('Enter')
        await expect(notes(page)).toHaveCount(0)
        await navigation.getByRole('button', { name: '笔记文档', exact: true }).press('Enter')
        await expect(editor(page)).toContainText('原文')
        await expect(notes(page).getByText(/草稿暂存在此窗口/)).toBeVisible()
        expect(await noteRecords(page, 'drafts')).toEqual([])
        await page.evaluate(() => Reflect.get(window, 'resumeWrites')())
        await notes(page).getByRole('button', { name: '恢复草稿' }).press('Enter')
        await expect(editor(page).locator('.cm-placeholder')).toBeVisible()
        await editor(page).press('Control+s')
        await expect.poll(() => noteRecords(page, 'bodies')).toEqual([''])
        await openNotes(page)
        await expect(editor(page).locator('.cm-placeholder')).toBeVisible()
        expect(await noteRecords(page, 'drafts')).toEqual([])
    },
)

test(
    'UTF-8 note limit protects the previous body and allows recovery and retry after reload',
    { tag: ['@notes.editor', '@notes.sync'] },
    async ({ page }) => {
        await openNotes(page)
        await directoryCreate(page, '新增文档', '容量边界')
        await edit(page, '   ')
        const full = '文'.repeat(32768)
        expect(Buffer.byteLength(full)).toBe(96 * 1024)
        await editor(page).fill(full + 'x')
        await editor(page).press('Control+s')
        await expect(notes(page).getByRole('alert')).toContainText('96 KiB')
        expect(await noteRecords(page, 'bodies')).toEqual(['   '])
        await openNotes(page)
        await notes(page).getByRole('button', { name: '恢复草稿' }).press('Enter')
        await expect(editor(page)).toContainText('文')
        expect(await noteRecords(page, 'drafts')).toEqual([full + 'x'])
        await editor(page).press('Control+End')
        await editor(page).press('Backspace')
        await editor(page).press('Control+s')
        await expect.poll(async () => (await noteRecords(page, 'bodies'))[0]?.length).toBe(full.length)
        await openNotes(page)
        await expect(editor(page)).toContainText('文')
        expect(await noteRecords(page, 'bodies')).toEqual([full])
        expect(await noteRecords(page, 'drafts')).toEqual([])
    },
)

test(
    'auto-lock keeps a sealed recovery draft in the window while local writes fail',
    {
        tag: ['@notes.editor', '@notes.sync'],
    },
    async ({ page }) => {
        await protectNote(page)
        await page.clock.install()
        await unlockNote(page, '15 分钟')
        await expect(editor(page)).toBeVisible()
        await blockDraftWrites(page)
        await editor(page).fill('存储异常时的最新输入')
        await page.clock.fastForward(15 * 60000)
        await expect(editor(page)).toHaveCount(0)
        await expect(notes(page).getByText(/加密草稿暂存在此窗口/)).toBeVisible()
        await expect(notes(page)).not.toContainText('存储异常时的最新输入')
        await page.evaluate(() => Reflect.get(window, 'resumeWrites')())
        await unlockNote(page)
        await notes(page).getByRole('button', { name: '恢复草稿' }).press('Enter')
        await expect(editor(page)).toContainText('存储异常时的最新输入')
        await expect(notes(page).getByText(/加密草稿暂存在此窗口/)).toHaveCount(0)
        await editor(page).press('Control+s')
        await expect.poll(() => noteRecords(page, 'drafts')).toEqual([])
        await openNotes(page)
        await unlockNote(page)
        await expect(editor(page)).toContainText('存储异常时的最新输入')
    },
)

test(
    'directory organizes other notes without replacing the editor and jumps to parsed headings',
    { tag: ['@notes.tree', '@notes.editor'] },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await openNotes(page)
        await createFolder(page, '资料')
        await directoryCreate(page, '新增文档', '第一篇')
        await directoryCreate(page, '新增文档', '第二篇')
        const source = '# 计划\n\n~~~\n# 示例\n~~~\n\n复盘\n----\n\n## 计划'
        await edit(page, source)
        const row = (name: string) => side(page).locator('.library-tree').getByRole('button', { name, exact: true })
        const choose = (name: string) => page.getByRole('menuitem', { name, exact: true }).click()
        const original = await editor(page).elementHandle()
        await row('资料').click()
        await expect(row('第一篇')).toHaveCount(0)
        await expect(side(page).locator('.tree-dot')).toBeVisible()
        await side(page).getByRole('button', { name: '定位当前笔记' }).click()
        await row('第一篇').click({ button: 'right' })
        await choose('重命名')
        const field = side(page).getByRole('textbox', { name: '名称', exact: true })
        await field.fill('第二篇')
        await field.press('Enter')
        await expect(side(page).getByRole('alert')).toContainText('同名')
        await field.fill('归档')
        await field.press('Enter')
        await row('归档').press('F2')
        await field.press('Escape')
        await expect(row('归档')).toBeFocused()
        await row('归档').press('Shift+F10')
        await choose('添加到收藏')
        await expect(side(page).locator('.favorites')).toContainText('归档')
        await row('归档').click({ button: 'right' })
        await choose('复制笔记')
        await row('归档（副本）').press('Delete')
        await page.getByRole('dialog', { name: '移入回收站' }).getByRole('button', { name: '移入回收站' }).click()
        await expect(row('归档（副本）')).toHaveCount(0)
        expect(await original!.evaluate((el) => el.isConnected)).toBe(true)
        await expect(row('第二篇')).toHaveAttribute('aria-current', 'true')
        await side(page).getByRole('radio', { name: '大纲' }).press('Space')
        const outline = side(page).getByRole('navigation', { name: '大纲' })
        await expect(outline.getByRole('button')).toHaveCount(3)
        await outline.getByRole('button').last().click()
        await expect(editor(page)).toBeFocused()
        await expect(editor(page)).toContainText('## 计划')
        await notes(page).getByRole('button', { name: '阅读模式', exact: true }).click()
        await outline.getByRole('button').nth(1).click()
        await expect(notes(page).locator('.note-reading h2').first()).toHaveText('复盘')
        await openNotes(page)
        await expect(side(page).locator('.favorites')).toContainText('归档')
    },
)

test(
    'directory ignores dragging, reorders and moves via context menu and keeps the resized width',
    { tag: '@notes.tree' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await openNotes(page)
        await directoryCreate(page, '新增文件夹', '资料')
        await directoryCreate(page, '新增文档', 'Alpha')
        await directoryCreate(page, '新增文档', 'Beta')
        const separator = notes(page).getByRole('separator', { name: '调整目录宽度' })
        const startWidth = Number(await separator.getAttribute('aria-valuenow'))
        await separator.press('ArrowLeft')
        await expect(separator).toHaveAttribute('aria-valuenow', String(startWidth + 16))
        const tree = side(page).locator('.library-tree')
        const row = (name: string) => tree.getByRole('button', { name, exact: true })
        await row('Beta').hover()
        await page.mouse.down()
        // 反向用例：按住的时间必须超过拖动长按阈值，才能证明目录不会进入拖动。
        await page.waitForTimeout(400)
        await row('资料').hover()
        await page.mouse.up()
        await expect(heading(page, 'Beta')).toBeVisible()
        await expect(notes(page).getByRole('navigation', { name: '文档路径' }).getByRole('button')).toHaveText([
            '根目录',
        ])
        await expect(tree.locator('.tree-label')).toHaveText(['资料', 'Alpha', 'Beta'])
        await row('Beta').click({ button: 'right' })
        await page.getByRole('menuitem', { name: '上移', exact: true }).click()
        await expect(tree.locator('.tree-label')).toHaveText(['资料', 'Beta', 'Alpha'])
        await openNotes(page)
        await expect(tree.locator('.tree-label')).toHaveText(['资料', 'Beta', 'Alpha'])
        await expect(separator).toHaveAttribute('aria-valuenow', String(startWidth + 16))
        await row('Alpha').click({ button: 'right' })
        await page.getByRole('menuitem', { name: '移动到…' }).click()
        const move = page.getByRole('dialog', { name: '移动到文件夹' })
        await move.locator('select').selectOption({ label: '资料' })
        await move.getByRole('button', { name: '确认' }).click()
        await expect(move).toBeHidden()
        await expect(tree.locator('.tree-label')).toHaveText(['资料', 'Alpha', 'Beta'])
        await row('资料').click()
        await expect(row('Alpha')).toHaveCount(0)
        await expect(heading(page, 'Beta')).toBeVisible()
        await page.setViewportSize({ width: 1000, height: 640 })
        await expect(directoryToggle(page)).toHaveAttribute('aria-haspopup', 'dialog')
        await openLibrary(page)
        await row('资料').click()
        await row('Alpha').press('Shift+F10')
        await page.getByRole('menuitem', { name: '移动到…' }).press('Enter')
        await move.locator('select').selectOption('')
        await move.getByRole('button', { name: '确认' }).click()
        await expect(move).toBeHidden()
        await row('资料').click()
        await expect(row('Alpha')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(directoryToggle(page)).toBeFocused()
        await expect(heading(page, 'Beta')).toBeVisible()
    },
)

test(
    'directory hides protected text and clears the outline on lock',
    { tag: ['@notes.tree', '@notes.editor'] },
    async ({ page }) => {
        await protectNote(page)
        await openLibrary(page)
        const row = side(page).locator('.library-tree .tree-row')
        await row.click({ button: 'right' })
        await expect(page.getByRole('menuitem', { name: '打开并解锁' })).toBeVisible()
        await expect(page.getByRole('menuitem', { name: '复制笔记' })).toHaveCount(0)
        await expect(page.getByRole('menuitem', { name: '导出 Markdown' })).toHaveCount(0)
        await page.keyboard.press('Escape')
        await unlockNote(page)
        await expect(editor(page)).toBeVisible()
        await editor(page).fill('# 私有章节')
        await side(page).getByRole('radio', { name: '大纲' }).press('Space')
        await expect(side(page)).toContainText('私有章节')
        await notes(page).getByRole('button', { name: '立即锁定' }).click()
        await expect(side(page)).toContainText('解锁后查看大纲')
        await expect(notes(page)).not.toContainText('私有章节')
    },
)
