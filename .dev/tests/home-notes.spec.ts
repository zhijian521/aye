import { createHash, randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { checkHomeRows, home, navigation } from './fixtures/home'
import { useDesktopShell } from './fixtures/workbench'

test(
    'desktop home waits for its space, reads six bodies once and refreshes only changed notes',
    { tag: ['@home-notes', '@notes.sync'] },
    async ({ page }) => {
        const bodies: Record<string, string> = {}
        function body(text: string) {
            const hash = createHash('sha256').update(text).digest('hex')
            bodies[hash] = text
            return hash
        }
        const entries = Array.from({ length: 7 }, (_, index) => ({
            id: randomUUID(),
            kind: 'document',
            title: '文档 ' + index,
            hash: body(
                index === 1 ? 'aye:encrypted-note:2:once:salt:device:ticket:iv:' + 'x'.repeat(600) : '正文 ' + index,
            ),
            updatedAt: Date.now() - index * 60000,
            deletedAt: null,
            parentId: null,
        }))
        let generation = 1
        const reads: (string | string[])[] = []
        let fail = false
        let select!: () => void
        const selected = new Promise<void>((resolve) => (select = resolve))
        await page.exposeFunction(
            'testWorkspace',
            async (req: { op: string; kind: string; part?: string; hashes?: string[]; documentId?: string }) => {
                if (req.op === 'select') {
                    await selected
                    return { id: 'guest', lease: 'local', owner: null, settings: {} }
                }
                if (req.op === 'board') return { revision: 1, projects: [] }
                if (req.op === 'archive') return 0
                if (req.kind !== 'notes') return req.op === 'writeObject' ? 1 : null
                reads.push(req.part === 'bodies' ? (req.hashes ?? []) : (req.part ?? req.op))
                if (fail) throw new Error('busy')
                if (req.part === 'protection') {
                    expect(req.hashes).toEqual(entries.map((entry) => entry.hash))
                    return { version: generation, data: { protected: [entries[1].hash] } }
                }
                if (req.part === 'document') {
                    const { id, title, hash } = entries[0]
                    expect(req.documentId).toBe(id)
                    expect(req.hashes).toEqual([hash])
                    const draft = {
                        id: randomUUID(),
                        documentId: id,
                        title,
                        baseHash: hash,
                        updatedAt: Date.now(),
                        markdown: '上次没有保存的草稿',
                    }
                    return { version: generation, data: { body: bodies[hash], drafts: [draft] } }
                }
                const data =
                    req.part === 'library'
                        ? { library: { generation, entries } }
                        : { bodies: Object.fromEntries((req.hashes ?? []).map((key) => [key, bodies[key]])) }
                return { version: generation, data }
            },
        )
        await page.addInitScript(() => {
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string, args: { request: unknown }) =>
                        command === 'workspace_data'
                            ? Reflect.get(window, 'testWorkspace')(args.request)
                            : command === 'plugin:event|listen'
                              ? 1
                              : false,
                },
            })
        })
        const start = Date.now()
        await page.clock.install({ time: start })
        await page.goto('/')
        const card = home(page).locator('.notes-card')
        await expect(card).toBeVisible()
        const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
        // 在唤醒合并期间完成首次目录读取，强制延迟的聚焦检查晚于摘要返回。
        await page.clock.pauseAt(start + 15_000)
        await focus()
        await page.clock.runFor(1)
        select()
        const lines = card.locator('.excerpt')
        await expect(lines).toHaveText(['正文 0', '笔记已加密', '正文 2', '正文 3', '正文 4', '正文 5'])
        await page.clock.runFor(50)
        await page.clock.resume()
        expect(reads).toEqual(['library', entries.slice(0, 6).map((entry) => entry.hash)])
        fail = true
        await focus()
        const retry = card.getByRole('button', { name: '重新读取' })
        await expect(retry).toBeVisible()
        fail = false
        await retry.click()
        await expect(lines).toHaveCount(6)
        expect(reads.slice(2)).toEqual(['library', 'library'])
        entries[2].hash = body('有新内容')
        generation++
        await focus()
        await expect(lines.nth(2)).toHaveText('有新内容')
        expect(reads.slice(4)).toEqual(['library', [entries[2].hash]])

        reads.length = 0
        await card.getByRole('button', { name: /^文档 0/ }).click()
        const editor = page.locator('[contenteditable][aria-label="Markdown 正文"]')
        await expect(editor).toContainText('正文 0')
        await expect(page.getByRole('button', { name: '恢复草稿' })).toBeVisible()
        expect(reads.sort()).toEqual(['document', 'library', 'protection'])
        await navigation(page).getByRole('button', { name: '待办清单' }).click()
        await expect(editor).toHaveCount(0)
        reads.length = 0
        await navigation(page).getByRole('button', { name: '笔记文档' }).click()
        await expect(editor).toContainText('正文 0')
        await expect(page.getByRole('button', { name: '恢复草稿' })).toBeVisible()
        expect(reads.sort()).toEqual(['document', 'library'])
    },
)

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
    'home creates numbered blank documents and keeps the first pinned after the second is created',
    { tag: ['@home', '@home-notes', '@notes', '@home.shortcuts'] },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.goto('/')
        const shortcut = home(page).getByRole('button', { name: '新增文档', exact: true })
        const notes = home(page).locator('.recent-list .item-label')
        for (const title of ['无标题', '无标题 2']) {
            await shortcut.click()
            await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
            await navigation(page).getByRole('button', { name: '首页', exact: true }).click()
            if (title === '无标题') {
                await notes.first().click({ button: 'right' })
                await page.getByRole('menuitem', { name: '置顶', exact: true }).click()
            }
        }
        await expect(notes).toHaveText(['无标题', '无标题 2'])
    },
)

