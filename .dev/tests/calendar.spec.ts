import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'

import { mockIdleWorkspace } from './fixtures/account'

test(
    'calendar and agenda resume without focus and keep the selected day across midnight',
    { tag: ['@calendar.dates', '@todo-agenda', '@shell'] },
    async ({ page }) => {
        const visible = (value: boolean) =>
            page.evaluate((value) => {
                Object.defineProperty(document, 'hidden', { configurable: true, value: !value })
                document.dispatchEvent(new Event('visibilitychange'))
            }, value)
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const day = (date: string) => page.locator(`[data-day="${date}"]`)
        await day('2026-12-08').press('ArrowLeft')
        const chosen = day('2026-12-07')
        await expect(chosen).toBeFocused()
        await visible(false)
        await page.clock.setFixedTime(new Date(2026, 11, 9, 12))
        await visible(true)
        await expect(day('2026-12-09')).toHaveAttribute('aria-current', 'date', { timeout: 2000 })
        await expect(chosen).toHaveAttribute('aria-pressed', 'true')
        await expect(chosen).toBeFocused()
        await day('2026-12-09').hover()
        await page.getByRole('button', { name: '2026年12月9日 周三新增待办' }).click()
        const form = page.getByRole('dialog', { name: '新增待办' })
        await form.getByLabel('任务标题').fill('归还图书')
        await form.getByRole('button', { name: '保存' }).click()
        await page.getByRole('button', { name: '待办清单', exact: true }).click()
        await expect(page.getByRole('region', { name: '最近', exact: true })).toContainText('归还图书')
        await page.clock.setFixedTime(new Date(2026, 11, 10, 12))
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
        await expect(page.locator('.is-overdue .agenda-detail time')).toHaveText('逾期 1 天', { timeout: 2000 })
    },
)

test(
    'calendar and list share capture, edits, completion and the selected task date',
    { tag: '@todos.editor' },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 8, 6))
        await page.addInitScript(() => {
            localStorage.setItem('aye.project-todos.view', 'inbox')
            localStorage.setItem('aye.settings.theme', 'nacre')
        })
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        const day = (date: string) => calendar.locator(`[data-day="${date}"]`)
        await expect(page.getByRole('heading', { name: '日历', exact: true, level: 1 })).toBeVisible()
        // 标题行不放说明文字，把宽度留给右侧的操作按钮。
        await expect(page.locator('.calendar-heading .heading-description')).toHaveCount(0)
        await expect(calendar.getByRole('heading', { name: '2026年12月' })).toBeVisible()
        await expect(day('2026-12-08')).toHaveAttribute('aria-current', 'date')
        await expect(day('2026-12-08')).toHaveAttribute('aria-pressed', 'true')
        await day('2026-12-08').press('ArrowRight')
        await expect(day('2026-12-09')).toBeFocused()
        await calendar.getByRole('radio', { name: '周', exact: true }).press('Space')
        await expect(calendar.locator('.date-hit')).toHaveCount(7)
        await expect(day('2026-12-09')).toHaveAttribute('aria-pressed', 'true')
        await day('2026-12-09').hover()
        await calendar.getByRole('button', { name: '2026年12月9日 周三新增待办' }).click()
        const capture = page.getByRole('dialog', { name: '新增待办' })
        await expect(capture.getByLabel('待办日期', { exact: true })).toHaveValue('2026-12-09')
        // 待办日期，加上「更多设置」里的提醒日期。
        await expect(capture.locator('input[type="date"]')).toHaveCount(2)
        await capture.getByLabel('任务标题').fill('校对周报')
        await capture.getByRole('button', { name: '保存' }).click()
        await expect(calendar.getByRole('button', { name: '校对周报' })).toBeVisible()
        await expect(calendar.locator('.calendar-task')).toHaveCount(1)

        await page.getByRole('button', { name: '待办清单', exact: true }).click()
        await page.getByRole('button', { name: '校对周报', exact: true }).click()
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await editor.getByLabel('待办日期', { exact: true }).fill('2026-12-10')
        await editor.getByRole('button', { name: '保存' }).click()
        await expect(editor).not.toBeVisible()

        await page.getByRole('button', { name: '日历', exact: true }).click()
        await expect(day('2026-12-08')).toHaveAttribute('aria-pressed', 'true')
        await day('2026-12-10').click({ position: { x: 12, y: 12 } })
        const complete = calendar.getByRole('checkbox', { name: '待办完成状态：校对周报' })
        await complete.focus()
        await complete.press('Space')
        await expect(complete).toBeChecked()
        await expect(complete).toBeFocused()
        await calendar
            .getByRole('listitem')
            .filter({ has: page.getByRole('checkbox', { name: '待办完成状态：校对周报' }) })
            .locator('.check-box')
            .click()
        await expect(complete).not.toBeChecked()
        await expect(calendar.getByRole('button', { name: '校对周报', exact: true })).toBeVisible()
    },
)

