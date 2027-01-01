import { createHash, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { effectScope, ref } from 'vue'
import { minimumViewport } from './fixtures/desktop-viewport'
import { applyNoteEdit, installNoteReads } from './fixtures/desktop-notes'
import { installHabitEdits } from './fixtures/desktop-habits'
import { addBookmark, bookmarks, home, navigation, signIn } from './fixtures/home'

import type { Bookmark, BookmarkChange } from '../../app/src/contracts/bookmarks'
import type { Outgoing } from '../../app/src/contracts/todo-exchange'

test(
    'desktop sign-out keeps synced data editable offline and only the original account can resume uploads',
    {
        tag: [
            '@account',
            '@home.composer',
            '@home-tasks',
            '@home-notes',
            '@todos',
            '@todos.sync',
            '@notes',
            '@bookmarks',
            '@habits',
            '@account.sync',
            '@home.shortcuts.sync',
            '@notes.sync',
            '@account.service',
        ],
    },
    async ({ page }) => {
        const origin = 'https://workspace.example.test'
        let markdown = '离线可读的正文'
        let revision = 1
        let failNotes = true
        const note = {
            id: randomUUID(),
            title: '同步笔记',
            kind: 'document',
            hash: createHash('sha256').update(markdown).digest('hex'),
            updatedAt: Date.now(),
            deletedAt: null,
            parentId: null,
        }
        const task = { id: randomUUID(), title: '同步待办', description: '', dueDate: '2020-01-01', completed: false }
        const project = { id: randomUUID(), title: '工作', archived: false, tasks: [task] }
        let taskRevision = 1
        let pendingTask: Outgoing | undefined
        const uploads: [string, Outgoing][] = []
        const habit = {
            type: 'goal',
            habitId: randomUUID(),
            value: {
                title: '同步习惯',
                period: 'week',
                unit: 'times',
                target: 3,
                paused: false,
                plan: {
                    start: '2026-01-01',
                    weeks: 0,
                    weekdays: [1, 2, 3, 4, 5, 6, 0],
                    sections: ['', '', '', '', '', '', ''],
                    noteId: '',
                    activities: [],
                    pinned: false,
                    archived: false,
                },
                position: 0,
            },
        }
        const remote: Bookmark[] = [{ id: randomUUID(), title: '同步书签', url: 'https://example.org/' }]
        let remoteShortcuts = { revision: 1, ids: ['action-note', 'action-task'] }
        const objects = new Map<string, { version: number; data: unknown }>()
        const calls: string[] = []
        let selected = 'guest'
        let downloaded = false
        let delayTotals = false
        let releaseTotals: (() => void) | undefined
        let delayStats = false
        let releaseStats: (() => void) | undefined
        await page.exposeFunction(
            'testWorkspace',
            (
                command: string,
                req: {
                    op: string
                    operation: string
                    command: Outgoing['body']['command']
                    revision: number
                    mode: string
                    origin: string
                    user: string
                    lease: string
                    kind: string
                    version: number
                    data: unknown
                    edit?: Parameters<typeof applyNoteEdit>[1]
                    body: {
                        username: string
                        changes: BookmarkChange[]
                        inspect?: boolean
                        send?: Outgoing
                        markdown: string
                        entries: (typeof note)[]
                        ids: string[]
                    }
                },
            ) => {
                if (command === 'request_aye_account') {
                    calls.push(req.operation)
                    const ok = (data: unknown) => ({ status: 200, data })
                    if (req.operation === 'login') {
                        const { username } = req.body
                        return ok({
                            user: { id: username, username, nickname: username, role: 'member' },
                            rolling: true,
                            protectedToken: [1, 2],
                        })
                    }
                    if (req.operation === 'readNotesCatalog') {
                        if (selected === 'bob') return ok({ revision: 0, entries: [] })
                        if (failNotes) return { status: 503, data: {} }
                        return ok({ revision, entries: [note] })
                    }
                    if (req.operation === 'storeNoteBody') {
                        markdown = req.body.markdown
                        return ok({})
                    }
                    if (req.operation === 'updateNotesCatalog') {
                        Object.assign(note, req.body.entries[0])
                        return ok({ status: 'saved', catalog: { revision: ++revision, entries: [note] } })
                    }
                    if (req.operation === 'readBookmarks' && selected === 'bob') return ok({ bookmarks: [] })
                    if (req.operation === 'readHomeShortcuts')
                        return ok(selected === 'alice' ? remoteShortcuts : { revision: 0, ids: null })
                    if (req.operation === 'updateHomeShortcuts') {
                        expect(selected).toBe('alice')
                        remoteShortcuts = { revision: remoteShortcuts.revision + 1, ids: req.body.ids }
                        return ok({ ...remoteShortcuts, conflict: false })
                    }
                    if (req.operation === 'readNoteBody') return ok({ markdown })
                    if (req.operation === 'readHabitChanges')
                        return ok({ status: 'ready', revision: 1, reset: true, nextOffset: null, changes: [habit] })
                    if (req.operation === 'exchangeTodos' && req.body.send) {
                        uploads.push([selected, req.body.send])
                        return ok({ status: 'saved', operation: req.body.send.operation })
                    }
                    if (req.operation === 'exchangeTodos' && req.body.inspect && delayTotals) {
                        return new Promise((resolve) => {
                            releaseTotals = () => resolve(ok({ version: 1, tasks: 99, archives: 0, historyBytes: 0 }))
                        })
                    }
                    if (req.operation === 'exchangeTodos')
                        return ok(
                            req.body.inspect
                                ? { version: 1, tasks: 1, archives: 0, historyBytes: 0 }
                                : { status: 'ready', through: 1, next: null, entries: [] },
                        )
                    if (req.operation === 'updateBookmarks') {
                        for (const change of req.body.changes) if (change.type === 'add') remote.push(change.bookmark)
                    }
                    return ok({ bookmarks: remote })
                }
                if (req.op === 'select') {
                    if (req.mode === 'account') selected = req.origin === origin ? req.user : 'guest'
                    if (req.mode === 'local' || (req.mode === 'resume' && req.origin !== origin)) selected = 'guest'
                    return {
                        id: selected,
                        lease: selected,
                        owner: selected === 'guest' ? null : JSON.stringify([origin, selected]),
                        settings: selected === 'alice' ? { todos: true } : {},
                    }
                }
                if (req.lease !== selected) throw new Error('changed')
                const key = selected + '/' + req.kind
                if (req.op === 'readObject') return objects.get(key) ?? null
                if (req.op === 'writeObject') {
                    const previous = objects.get(key)
                    const apply = req.kind === 'habits' ? installHabitEdits() : applyNoteEdit
                    const data = req.edit ? apply(previous?.data, req.edit) : req.data
                    objects.set(key, { version: req.version + 1, data })
                    return req.version + 1
                }
                const active = selected === 'alice' && downloaded
                if (req.op === 'board')
                    return { revision: active ? taskRevision : 0, projects: active ? [project] : [] }
                if (active && req.op === 'save' && req.command.type === 'task.edit') {
                    pendingTask = {
                        operation: req.operation,
                        revision: ++taskRevision,
                        body: { command: req.command, base: { ...task } },
                    }
                    task.title = String(req.command.title)
                    return true
                }
                if (active && req.op === 'queue') return pendingTask ?? null
                if (
                    active &&
                    req.op === 'ack' &&
                    req.operation === pendingTask?.operation &&
                    req.revision === pendingTask.revision
                ) {
                    pendingTask = undefined
                    return true
                }
                if (req.op === 'spaces') {
                    const stats = {
                        choices: [],
                        backups: [],
                        modules: [],
                        bytes: 0,
                        tasks: Number(active),
                        archives: 0,
                        pending: 0,
                        downloaded: 0,
                    }
                    if (delayStats && active)
                        return new Promise((resolve) => {
                            releaseStats = () => resolve(stats)
                        })
                    return stats
                }
                if (req.op === 'cursor') return { since: Number(active) }
                if (req.op === 'receive') {
                    downloaded = true
                    return { changed: !active }
                }
                if (req.op === 'archive') return 0
                return null
            },
        )
        await page.clock.install()
        await page.addInitScript(installNoteReads)
        await page.addInitScript((origin) => {
            localStorage.setItem('aye.account.service-origin', origin)
            const callbacks: unknown[] = []
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: (fn: unknown) => callbacks.push(fn) - 1,
                    invoke: async (
                        command: string,
                        args: { request: { op?: string }; event?: string; handler: number },
                    ) => {
                        if (command === 'plugin:event|listen') {
                            if (args.event === 'main-in-tray')
                                Reflect.set(window, 'trayListener', callbacks[args.handler])
                            return 1
                        }
                        if (!['workspace_data', 'request_aye_account'].includes(command)) return false
                        const result = await Reflect.get(window, 'testWorkspace')(command, args.request)
                        return args.request.op === 'readObject'
                            ? Reflect.get(window, 'readTestObject')(args.request, result)
                            : result
                    },
                },
            })
        }, origin)
        const item = home(page).getByRole('checkbox', { name: task.title })
        const recent = home(page).getByRole('button', { name: /^同步笔记/ })
        const link = (title: string) => bookmarks(page).getByRole('button', { name: title, exact: true })
        const settings = page.getByRole('region', { name: '数据与同步' })
        const shortcuts = home(page).getByRole('list', { name: '快捷入口' }).getByRole('button')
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
        await expect(shortcuts).toHaveText(['新增文档', '新增待办'])
        await expect(item).toBeVisible()
        await expect(link('同步书签')).toBeVisible()
        await expect.poll(() => calls).toContain('readNotesCatalog')
        const reads = () => calls.filter((op) => op === 'readNotesCatalog').length
        const beforeOnline = reads()
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect.poll(reads).toBeGreaterThan(beforeOnline)
        // The recovery itself has no online or focus event. The retry timer must resume the download.
        failNotes = false
        await expect
            .poll(() => objects.get('alice/notes')?.data, { timeout: 10000 })
            .toMatchObject({ bodies: { [note.hash]: markdown } })
        await expect(recent).toBeVisible()
        await page.evaluate(() => Reflect.get(window, 'trayListener')({ payload: true }))
        const inTray = calls.length
        await page.clock.fastForward(31_000)
        await expect
            .poll(() => calls.slice(inTray))
            .toEqual(expect.arrayContaining(['exchangeTodos', 'readHabitChanges', 'readBookmarks']))
        await page.evaluate(() => Reflect.get(window, 'trayListener')({ payload: false }))
        await expect.poll(() => calls.slice(inTray)).toContain('readNotesCatalog')
        await recent.press('Shift+F10')
        await page.getByRole('menuitem', { name: '置顶', exact: true }).press('Enter')
        const pin = recent.getByRole('img', { name: '已置顶' })
        await expect(pin).toBeVisible()
        await signOut('alice')
        const offline = calls.length
        await expect(item).toBeVisible()
        await expect(recent).toBeVisible()
        await expect(link('同步书签')).toBeVisible()
        await expect(link('访客书签')).toBeHidden()
        await navigation(page).getByRole('button', { name: '待办清单' }).press('Enter')
        await page.locator('.agenda-title').filter({ hasText: task.title }).press('Enter')
        const title = page.getByRole('dialog', { name: '修改待办' }).getByLabel('任务标题')
        await title.fill('离线改名')
        await title.press('Control+Enter')
        await expect(title).toBeHidden()
        const saved = pendingTask
        expect(saved).toMatchObject({
            body: { command: { id: task.id, title: '离线改名' }, base: { title: '同步待办' } },
        })
        await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
        const edited = home(page).getByRole('checkbox', { name: '离线改名' })
        await addBookmark(page, '退出后新增')
        await home(page).getByRole('button', { name: '修改快捷入口' }).press('Enter')
        const shortcutEditor = page.getByRole('dialog', { name: '修改快捷入口' })
        await shortcutEditor.getByRole('checkbox', { name: '新增闹钟' }).press('Space')
        await shortcutEditor.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(shortcutEditor).toBeHidden()
        await page.reload()
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect(edited).toBeVisible()
        await expect(link('退出后新增')).toBeVisible()
        await expect(shortcuts).toHaveText(['新增文档', '新增待办', '新增闹钟'])
        await expect(pin).toBeVisible()
        await recent.press('Enter')
        await expect(page.getByLabel('Markdown 正文')).toContainText(markdown)
        const resume = page.getByRole('button', { name: '继续编辑', exact: true })
        if (await resume.isVisible()) await resume.press('Enter')
        const changed = '退出后编辑，登录时在首页补传'
        await page.getByLabel('Markdown 正文').fill(changed)
        await navigation(page).getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
        await expect(page.getByRole('article', { name: '同步习惯' })).toBeVisible()
        await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
        expect(calls.slice(offline)).toEqual([])
        await expect
            .poll(() => objects.get('alice/notes')?.data)
            .toMatchObject({ bodies: { [createHash('sha256').update(changed).digest('hex')]: changed } })
        await signIn(page, 'bob')
        await expect(shortcuts).toHaveText(['新增待办', '新增文档', '新增闹钟'])
        await expect.poll(() => objects.get('bob/notes')?.data).toMatchObject({ library: { entries: [] } })
        await expect(link('访客书签')).toBeHidden()
        await expect(link('退出后新增')).toBeHidden()
        await expect(edited).toBeHidden()
        await expect(recent).toBeHidden()
        await signOut('bob')
        expect(calls.slice(offline)).not.toContain('updateBookmarks')
        expect(calls.slice(offline)).not.toContain('storeNoteBody')
        expect(calls.slice(offline)).not.toContain('updateNotesCatalog')
        expect(calls.slice(offline)).not.toContain('updateHomeShortcuts')
        expect(uploads).toEqual([])
        expect(pendingTask).toEqual(saved)
        await signIn(page, 'alice')
        await expect.poll(() => pendingTask).toBeUndefined()
        expect(uploads).toEqual([['alice', saved]])
        await expect(edited).toBeVisible()
        await expect.poll(() => revision).toBe(2)
        await expect(pin).toBeVisible()
        expect(markdown).toBe(changed)
        await expect.poll(() => remote.map((item) => item.title)).toEqual(['同步书签', '退出后新增'])
        await expect
            .poll(() => remoteShortcuts)
            .toEqual({ revision: 2, ids: ['action-note', 'action-task', 'action-alarm'] })

        // 另一台设备修改了偏好。从同步设置处理冲突时，只为本次访问展开首页卡片。
        remoteShortcuts = { revision: 3, ids: ['action-note'] }
        await home(page).getByRole('button', { name: '修改快捷入口' }).press('Enter')
        await shortcutEditor.getByRole('checkbox', { name: '新增闹钟' }).press('Space')
        await shortcutEditor.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(home(page).getByRole('button', { name: '保留本机偏好' })).toBeVisible()
        await home(page).getByRole('button', { name: '简洁模式' }).press('Enter')
        await page.getByRole('button', { name: '我的账号：alice' }).press('Enter')
        await settings.getByRole('button', { name: '前往工作台处理' }).press('Enter')
        await home(page).getByRole('button', { name: '保留本机偏好' }).press('Enter')
        await expect.poll(() => remoteShortcuts).toEqual({ revision: 4, ids: ['action-note', 'action-task'] })
        await navigation(page).getByRole('button', { name: '日历', exact: true }).press('Enter')
        await navigation(page).getByRole('button', { name: '首页', exact: true }).press('Enter')
        await expect(shortcuts).toHaveCount(0)
        await home(page).getByRole('button', { name: '详细模式' }).press('Enter')
        await signOut('alice')
        await expect(link('退出后新增')).toBeVisible()
        delayStats = true
        const rail = page.getByRole('navigation', { name: '一级导航' })
        await rail.getByRole('button', { name: '设置', exact: true }).press('Enter')
        await page.getByRole('button', { name: '账号', exact: true }).press('Enter')
        await expect.poll(() => !!releaseStats).toBe(true)
        const quick = page.getByRole('dialog', { name: '快速输入' })
        await page.keyboard.press('F1')
        await quick.locator('select').selectOption('local')
        await quick.getByRole('searchbox').fill('同步书签')
        await expect(quick.getByRole('option', { name: /同步书签/ })).toBeVisible()
        try {
            await page.evaluate(() =>
                window.dispatchEvent(
                    new StorageEvent('storage', {
                        key: 'aye.account.service-origin',
                        newValue: 'https://other.example.test',
                    }),
                ),
            )
            await expect(settings.getByRole('region', { name: '活动待办' })).toContainText('0')
        } finally {
            releaseStats?.()
        }
        await expect(settings.getByRole('button', { name: '立即备份' })).toBeEnabled()
        await expect(settings.getByText('当前会话已更改，请重试。')).toBeHidden()
        await expect(quick).toHaveCount(0)
        await page.keyboard.press('F1')
        await expect(quick.getByRole('searchbox')).toHaveValue('')
        await quick.locator('select').selectOption('local')
        await quick.getByRole('searchbox').fill('同步书签')
        await expect(quick.getByText('没有匹配的本机内容')).toBeVisible()
        await page.keyboard.press('Escape')
        await rail.getByRole('button', { name: '工作台', exact: true }).press('Enter')
        await expect(link('访客书签')).toBeVisible()
        await expect(link('退出后新增')).toBeHidden()
    },
)

