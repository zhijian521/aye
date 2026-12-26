import { createHash, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { checkHomeRows, home, navigation } from './fixtures/home'
import { useDesktopShell } from './fixtures/workbench'

async function openHomeWithNotes(page: Page) {
    await useDesktopShell(page)
    await page.goto('/')
    await expect(home(page).locator('.notes-card .card-empty')).toBeVisible()
    const notes = Array.from({ length: 7 }, (_, index) => {
        const text = `正文摘要 ${index + 1}`
        const entry = {
            id: randomUUID(),
            title: `笔记 ${index + 1}`,
            kind: 'document',
            parentId: null,
            deletedAt: null,
            updatedAt: Date.now() - index * 86_400_000,
            hash: createHash('sha256').update(text).digest('hex'),
        }
        return { entry, text }
    })
    const write = (generation: number) =>
        page.evaluate(
            ({ notes, generation }) =>
                new Promise<void>((resolve, reject) => {
                    const open = indexedDB.open('aye.notes', 1)
                    open.onerror = () => reject(open.error)
                    open.onsuccess = () => {
                        const db = open.result
                        const tx = db.transaction(['library', 'bodies'], 'readwrite')
                        tx.objectStore('library').put(
                            { generation, entries: notes.map((note) => note.entry) },
                            'current',
                        )
                        for (const { entry, text } of notes) tx.objectStore('bodies').put(text, entry.hash)
                        tx.oncomplete = () => {
                            db.close()
                            resolve()
                        }
                        tx.onabort = () => {
                            db.close()
                            reject(tx.error)
                        }
                    }
                }),
            { notes: [...notes].reverse(), generation },
        )
    await write(1)
    await page.reload()
    const list = home(page).getByRole('region', { name: '最近笔记' }).getByRole('list')
    const buttons = list.getByRole('button')
    await expect(list.locator('.item-label')).toHaveText(notes.slice(0, 6).map((note) => note.entry.title))
    await expect(buttons.last()).toContainText('正文摘要 6')
    return { list, buttons, notes, write }
}

test(
    'home shows the six most recent notes in three rows with keyboard and wheel access',
    { tag: ['@home', '@home-notes', '@home-notes.display'] },
    async ({ page }, info) => {
        const { list, buttons } = await openHomeWithNotes(page)
        await checkHomeRows(page, list)
        await buttons.nth(2).focus()
        await page.keyboard.press('Tab')
        await expect(buttons.nth(3)).toBeFocused()
        await expect(buttons.nth(3)).toBeInViewport({ ratio: 0.99 })
        await page.setViewportSize(standardViewport)
        await expect(buttons.first()).toBeInViewport({ ratio: 0.99 })
        await expect(buttons.last()).toBeInViewport({ ratio: 0.99 })
        for (const theme of ['stone', 'nacre']) {
            if (theme === 'nacre') {
                await page.evaluate(() => localStorage.setItem('aye.settings.theme', 'nacre'))
                await page.reload()
            }
            await expect(page.locator('html')).toHaveAttribute('data-aye-theme', theme)
            for (const size of [standardViewport, minimumViewport]) {
                await page.setViewportSize(size)
                await expect(buttons.first()).toContainText('正文摘要 1')
                await expect(buttons.first().locator('.item-label')).toBeVisible()
                expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
                await page.screenshot({ path: info.outputPath(`recent-${theme}-${size.width}.png`) })
            }
        }
    },
)

test(
    'refocusing home keeps recent excerpts mounted and reads only changed bodies',
    { tag: ['@home', '@home-notes', '@home-notes.display'] },
    async ({ page }) => {
        const { list, buttons, notes, write } = await openHomeWithNotes(page)
        await buttons.first().focus()
        const probe = await list.evaluateHandle((list) => {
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
                state: () => ({ catalogs, reads, retained: excerpts.map((node) => list.contains(node)) }),
                restore: () => {
                    IDBObjectStore.prototype.get = get
                },
            }
        })
        const state = () => probe.evaluate((probe) => probe.state())
        try {
            for (const count of [1, 2]) {
                await page.evaluate(() => window.dispatchEvent(new Event('focus')))
                await expect.poll(async () => (await state()).catalogs).toBe(count)
                expect((await state()).retained).toEqual(Array(6).fill(true))
                expect((await state()).reads).toEqual([])
                await expect(buttons.first()).toBeFocused()
            }
            await page.locator('.rail-settings').press('Enter')
            await expect(list).toHaveCount(0)
            await page.locator('.rail-entry[aria-label="工作台"]').press('Enter')
            await expect(buttons.first()).toContainText(notes[0].text)
            await expect.poll(async () => (await state()).catalogs).toBe(3)
            expect((await state()).reads).toEqual([])
            notes[2].text = '另一窗口编辑后的正文'
            notes[2].entry.hash = createHash('sha256').update(notes[2].text).digest('hex')
            notes[2].entry.updatedAt = notes[0].entry.updatedAt + 1
            await write(2)
            await page.evaluate(() => window.dispatchEvent(new Event('focus')))
            await expect(buttons.first()).toContainText(notes[2].text)
            await expect(buttons.nth(1)).toContainText(notes[0].text)
            expect((await state()).reads).toEqual([notes[2].entry.hash])
        } finally {
            await probe.evaluate((probe) => probe.restore())
            await probe.dispose()
        }
    },
)

test(
    'home keeps the keyboard suggestion on the same note when a focus refresh reorders matches',
    { tag: ['@home', '@home.composer', '@home-notes'] },
    async ({ page }) => {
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
    },
)

test(
    'a removed search match cannot redirect Enter to a web search on focus',
    { tag: ['@home', '@home.composer', '@home-notes'] },
    async ({ page }) => {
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
    },
)

test(
    'home refreshes recent note titles edited in another window',
    { tag: ['@home', '@home-notes', '@home-notes.display'] },
    async ({ page, context }) => {
        await page.goto('/')
        await navigation(page).getByRole('button', { name: '笔记文档' }).press('Enter')
        await page.getByRole('region', { name: '文件夹内容' }).getByRole('button', { name: '新增文档' }).press('Enter')
        await expect(page.getByRole('heading', { name: '无标题', exact: true })).toBeVisible()
        await expect(page.locator('[contenteditable][aria-label="Markdown 正文"]')).toBeFocused()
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
    },
)