test(
    'calendar long press moves one task and preserves its checklist and link',
    { tag: '@calendar.view' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.addInitScript(() => localStorage.setItem('aye.project-todos.view', 'inbox'))
        await page.goto('/')
        const board = {
            revision: 1,
            projects: [
                {
                    id: '00000000-0000-4000-8000-000000000010',
                    title: '日历项目',
                    archived: false,
                    tasks: [
                        {
                            id: '00000000-0000-4000-8000-000000000011',
                            title: '拖拽调整日期',
                            description: '',
                            dueDate: '2026-12-08',
                            completed: false,
                            plan: {
                                link: 'https://example.com',
                                checklist: [
                                    { id: '00000000-0000-4000-8000-000000000012', title: '核对清单', completed: true },
                                ],
                            },
                        },
                    ],
                },
            ],
        }
        await page.evaluate(
            (snapshot) =>
                new Promise<void>((resolve, reject) => {
                    const open = indexedDB.open('aye.project-todos', 1)
                    open.onupgradeneeded = () => {
                        open.result.createObjectStore('boards')
                    }
                    open.onerror = () => reject(open.error)
                    open.onsuccess = () => {
                        const db = open.result
                        const transaction = db.transaction('boards', 'readwrite')
                        transaction.objectStore('boards').put(snapshot, 'local')
                        transaction.oncomplete = () => {
                            db.close()
                            resolve()
                        }
                        transaction.onabort = () => {
                            db.close()
                            reject(transaction.error)
                        }
                    }
                }),
            board,
        )
        await page.reload()
        const openCalendar = page.getByRole('button', { name: '日历', exact: true })
        await openCalendar.click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        await expect(calendar.locator('[data-drop-date="2026-12-08"] .calendar-task')).toContainText('拖拽调整日期')
        await expect(calendar.locator('.calendar-task')).toHaveCount(1)
        const task = calendar.getByRole('listitem', { name: '调整待办日期：拖拽调整日期' })
        await expect(task).toBeVisible()
        const title = task.getByRole('button', { name: '拖拽调整日期', exact: true })
        await page.clock.setSystemTime(new Date(2026, 11, 8, 12, 0, 1))
        await title.click()
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await expect(editor).toBeVisible()
        await editor.getByRole('button', { name: '关闭弹窗' }).click()
        await expect(editor).toBeHidden()

        const from = (await task.boundingBox())!
        const to = (await calendar.locator('[data-drop-date="2026-12-10"]').boundingBox())!
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
        await page.mouse.down()
        await expect(task).toHaveClass(/is-dragging/)
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
        await page.mouse.up()
        await expect(
            calendar
                .locator('[data-drop-date="2026-12-10"]')
                .getByRole('button', { name: '拖拽调整日期', exact: true }),
        ).toBeVisible()
        await expect(calendar.locator('[data-day="2026-12-08"]')).toHaveAttribute('aria-pressed', 'true')
        await expect(
            calendar
                .locator('[data-drop-date="2026-12-08"]')
                .getByRole('button', { name: '拖拽调整日期', exact: true }),
        ).toHaveCount(0)
        await expect(calendar.locator('.calendar-task')).toHaveCount(1)
        await expect(editor).toBeHidden()
        await page.reload()
        await openCalendar.click()
        await expect(calendar.locator('[data-drop-date="2026-12-10"] .calendar-task')).toContainText('拖拽调整日期')
        await expect(calendar.locator('.calendar-task')).toHaveCount(1)
        await title.click()
        const date = editor.getByLabel('待办日期', { exact: true })
        await expect(date).toHaveValue('2026-12-10')
        // 待办已有链接和清单，打开时「更多设置」自动展开。
        await expect(editor.locator('.task-more')).toHaveJSProperty('open', true)
        await expect(editor.getByLabel('关联链接')).toHaveValue('https://example.com')
        await expect(editor.getByRole('checkbox', { name: '核对清单' })).toBeChecked()
        await date.clear()
        await editor.getByRole('button', { name: '保存', exact: true }).click()
        await expect(editor).toBeHidden()
        await expect(calendar.locator('.calendar-task')).toHaveCount(0)
    },
)