test(
    'bookmark moves publish one committed order, skip unchanged targets and keep the latest pending queue',
    { tag: ['@logic', '@bookmarks', '@bookmarks.sync'] },
    async () => {
        const { createWorkspace } = await import('../../app/src/shared/workspace')
        const { useBookmarks } = await import('../../app/src/features/workbench/use-bookmarks')
        const scope = effectScope()
        const items = ['a', 'b', 'c'].map((id) => ({ id, title: id, url: 'https://example.org/' + id }))
        let stored = { bookmarks: items, pending: [] as BookmarkChange[] }
        const calls: unknown[] = []
        let version = 1
        let beforeSave: (() => void) | undefined
        const workspace = createWorkspace(async <T>(req: Record<string, unknown>) => {
            if (req.op === 'select') return { id: 'alice', owner: 'alice', lease: '1', settings: {} } as T
            calls.push(req.op)
            if (req.op === 'readObject') return { data: structuredClone(stored), version } as T
            const hook = beforeSave
            beforeSave = undefined
            hook?.()
            if (req.version !== version) throw { code: 'conflict' }
            stored = structuredClone(req.data) as typeof stored
            return ++version as T
        })
        await workspace.select('resume')
        const list = scope.run(() =>
            useBookmarks(
                ref(),
                ref('alice'),
                () => {
                    throw new Error('offline')
                },
                workspace,
            ),
        )!
        const order = () => list.items.value.map((item) => item.id).join('')
        const move = (id: string, beforeId: string | null) => list.edit({ type: 'move', id, beforeId })
        try {
            await expect.poll(order).toBe('abc')
            calls.length = 0
            await move('a', null)
            expect(calls).toEqual(['readObject', 'writeObject'])
            expect(order()).toBe('bca')
            const published = list.items.value
            for (const target of [null, 'a', 'missing']) await move('a', target)
            await move('b', 'c')
            expect(list.items.value).toBe(published)
            expect(stored.pending).toHaveLength(1)
            expect(version).toBe(2)
            beforeSave = () => {
                throw new Error('full')
            }
            await expect(move('a', 'b')).rejects.toThrow('full')
            expect(order()).toBe('bca')
            beforeSave = () => {
                stored.pending.push({ type: 'move', id: 'a', beforeId: 'b' })
                version++
            }
            await move('a', 'b')
            expect(version).toBe(3)
            expect(order()).toBe('abc')
            await Promise.all([move('c', 'a'), move('b', 'a')])
            expect(order()).toBe('cba')
            expect(stored.pending).toHaveLength(4)
        } finally {
            scope.stop()
        }
    },
)