test(
    'home pins notes ahead of recent edits and restores keyboard focus on unpin',
    { tag: ['@home', '@home-notes', '@home-notes.display'] },
    async ({ page }, info) => {
        const { list, buttons, notes, write } = await openHomeWithNotes(page)
        const titles = list.locator('.item-label')
        const pinned = list.getByRole('img', { name: '已置顶' })
        const pin = page.getByRole('menuitem', { name: '置顶', exact: true })
        const unpin = page.getByRole('menuitem', { name: '取消置顶' })
        await page.setViewportSize(minimumViewport)
        await buttons.last().click({ button: 'right' })
        await expect(pin).toBeFocused()
        await pin.click()
        await expect(buttons.first()).toBeFocused()
        await expect(buttons.first()).toBeInViewport({ ratio: 0.99 })
        await expect(buttons.first()).toContainText(notes[5].text)
        await buttons.nth(2).press('Shift+F10')
        await pin.press('Enter')
        await expect(pinned).toHaveCount(2)
        await expect(titles).toHaveText([1, 5, 0, 2, 3, 4].map((i) => notes[i].entry.title))
        await buttons.first().press('Shift+F10')
        await expect(unpin).toBeFocused()
        await page.screenshot({ path: info.outputPath('home-pinned-menu.png') })
        await page.keyboard.press('Escape')
        await expect(buttons.first()).toBeFocused()
        await home(page).getByRole('button', { name: '简洁模式' }).click()
        const search = home(page).getByRole('searchbox')
        await search.fill('笔记')
        const matches = home(page).getByRole('listbox')
        await expect(matches).toBeInViewport({ ratio: 1 })
        await expect(matches.getByRole('option', { name: /笔记文档/ }).first()).toContainText(notes[0].entry.title)
        await search.press('Escape')
        await home(page).getByRole('button', { name: '详细模式' }).click()
        await expect(pinned).toHaveCount(2)
        notes[6].entry.updatedAt = notes[0].entry.updatedAt + 1
        await write(2)
        await page.reload()
        await expect(titles).toHaveText([1, 5, 6, 0, 2, 3].map((i) => notes[i].entry.title))
        await expect(buttons.nth(1)).toContainText(notes[5].text)
        await buttons.nth(1).press('Shift+F10')
        await unpin.press('Enter')
        await expect(buttons.first()).toBeFocused()
        await expect(titles).toHaveText([1, 6, 0, 2, 3, 4].map((i) => notes[i].entry.title))
        notes.splice(1, 1)
        await write(3)
        await page.reload()
        await expect(buttons.first()).toContainText(notes[5].text)
        await expect(buttons).toHaveCount(6)
        await expect(pinned).toHaveCount(0)
    },
)

test(
    'home keeps pins and view usable when local preferences cannot be saved',
    { tag: ['@home', '@home-notes', '@home-notes.display'] },
    async ({ page }) => {
        const { buttons, notes } = await openHomeWithNotes(page)
        await page.evaluate(() => {
            const save = Storage.prototype.setItem
            Storage.prototype.setItem = function (key, value) {
                if (key.startsWith('aye.home.')) throw new DOMException('quota', 'QuotaExceededError')
                save.call(this, key, value)
            }
        })
        await buttons.nth(1).press('Shift+F10')
        await page.getByRole('menuitem', { name: '置顶', exact: true }).press('Enter')
        await expect(page.locator('.message-text')).toHaveText('工作台偏好未能保存到本机。')
        await expect(buttons.first()).toContainText(notes[1].text)
        await home(page).getByRole('button', { name: '简洁模式' }).press('Enter')
        await expect(buttons).toHaveCount(0)
        await home(page).getByRole('button', { name: '详细模式' }).press('Enter')
        await expect(buttons.first()).toContainText(notes[1].text)
    },
)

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