test('dragging an account task changes only its date', { tag: '@calendar.view' }, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
    await mockIdleWorkspace(page)
    const projectId = '00000000-0000-4000-8000-000000000010'
    const taskId = '00000000-0000-4000-8000-000000000011'
    let board = {
        revision: 1,
        projects: [
            {
                id: projectId,
                title: '日历项目',
                archived: false,
                tasks: [
                    { id: taskId, title: '云端待办', description: '保留说明', dueDate: '2026-12-08', completed: false },
                ],
            },
        ],
    }
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' },
            },
        }),
    )
    await page.route('**/api/v1/project-todos', async (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: board })
        const request = route.request().postDataJSON()
        expect(request).toEqual({
            revision: 1,
            command: {
                type: 'task.edit',
                projectId,
                id: taskId,
                title: '云端待办',
                description: '保留说明',
                dueDate: '2026-12-10',
            },
        })
        board = {
            ...board,
            revision: 2,
            projects: [{ ...board.projects[0], tasks: [{ ...board.projects[0].tasks[0], dueDate: '2026-12-10' }] }],
        }
        await route.fulfill({ json: { status: 'saved', board } })
    })
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录', exact: true }).click()
    const login = page.getByRole('dialog', { name: 'Aye App', exact: true })
    await login.getByLabel('用户名').fill('reader')
    await login.getByLabel('密码').fill('test-password')
    await login.getByRole('button', { name: '登录工作台' }).click()
    await expect(login).toBeHidden()
    await page.getByRole('button', { name: '日历', exact: true }).click()

    const calendar = page.getByRole('region', { name: '个人日历' })
    const task = calendar.getByRole('listitem', { name: '调整待办日期：云端待办' })
    await expect(task).toBeVisible()
    const from = (await task.boundingBox())!
    const to = (await calendar.locator('[data-drop-date="2026-12-10"]').boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await expect(task).toHaveClass(/is-dragging/)
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
    await page.mouse.up()
    await expect(
        calendar.locator('[data-drop-date="2026-12-10"]').getByRole('button', { name: '云端待办', exact: true }),
    ).toBeVisible()
})