test(
    'workbench disposal retires shared retries and queued icons before late replies',
    { tag: ['@logic', '@bookmarks', '@bookmarks.sync', '@home.shortcuts.sync'] },
    async () => {
        const { createWorkspace } = await import('../../app/src/shared/workspace')
        const { useWorkbenchSync } = await import('../../app/src/features/workbench/workbench-sync')
        const scope = effectScope()
        const writes: unknown[] = []
        const workspace = createWorkspace(async <T>(req: Record<string, unknown>) => {
            if (req.op === 'select') return { id: 'alice', owner: 'alice', lease: '1', settings: {} } as T
            if (req.op === 'writeObject') writes.push(req.kind)
            const data =
                req.kind === 'bookmarks' ? { bookmarks: [], pending: [] } : { ids: null, revision: 0, pending: false }
            return { data, version: 1 } as T
        })
        await workspace.select('resume')
        let release!: () => void
        const slow = new Promise<void>((resolve) => {
            release = resolve
        })
        let lists = 0
        let preferences = 0
        let icons = 0
        const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
        Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true })
        try {
            const sync = scope.run(() =>
                useWorkbenchSync(
                    workspace,
                    ref({ owner: 'alice', session: 1 }),
                    {
                        serviceOrigin: ref('https://workspace.example.test'),
                        workspaceOwner: ref('alice'),
                        bookmarks: () => ({
                            async load() {
                                lists++
                                await slow
                                return [{ id: randomUUID(), title: '迟到的结果', url: 'https://example.org/' }]
                            },
                            save: async () => {
                                throw new Error('unexpected upload')
                            },
                        }),
                        homeShortcuts: () => ({
                            async load() {
                                preferences++
                                await slow
                                return { revision: 1, ids: ['action-note'] }
                            },
                            save: async () => {
                                throw new Error('unexpected upload')
                            },
                        }),
                        async bookmarkIcon() {
                            icons++
                            await slow
                            return 'late icon'
                        },
                    },
                    () => {},
                ),
            )!
            const requests = Array.from({ length: 6 }, (_, i) => sync.bookmarkIcons.value(i + '.example.org'))
            await expect.poll(() => [lists, preferences, icons]).toEqual([1, 1, 4])
            const retry = sync.workbenchSync.value.retry()
            scope.stop()
            release()
            await retry
            expect(await Promise.all(requests)).toEqual(Array(6).fill(undefined))
            expect([lists, preferences, icons]).toEqual([1, 1, 4])
            expect(writes).toEqual([])
            expect(sync.workbenchSync.value.lastSynced).toBe(0)
        } finally {
            release()
            scope.stop()
            if (previous) Object.defineProperty(globalThis, 'window', previous)
            else Reflect.deleteProperty(globalThis, 'window')
        }
    },
)

function installDesktopWorkspace(origin: string) {
    localStorage.setItem('aye.account.service-origin', origin)
    Object.assign(window, {
        isTauri: true,
        __TAURI_INTERNALS__: {
            metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
            transformCallback: () => 1,
            invoke: async (command: string, args: { request: unknown }) =>
                ['workspace_data', 'request_aye_account'].includes(command)
                    ? Reflect.get(window, 'testWorkspace')(command, args.request)
                    : command === 'plugin:event|listen'
                      ? 1
                      : false,
        },
    })
}

test(
    'a restored todo conflict fills the merge title and polling preserves edits until the operation changes',
    { tag: ['@todos.sync', '@account.sync', '@todos'] },
    async ({ page }) => {
        const origin = 'https://workspace.example.test'
        let reads = 0
        let operation = randomUUID()
        let title = '本机标题'
        await page.exposeFunction('testWorkspace', (command: string, request: { op: string; operation: string }) => {
            if (command === 'request_aye_account') {
                const login = {
                    user: { id: 'alice', username: 'alice', nickname: 'Alice', role: 'member' },
                    token: 'a'.repeat(43),
                }
                return { status: 200, data: request.operation === 'login' ? login : {} }
            }
            if (request.op === 'select')
                return {
                    id: 'alice',
                    lease: 'alice',
                    owner: JSON.stringify([origin, 'alice']),
                    settings: {
                        todos: true,
                        notes: false,
                        bookmarks: false,
                        habits: false,
                        reminders: false,
                        fantasy: false,
                    },
                }
            if (request.op === 'board') return { revision: 4, projects: [] }
            if (request.op === 'spaces')
                return {
                    choices: [],
                    backups: [],
                    modules: [],
                    bytes: 0,
                    tasks: 0,
                    archives: 0,
                    pending: 1,
                    downloaded: 0,
                }
            if (request.op === 'queue') {
                reads++
                return {
                    operation,
                    revision: 4,
                    body: { command: { type: 'task.edit', title }, base: { title: '初稿' } },
                    conflict: { title: '云端标题' },
                }
            }
            return null
        })
        await page.addInitScript(installDesktopWorkspace, origin)
        await page.goto('/')
        await signIn(page, 'alice')
        await expect.poll(() => reads).toBeGreaterThan(0)
        await page.getByRole('button', { name: '我的账号：alice' }).press('Enter')
        const field = page.getByLabel('合并后的标题')
        await expect(field).toHaveValue(title)
        await field.fill('手动合并')
        const before = reads
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect.poll(() => reads).toBeGreaterThan(before)
        await expect(field).toHaveValue('手动合并')
        operation = randomUUID()
        title = '另一个冲突'
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect(field).toHaveValue(title)
    },
)