test(
    'calendar keyboard rescheduling moves by day or week and keeps task focus',
    { tag: '@calendar.view' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.addInitScript(() => localStorage.setItem('aye.project-todos.view', 'inbox'))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        await calendar.locator('[data-day="2026-12-08"]').hover()
        await calendar.getByRole('button', { name: '2026年12月8日 周二新增待办' }).click()
        const capture = page.getByRole('dialog', { name: '新增待办' })
        await capture.getByLabel('任务标题').fill('键盘拖动待办')
        await capture.getByRole('button', { name: '保存' }).click()
        await expect(capture).toBeHidden()

        const task = calendar.getByRole('listitem', { name: '调整待办日期：键盘拖动待办' })
        const title = task.getByRole('button', { name: '键盘拖动待办', exact: true })
        const target = calendar.locator('[data-drop-date="2026-12-09"]')
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await title.focus()
        await page.keyboard.press('Shift+Space')
        await page.keyboard.press('ArrowRight')
        await expect(target).toHaveClass(/is-drop-target/)
        await expect(calendar.locator('.calendar-announcement')).toHaveText('目标日期：2026年12月9日 周三。')
        await page.keyboard.press('ArrowDown')
        await expect(calendar.locator('[data-drop-date="2026-12-16"]')).toHaveClass(/is-drop-target/)
        await page.keyboard.press('Escape')
        await expect(calendar.locator('.is-drop-target')).toHaveCount(0)
        await expect(title).toBeFocused()
        await expect(calendar.locator('[data-day="2026-12-08"]')).toHaveAttribute('aria-pressed', 'true')
        await expect(target.getByRole('button', { name: '键盘拖动待办', exact: true })).toHaveCount(0)

        await page.clock.setSystemTime(new Date(2026, 11, 8, 12, 0, 1))
        for (const key of ['Enter', 'Space']) {
            await page.keyboard.press(key)
            await expect(editor, key).toBeVisible()
            await page.keyboard.press('Escape')
            await expect(title).toBeFocused()
        }

        await page.keyboard.press('Shift+Space')
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('Space')
        await expect(target.getByRole('button', { name: '键盘拖动待办', exact: true })).toBeFocused()
        await expect(
            calendar
                .locator('[data-drop-date="2026-12-08"]')
                .getByRole('button', { name: '键盘拖动待办', exact: true }),
        ).toHaveCount(0)
        await expect(target.locator('[data-day]')).toHaveAttribute('aria-pressed', 'true')
        await page.keyboard.press('Shift+Tab')
        await expect(target.getByRole('checkbox', { name: '待办完成状态：键盘拖动待办' })).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(title).toBeFocused()
        await expect(editor).toBeHidden()
    },
)

test(
    'calendar tabs into the selected date before earlier tasks in wide and narrow windows',
    { tag: '@calendar.view' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        const today = calendar.locator('[data-day="2026-12-08"]')
        const previous = calendar.locator('[data-day="2026-12-07"]')
        await previous.press('Enter')
        await page.keyboard.press('Tab')
        await page.keyboard.press('Enter')
        const capture = page.getByRole('dialog', { name: '新增待办' })
        await capture.getByLabel('任务标题').fill('先前日期的待办')
        await capture.getByRole('button', { name: '保存' }).click()
        await expect(capture).toBeHidden()
        const checkbox = calendar.getByRole('checkbox', { name: '待办完成状态：先前日期的待办' })
        await expect(checkbox).toBeVisible()

        for (const width of [1280, minimumViewport.width]) {
            await page.setViewportSize({ width, height: minimumViewport.height })
            await calendar.evaluate((node, compact) => {
                node.style.inlineSize = compact ? '350px' : ''
            }, width === minimumViewport.width)
            await calendar.getByRole('button', { name: '今天', exact: true }).press('Enter')
            await calendar.getByRole('button', { name: '下个月' }).press('Tab')
            await expect(today).toBeFocused()
            await page.keyboard.press('ArrowLeft')
            await expect(previous).toBeFocused()
            await page.keyboard.press('Tab')
            await expect(calendar.getByRole('button', { name: '2026年12月7日 周一新增待办' })).toBeFocused()
            await page.keyboard.press('Tab')
            const action =
                width === 1280 ? checkbox : calendar.getByRole('button', { name: '查看2026年12月7日 周一的全部待办' })
            await expect(action).toBeFocused()
        }
    },
)

test(
    'calendar keeps narrow layouts scrollable with no horizontal overflow or reduced-motion animation',
    { tag: '@calendar.view' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 4, 9, 6))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        await expect(calendar.getByRole('button', { name: /2026年5月9日 周六，劳动节调休上班/ })).toBeVisible()
        await expect(calendar.locator('.holiday-mark.mark-work')).toHaveText('班')
        await expect(calendar.locator('.calendar-days')).toHaveCSS('animation-name', 'none')
        const panel = calendar.locator('.calendar-board')
        await expect(panel).toHaveClass(/surface-panel is-raised/)
        await expect(panel.locator('.panel-corner')).toHaveCount(4)
        await expect(calendar.getByRole('region', { name: /当天安排/ })).toHaveCount(0)
        expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
        const previous = calendar.getByRole('button', { name: '上个月' })
        const next = calendar.getByRole('button', { name: '下个月' })
        const day = calendar.locator('[data-day="2026-05-09"]')
        const add = calendar.getByRole('button', { name: '2026年5月9日 周六新增待办' })
        await previous.press('Enter')
        await expect(calendar.getByRole('heading', { name: '2026年4月' })).toBeVisible()
        await expect(previous).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(next).toBeFocused()
        await page.keyboard.press('Enter')
        await page.keyboard.press('Tab')
        await expect(day).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(add).toBeFocused()
        await page.keyboard.press('Enter')
        const capture = page.getByRole('dialog', { name: '新增待办' })
        await expect(capture.getByLabel('待办日期', { exact: true })).toHaveValue('2026-05-09')
        await capture.press('Escape')
        await expect(day).toBeFocused()
    },
)

test('calendar previews signed-in completion and rolls back when rejected', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
    await mockIdleWorkspace(page)
    const projectId = '00000000-0000-4000-8000-000000000001'
    const task = {
        id: '00000000-0000-4000-8000-000000000003',
        title: '云端待办',
        description: '',
        completed: false,
        dueDate: '2026-12-08',
    }
    const board = { revision: 1, projects: [{ id: projectId, title: '收件箱', archived: false, tasks: [task] }] }
    let release!: () => void
    const response = new Promise<void>((resolve) => {
        release = resolve
    })
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'member', username: 'reader', nickname: '读者', role: 'member' },
            },
        }),
    )
    await page.route('**/api/v1/project-todos', async (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: board })
        expect(route.request().postDataJSON()).toEqual({
            revision: 1,
            command: {
                type: 'task.complete',
                projectId,
                id: task.id,
                completed: true,
                completedOn: '2026-12-08',
            },
        })
        await response
        await route.fulfill({ status: 429, json: { error: '请求过于频繁，请稍后重试。' } })
    })
    await page.goto('/')
    await page.getByRole('button', { name: '账号登录', exact: true }).click()
    const login = page.getByRole('dialog', { name: 'Aye App', exact: true })
    await login.getByLabel('用户名').fill('reader')
    await login.getByLabel('密码').fill('test-password')
    await login.getByRole('button', { name: '登录工作台' }).click()
    await expect(login).toBeHidden()
    await page.getByRole('button', { name: '日历', exact: true }).click()
    const calendar = page.getByRole('region', { name: '个人日历' })
    const completion = calendar.getByRole('checkbox', { name: '待办完成状态：云端待办' })
    try {
        await expect(completion).toHaveAttribute('aria-disabled', 'false')
        const indicator = calendar
            .getByRole('listitem')
            .filter({ has: page.getByRole('checkbox', { name: '待办完成状态：云端待办' }) })
            .locator('.check-box')
        await expect(indicator).toHaveCSS('width', '12px')
        await expect(indicator.locator('..')).toHaveCSS('width', '18px')
        await expect(indicator).toHaveCSS('border-radius', '2px')
        await indicator.click()
        await expect(completion).toBeChecked()
        await expect(indicator.locator('svg')).toBeVisible()
        await expect(completion).toBeFocused()
        await expect(page.getByRole('button', { name: /^关闭提示：未保存/ })).toHaveCount(0)
    } finally {
        release()
    }
    await expect(page.getByRole('button', { name: /^关闭提示：未保存/ })).toBeVisible()
    await expect(completion).not.toBeChecked()
    await expect(
        calendar
            .getByRole('listitem')
            .filter({ has: page.getByRole('checkbox', { name: '待办完成状态：云端待办' }) })
            .locator('.check-box svg'),
    ).toBeHidden()
})