test(
    'workbench resume ignores the previous download and unchanged bookmarks do not rewrite the local copy',
    { tag: ['@bookmarks', '@bookmarks.sync', '@home.shortcuts.sync', '@account.sync'] },
    async ({ page }) => {
        const origin = 'https://workspace.example.test'
        const owner = JSON.stringify([origin, 'alice'])
        const saved = { id: randomUUID(), title: '已保存', url: 'https://example.org/', folderPath: ['工作'] }
        const objects = new Map<string, { version: number; data: unknown }>()
        objects.set('bookmarks', { version: 7, data: { bookmarks: [saved], pending: [] } })
        const writes: Bookmark[][] = []
        let localReads = 0
        let downloads = 0
        let preferences = 0
        let remote = saved
        let release: (() => void) | undefined
        await page.exposeFunction(
            'testWorkspace',
            async (
                command: string,
                req: {
                    op: string
                    kind: string
                    operation: string
                    settings: Record<string, boolean>
                    version: number
                    data: { bookmarks: Bookmark[] }
                },
            ) => {
                if (command === 'request_aye_account') {
                    const ok = (data: unknown) => ({ status: 200, data })
                    if (req.operation === 'login')
                        return ok({
                            user: { id: 'alice', username: 'alice', nickname: 'Alice', role: 'member' },
                            token: 'a'.repeat(43),
                        })
                    if (req.operation === 'readHomeShortcuts') {
                        preferences++
                        return ok({ revision: 0, ids: null })
                    }
                    if (req.operation === 'readBookmarks') {
                        const snapshot = remote
                        if (++downloads === 2)
                            await new Promise<void>((resolve) => {
                                release = resolve
                            })
                        return ok({ bookmarks: [snapshot] })
                    }
                    return ok({})
                }
                if (req.op === 'select')
                    return {
                        id: 'alice',
                        lease: 'alice',
                        owner,
                        settings: { notes: false, habits: false, todos: false, reminders: false, fantasy: false },
                    }
                if (req.op === 'board') return { revision: 0, projects: [] }
                if (req.op === 'spaces')
                    return {
                        choices: [],
                        backups: [],
                        modules: [],
                        bytes: 0,
                        tasks: 0,
                        archives: 0,
                        pending: 0,
                        downloaded: 0,
                    }
                if (req.op === 'preferences') return req.settings
                if (req.op === 'readObject' && req.kind === 'bookmarks') localReads++
                if (req.op === 'readObject') return objects.get(req.kind) ?? null
                if (req.op === 'writeObject') {
                    if (req.kind === 'bookmarks') writes.push(req.data.bookmarks)
                    objects.set(req.kind, { version: req.version + 1, data: req.data })
                    return req.version + 1
                }
                return null
            },
        )
        await page.addInitScript(installDesktopWorkspace, origin)
        await page.goto('/')
        await expect(bookmarks(page).getByRole('button', { name: saved.title })).toBeVisible()
        await signIn(page, 'alice')
        const settled = () =>
            page.evaluate((owner) => navigator.locks.request('aye.bookmarks:' + owner, () => {}), owner)
        await expect.poll(() => downloads).toBe(1)
        await settled()
        expect(objects.get('bookmarks')?.version).toBe(7)
        await page.getByRole('button', { name: '我的账号：alice' }).press('Enter')
        const settings = page.getByRole('region', { name: '数据与同步' })
        remote = { ...saved, title: '暂停前旧结果' }
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect.poll(() => !!release).toBe(true)
        try {
            await settings.getByRole('button', { name: '暂停同步' }).press('Enter')
            remote = { ...saved, folderPath: ['工作', '设计'] }
            const before = preferences
            await settings.getByRole('button', { name: '恢复同步' }).press('Enter')
            await expect.poll(() => preferences).toBeGreaterThan(before)
        } finally {
            release?.()
        }
        await settled()
        expect(writes).toEqual([[remote]])
        expect(downloads).toBe(3)
        expect(objects.get('bookmarks')?.version).toBe(8)
        const beforePoll = localReads
        await page.evaluate(() => {
            window.dispatchEvent(new Event('online'))
            window.dispatchEvent(new Event('focus'))
        })
        await expect.poll(() => downloads).toBe(4)
        await settled()
        expect(localReads - beforePoll).toBe(1)
        expect(objects.get('bookmarks')?.version).toBe(8)
        await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
        await expect(bookmarks(page).getByRole('button', { name: saved.title })).toBeVisible()
    },
)