test(
    'wide calendar keeps its controls in the title row and offers an inline quick-add on adjacent dates',
    { tag: '@todos.editor' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        const toolbar = calendar.locator('.page-heading .heading-actions')
        await expect(toolbar.getByRole('button')).toHaveCount(3)
        await expect(toolbar.getByRole('button', { name: '今天', exact: true })).toBeVisible()
        const panel = calendar.locator('.calendar-board')
        const nav = page.getByRole('navigation', { name: '工作台二级导航' })
        await expect(nav.getByRole('button')).toHaveText([
            '首页',
            '日历',
            '待办清单',
            '闹钟提醒',
            '习惯计划',
            '笔记文档',
        ])
        expect((await panel.boundingBox())!.width).toBeCloseTo((await calendar.boundingBox())!.width, 0)
        // 标题行从左到右依次是日期和「今天」、显示闹钟、月周切换、左右切换，并且与标题同行。
        const summary = calendar.locator('.period-summary')
        const controls = [
            summary,
            calendar.getByRole('switch', { name: '显示闹钟' }),
            calendar.getByRole('radiogroup', { name: '日历视图' }),
            calendar.getByRole('button', { name: '上个月' }),
            calendar.getByRole('button', { name: '下个月' }),
        ]
        const lefts = await Promise.all(controls.map((control) => control.boundingBox().then((box) => box!.x)))
        expect(lefts).toEqual([...lefts].sort((a, b) => a - b))
        const title = (await calendar.getByRole('heading', { level: 1 }).boundingBox())!
        const summaryBox = (await summary.boundingBox())!
        expect(Math.abs(summaryBox.y + summaryBox.height / 2 - (title.y + title.height / 2))).toBeLessThan(2)
        const next = (await calendar.getByRole('button', { name: '下个月' }).boundingBox())!
        expect(next.x + next.width).toBeCloseTo((await panel.boundingBox())!.x + (await panel.boundingBox())!.width, 0)
        await calendar.getByRole('radio', { name: '周', exact: true }).press('Space')
        const weekSummary = (await summary.boundingBox())!
        expect(weekSummary.width).toBeGreaterThan(0)
        expect(await calendar.getByRole('button', { name: '下一周' }).boundingBox()).toEqual(next)
        await calendar.getByRole('radio', { name: '月', exact: true }).press('Space')
        const day = calendar.locator('[data-day="2027-01-01"]')
        const add = calendar.getByRole('button', { name: '2027年1月1日 周五新增待办' })
        await day.hover()
        await expect(add).toHaveCSS('position', 'absolute')
        await add.click()
        const capture = page.getByRole('dialog', { name: '新增待办' })
        const taskDate = capture.getByLabel('待办日期', { exact: true })
        await expect(taskDate).toHaveValue('2027-01-01')
        await taskDate.fill('2027-01-02')
        await expect(capture.getByText('2027年1月1日 周五')).toHaveCount(0)
        await capture.press('Escape')
        await expect(calendar.getByRole('heading', { name: '2027年1月' })).toBeVisible()
        await expect(day).toBeFocused()
        await calendar.getByRole('button', { name: '今天', exact: true }).click()
        await expect(calendar.locator('[aria-current="date"][aria-pressed="true"]')).toHaveAttribute(
            'data-day',
            '2026-12-08',
        )
    },
)

test(
    'calendar clamps task titles to two lines and scrolls dense date cells without growing the grid',
    { tag: '@calendar.view' },
    async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        const day = calendar.locator('[data-day="2026-12-08"]')
        const cell = day.locator('..')
        const add = calendar.getByRole('button', { name: '2026年12月8日 周二新增待办' })
        const before = (await cell.boundingBox())!.height
        const longTitle = '整理本周会议资料和工作计划，确认所有需要跟进的事项并同步会议结论给参与同事和其他相关成员'
        for (const title of [longTitle, '记录会议', '准备午餐', '安排锻炼', '修改计划', '复盘安排']) {
            await day.press('Tab')
            await expect(add).toBeFocused()
            await page.keyboard.press('Enter')
            const capture = page.getByRole('dialog', { name: '新增待办' })
            await capture.getByLabel('任务标题').fill(title)
            await capture.getByRole('button', { name: '保存' }).click()
            await expect(capture).toBeHidden()
        }
        const list = cell.getByRole('list', { name: '日期待办' })
        const longTask = list.getByRole('button', { name: longTitle })
        await expect(list.getByRole('listitem')).toHaveCount(6)
        await expect(list).toHaveCSS('scrollbar-width', 'none')
        await expect(longTask.locator('.task-name')).toHaveCSS('-webkit-line-clamp', '2')
        await expect(longTask).toHaveCSS('font-size', '13px')
        await expect(longTask).toHaveCSS('height', '36px')
        await expect(longTask).toHaveAttribute('title', longTitle)
        expect((await cell.boundingBox())!.height).toBeCloseTo(before, 0)
        expect(
            await list.evaluate(
                (element) => element.scrollHeight > element.clientHeight && element.scrollWidth <= element.clientWidth,
            ),
        ).toBe(true)
        await expect(list.getByRole('button', { name: '复盘安排' })).not.toBeInViewport()
        await list.hover()
        await page.mouse.wheel(0, 300)
        await expect(list.getByRole('button', { name: '复盘安排' })).toBeInViewport()
        await list.getByRole('checkbox').first().focus()
        await expect(longTask).toBeInViewport()
        await page.keyboard.press('Tab')
        await expect(longTask).toBeFocused()
        await calendar.getByRole('radio', { name: '周', exact: true }).press('Space')
        await expect(list.getByRole('listitem')).toHaveCount(6)
        await expect(longTask.locator('.task-name')).toHaveCSS('-webkit-line-clamp', '2')
    },
)

test(
    'compact calendar panel keeps the day list accessible and restores focus after editing',
    { tag: ['@todos.editor', '@calendar.view'] },
    async ({ page }) => {
        // 展开说明区域时验证高度过渡，需要真实动效。
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        await calendar.evaluate((node) => {
            node.style.inlineSize = '350px'
        })
        const day = calendar.locator('[data-day="2026-12-08"]')
        const add = calendar.getByRole('button', { name: '2026年12月8日 周二新增待办' })
        for (const title of ['待办 A', '待办 B', '待办 C']) {
            await day.hover()
            await add.click()
            const capture = page.getByRole('dialog', { name: '新增待办' })
            await capture.getByLabel('任务标题').fill(title)
            await capture.getByRole('button', { name: '保存' }).click()
            await expect(capture).toBeHidden()
        }
        const more = calendar.getByRole('button', { name: '查看2026年12月8日 周二的全部待办' })
        await expect(more).toHaveText('3 项')
        await more.press('Enter')
        const expanded = calendar.getByRole('dialog', { name: '2026年12月8日 周二' })
        await expect(expanded.getByRole('listitem')).toHaveCount(3)
        await expanded.getByRole('button', { name: '待办 C' }).click()
        await expect(expanded).toBeHidden()
        const edit = page.getByRole('dialog', { name: '修改待办' })
        await expect(edit.getByLabel('任务标题')).toHaveValue('待办 C')
        const details = edit.locator('details.task-more')
        await expect(edit.getByLabel('待办说明')).toBeHidden()
        for (const opening of [true, false]) {
            const heights = await details.evaluate(async (node) => {
                const samples = [node.getBoundingClientRect().height]
                node.querySelector('summary')!.click()
                const deadline = performance.now() + 250
                do {
                    await new Promise((resolve) => requestAnimationFrame(resolve))
                    samples.push(node.getBoundingClientRect().height)
                } while (performance.now() < deadline)
                return samples
            })
            const start = heights[0]
            const end = heights.at(-1)!
            expect(opening ? end - start : start - end).toBeGreaterThan(0)
            expect(heights.some((height) => height > Math.min(start, end) && height < Math.max(start, end))).toBe(true)
        }
        await expect(edit.getByLabel('待办说明')).toBeHidden()
        await edit.press('Escape')
        await expect(calendar.locator('[data-day="2026-12-08"]')).toBeFocused()
    },
)