for (const paused of [true, false])
    test(
        'desktop service change protects notes when ' + (paused ? 'paused' : 'the old service recovers'),
        { tag: ['@account.service', '@account.sync', '@notes.sync', '@settings.general'] },
        async ({ page }) => {
            await page.emulateMedia({ reducedMotion: 'reduce' })
            const origin = 'https://workspace.example.test'
            const owner = JSON.stringify([origin, 'alice'])
            const next = 'https://other.example.test'
            const markdown = '未上传'
            const hash = createHash('sha256').update(markdown).digest('hex')
            const entry = {
                id: randomUUID(),
                title: '离线笔记',
                kind: 'document',
                hash,
                updatedAt: Date.now(),
                deletedAt: null,
                parentId: null,
            }
            const notes = {
                library: {
                    generation: 1,
                    entries: [entry],
                    baseline: { owner, catalog: { revision: 1, entries: [] } },
                },
                bodies: { [hash]: markdown },
                drafts: [],
            }
            const calls: string[] = []
            let local = false
            let unavailable = true
            await page.exposeFunction(
                'testWorkspace',
                (
                    command: string,
                    req: {
                        op: string
                        mode: string
                        kind: string
                        operation: string
                        origin: string
                        data: typeof notes
                        body: { entries: (typeof entry)[] }
                    },
                ) => {
                    if (command === 'request_aye_account') {
                        calls.push(req.operation)
                        if (req.origin !== origin) calls.push('unexpectedOrigin')
                        if (req.operation === 'readNotesCatalog')
                            return unavailable
                                ? { status: 503, data: {} }
                                : { status: 200, data: { revision: 1, entries: [] } }
                        if (req.operation === 'readReminders') return { status: 200, data: { revision: 0, rules: [] } }
                        if (req.operation === 'readHomeShortcuts')
                            return { status: 200, data: { revision: 0, ids: null } }
                        if (req.operation === 'updateNotesCatalog')
                            return {
                                status: 200,
                                data: { status: 'saved', catalog: { revision: 2, entries: req.body.entries } },
                            }
                        if (req.operation === 'login')
                            return {
                                status: 200,
                                data: {
                                    user: { id: 'alice', username: 'alice', nickname: 'Alice', role: 'member' },
                                    token: 'a'.repeat(43),
                                },
                            }
                        return { status: 200, data: {} }
                    }
                    if (req.op === 'select') {
                        local = req.mode === 'local'
                        return {
                            id: local ? 'guest' : 'alice',
                            lease: req.mode,
                            owner: local ? null : owner,
                            settings: local ? {} : { paused, bookmarks: false, todos: false, habits: false },
                        }
                    }
                    if (req.op === 'readObject')
                        return req.kind === 'notes' && !local ? { version: 1, data: notes } : null
                    if (req.op === 'writeObject') {
                        if (!local && req.kind === 'notes') {
                            calls.push('rewriteNotes')
                            Object.assign(notes, req.data)
                        }
                        return 1
                    }
                    if (req.op === 'board') return { revision: 0, projects: [] }
                    return null
                },
            )
            await page.addInitScript(installDesktopWorkspace, origin)
            await page.goto('/')
            await expect(home(page).getByRole('button', { name: /^离线笔记/ })).toBeVisible()
            await signIn(page, 'alice')
            await page
                .getByRole('navigation', { name: '一级导航' })
                .getByRole('button', { name: '设置', exact: true })
                .press('Enter')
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
            await expect
                .poll(() => calls.filter((op) => !['readNotesCatalog', 'readHomeShortcuts'].includes(op)))
                .toEqual(
                    paused
                        ? ['login', 'logout']
                        : ['login', 'readReminders', 'storeNoteBody', 'updateNotesCatalog', 'rewriteNotes', 'logout'],
                )
            expect(calls).not.toContain('updateHomeShortcuts')
            expect(notes.library.baseline.catalog.revision).toBe(paused ? 1 : 2)
            expect(await page.evaluate(() => localStorage.getItem('aye.account.service-origin'))).toBe(next)
        },
    )