test(
    'compact day list retains completed tasks and returns focus to its trigger',
    { tag: '@calendar.view' },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        await calendar.evaluate((node) => {
            node.style.inlineSize = '350px'
        })
        const date = calendar.locator('[data-day="2026-12-08"]')
        await date.hover()
        await calendar.getByRole('button', { name: '2026年12月8日 周二新增待办' }).click()
        const capture = page.getByRole('dialog', { name: '新增待办' })
        await capture.getByLabel('任务标题').fill('最后一条待办')
        await capture.getByRole('button', { name: '保存' }).click()
        await expect(capture).toBeHidden()

        const nextDay = calendar.locator('[data-day="2026-12-09"]')
        await nextDay.press('Enter')
        await expect(nextDay).toHaveAttribute('aria-pressed', 'true')
        const more = calendar.getByRole('button', { name: '查看2026年12月8日 周二的全部待办' })
        const expanded = calendar.getByRole('dialog', { name: '2026年12月8日 周二' })
        await more.press('Enter')
        await page.keyboard.press('Escape')
        await expect(more).toBeFocused()
        await more.press('Enter')
        const completion = expanded.getByRole('checkbox', { name: '待办完成状态：最后一条待办' })
        await completion.press('Space')
        await expect(completion).toBeChecked()
        await expect(completion).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(more).toHaveText('1 项')
        await expect(more).toBeFocused()
    },
)

test('calendar displays a distinct solar term and holiday on the same date', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2025, 9, 8, 12))
    await page.goto('/')
    await page.getByRole('button', { name: '日历', exact: true }).click()
    const calendar = page.getByRole('region', { name: '个人日历' })
    const caption = calendar.locator('[data-day="2025-10-08"]').locator('..').locator('.cell-caption')
    await expect(caption.getByText('国庆节 / 中秋节')).toBeVisible()
    await expect(caption.getByText('寒露')).toBeVisible()
})

test(
    'calendar distinguishes date hover from a persistent recessed selection',
    { tag: '@calendar.view' },
    async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
        await page.goto('/')
        await page.getByRole('button', { name: '日历', exact: true }).click()
        const calendar = page.getByRole('region', { name: '个人日历' })
        const day = calendar.locator('[data-day="2026-12-09"]')
        const cell = day.locator('..')
        const color = () => cell.evaluate((node) => getComputedStyle(node).backgroundColor)
        const normal = await color()
        await day.hover()
        const hover = await color()
        expect(hover).not.toBe(normal)
        await day.click()
        await expect(day).toHaveAttribute('aria-pressed', 'true')
        const selected = await color()
        expect(selected).not.toBe(hover)
        await expect(cell).toHaveCSS('box-shadow', /inset/)
        await calendar.getByRole('button', { name: '今天', exact: true }).hover()
        expect(await color()).toBe(selected)
        await day.press('ArrowRight')
        await expect(calendar.locator('[data-day="2026-12-10"]')).toBeFocused()
        await expect(day).toHaveAttribute('aria-pressed', 'false')
    },
)
