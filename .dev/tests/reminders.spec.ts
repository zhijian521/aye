import { expect, test, type Page } from '@playwright/test'
import type { ReminderRule } from '../../app/src/contracts/reminders'
import { compactViewport, minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { openRailFlyout, rail, useDesktopShell } from './fixtures/workbench'

test.use({ timezoneId: 'Asia/Shanghai' })
test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2027-05-01T04:00:00Z') })
})

function nav(page: Page, name: string) {
    return page.getByRole('navigation', { name: '工作台二级导航' }).getByRole('button', { name, exact: true })
}
const center = (page: Page) => page.getByRole('region', { name: '闹钟提醒', exact: true })
const alerts = (page: Page) => page.locator('.workspace-alarm-notice')

test(
    'tray pauses passive checks, keeps alarms running and resumes once with or without focus',
    { tag: ['@shell', '@reminders', '@home-notes', '@bookmarks', '@habits', '@home-tasks', '@todos.sync'] },
    async ({ page }) => {
        await page.addInitScript(() => {
            const objects = new Map<string, unknown>()
            const reads: string[] = []
            const maintenance: string[] = []
            const listeners: unknown[] = []
            Object.assign(window, {
                isTauri: true,
                testWorkspace: true,
                trayReads: reads,
                maintenance,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: (fn: unknown) => listeners.push(fn) - 1,
                    invoke: async (
                        name: string,
                        args: {
                            event?: string
                            handler: number
                            request: { op: string; kind: string; version: number; data: unknown }
                        },
                    ) => {
                        if (name === 'plugin:event|listen') {
                            if (args.event === 'main-in-tray')
                                Reflect.set(window, 'trayListener', listeners[args.handler])
                            return 1
                        }
                        if (name !== 'workspace_data') return false
                        const { op, kind, version, data } = args.request
                        if (op === 'select') return { id: 'guest', lease: 'local', owner: null, settings: {} }
                        if (op === 'archive' || op === 'maintain') maintenance.push(op)
                        if (op === 'board')
                            return {
                                revision: 1,
                                projects: [
                                    {
                                        id: 'p',
                                        title: '计划',
                                        archived: false,
                                        tasks: [
                                            {
                                                id: 't',
                                                title: '明日核对',
                                                description: '',
                                                dueDate: '2027-05-02',
                                                completed: false,
                                            },
                                        ],
                                    },
                                ],
                            }
                        if (op === 'readObject') {
                            if (['notes', 'habits', 'bookmarks'].includes(kind)) reads.push(kind)
                            return objects.get(kind) ?? null
                        }
                        if (op === 'writeObject') {
                            objects.set(kind, { version: version + 1, data })
                            return version + 1
                        }
                        return 0
                    },
                },
            })
        })
        await page.goto('/')
        await nav(page, '闹钟提醒').click()
        await page.getByRole('button', { name: '新增闹钟' }).click()
        const form = page.getByRole('dialog', { name: '新增闹钟' })
        await form.getByLabel('名称', { exact: true }).fill('托盘提醒')
        await form.getByLabel('时间', { exact: true }).fill('12:02')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        await expect(form).toBeHidden()
        await nav(page, '首页').click()
        await expect(page.locator('.notes-card .card-empty')).toBeVisible()
        const tray = (hidden: boolean, focus = false) =>
            page.evaluate(
                ([hidden, focus]) => {
                    Reflect.get(window, 'trayListener')({ payload: hidden })
                    if (focus) window.dispatchEvent(new Event('focus'))
                },
                [hidden, focus],
            )
        const reads = () => page.evaluate(() => Reflect.get(window, 'trayReads').slice().sort())
        await page.evaluate(() => Reflect.get(window, 'trayReads').splice(0))
        await tray(true, true)
        await page.clock.fastForward(121_000)
        const notice = alerts(page).locator('.message-item').filter({ hasText: '托盘提醒' })
        await expect(notice).toHaveCount(1)
        expect(await reads()).toEqual([])
        await tray(false, true)
        await expect.poll(reads).toEqual(['bookmarks', 'habits', 'notes'])
        await tray(true)
        await tray(false)
        await expect.poll(reads).toEqual(['bookmarks', 'bookmarks', 'habits', 'habits', 'notes', 'notes'])
        await expect(notice).toHaveCount(1)
        await page.clock.fastForward(30_100)
        await expect
            .poll(reads)
            .toEqual(['bookmarks', 'bookmarks', 'bookmarks', 'habits', 'habits', 'habits', 'notes', 'notes'])
        const task = page.getByRole('region', { name: '今天待办' }).getByText('明日核对')
        await expect(task).toHaveCount(0)
        const checks = () => page.evaluate(() => Reflect.get(window, 'maintenance').slice())
        await page.evaluate(() => Reflect.get(window, 'maintenance').splice(0))
        await tray(true)
        await page.clock.setSystemTime(new Date('2027-05-01T16:01:00Z'))
        await tray(false)
        await expect(task).toBeVisible({ timeout: 2000 })
        expect(await checks()).toEqual([])
        for (const onlineFirst of [false, true]) {
            await tray(true)
            await page.clock.setSystemTime(new Date('2027-05-02T00:01:00Z'))
            await page.evaluate((onlineFirst) => {
                Reflect.get(window, 'trayReads').splice(0)
                if (onlineFirst) window.dispatchEvent(new Event('online'))
                Reflect.get(window, 'trayListener')({ payload: false })
                window.dispatchEvent(new Event('focus'))
                if (!onlineFirst) window.dispatchEvent(new Event('online'))
            }, onlineFirst)
            await expect.poll(reads).toEqual(['bookmarks', 'habits', 'notes'])
            expect(await checks()).toEqual(['archive', 'maintain'])
        }
    },
)

async function addTodayTask(page: Page, name: string, time?: string) {
    await page
        .getByRole('region', { name: '今天待办' })
        .getByRole('button', { name: '新增待办' })
        .first()
        .press('Enter')
    const form = page.getByRole('dialog', { name: '新增待办' })
    const title = form.getByLabel('任务标题')
    await title.fill(name)
    if (time) {
        await form.locator('.task-more summary').press('Enter')
        await form.getByLabel('提醒时间', { exact: true }).fill(time)
    }
    await title.press('Control+Enter')
    await expect(form).toBeHidden()
}

test(
    'more settings sits right and the reminder row shows date and time centered',
    { tag: ['@reminders', '@todo-agenda'] },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.goto('/')
        await page
            .getByRole('region', { name: '今天待办' })
            .getByRole('button', { name: '新增待办' })
            .first()
            .press('Enter')
        const form = page.getByRole('dialog', { name: '新增待办' })
        const summary = form.locator('.task-more summary')
        // 入口靠右：与表单右边缘的间距明显小于左边缘。
        const edges = await summary.evaluate((el) => {
            const box = el.getBoundingClientRect()
            const area = (el.closest('form') ?? el.parentElement!).getBoundingClientRect()
            return { left: box.left - area.left, right: area.right - box.right }
        })
        expect(edges.right).toBeLessThan(edges.left / 4)
        await summary.press('Enter')
        // 提醒不再折叠：展开「更多设置」后直接看到日期和时间，日期默认与待办日期一致。
        const date = form.getByLabel('日期', { exact: true })
        const time = form.getByLabel('提醒时间', { exact: true })
        await expect(date).toHaveValue('2027-05-01')
        await expect(form.getByRole('button', { name: '设置提醒' })).toHaveCount(0)
        await expect(form.getByRole('button', { name: /分钟后/ })).toHaveCount(0)
        // 没有提醒时「取消提醒」仍然显示，但不可用。
        const clear = form.getByRole('button', { name: '取消提醒' })
        await expect(clear).toBeVisible()
        await expect(clear).toBeDisabled()
        // 日期在前、时间在后，取消按钮紧跟时间；三者同一行并整体居中。
        const layout = await form.evaluate((el) => {
            const rect = (node: Element) => node.getBoundingClientRect()
            const area = rect(el)
            const first = rect(el.querySelector('.reminder-date')!)
            const second = rect(el.querySelector('.reminder-time')!)
            const last = rect(el.querySelector('.reminder-clear')!)
            return {
                tops: [first.top, second.top],
                center: (first.left + last.right) / 2 - (area.left + area.right) / 2,
                gap: last.left - second.right,
            }
        })
        expect(Math.abs(layout.tops[0] - layout.tops[1])).toBeLessThan(1)
        expect(Math.abs(layout.center)).toBeLessThan(1)
        expect(layout.gap).toBeGreaterThanOrEqual(0)
        expect(layout.gap).toBeLessThan(12)
        // 没有提醒时「取消提醒」仍然显示，但不可用。
        await expect(clear).toBeVisible()
        await expect(clear).toBeDisabled()
        await time.fill('09:30')
        await expect(clear).toBeEnabled()
        // 取消按钮与输入框上下居中对齐，而不是与标签和输入框的整体对齐。
        const clearBox = (await clear.boundingBox())!
        const inputBox = (await time.boundingBox())!
        expect(Math.abs(clearBox.y + clearBox.height / 2 - (inputBox.y + inputBox.height / 2))).toBeLessThan(1)
        await clear.click()
        await expect(time).toHaveValue('')
        await expect(date).toHaveValue('2027-05-01')
    },
)

test(
    'a task reminder keeps its own date and otherwise follows the task date',
    { tag: ['@reminders', '@reminders.card', '@todo-agenda'] },
    async ({ page }) => {
        const rules = () => page.evaluate(() => JSON.parse(localStorage.getItem('aye.workbench.reminders.v1')!).rules)
        await page.goto('/')
        const tasks = page.getByRole('region', { name: '今天待办' })
        await tasks.getByRole('button', { name: '新增待办' }).first().click()
        const capture = page.getByRole('dialog', { name: '新增待办' })
        const title = capture.getByLabel('任务标题')
        await title.fill('交材料')
        await capture.locator('.task-more summary').press('Enter')
        await capture.getByLabel('提醒时间', { exact: true }).fill('09:30')
        // 没有单独设置提醒日期，或提醒日期与待办日期相同时，待办改期后提醒日期跟着变。
        await capture.getByLabel('日期', { exact: true }).fill('2027-05-03')
        await capture.getByLabel('日期', { exact: true }).fill('2027-05-01')
        await capture.getByLabel('待办日期', { exact: true }).fill('2027-05-02')
        await expect(capture.getByLabel('日期', { exact: true })).toHaveValue('2027-05-02')
        await capture.getByLabel('待办日期', { exact: true }).fill('2027-05-01')
        await expect(capture.getByLabel('日期', { exact: true })).toHaveValue('2027-05-01')
        await capture.getByLabel('日期', { exact: true }).fill('2027-05-03')
        await title.press('Control+Enter')
        await expect(capture).toBeHidden()
        expect((await rules())[0]).toMatchObject({ kind: 'task', time: '09:30', date: '2027-05-03' })
        // 提醒不在待办当天：时间标签前标出日期。
        await expect(tasks.locator('.reminder-time:not(.is-empty)')).toHaveText('5/3 09:30')

        // 提醒页按提醒日期显示；「移到明天」同时改待办日期，提醒回到跟随待办日期。
        await nav(page, '闹钟提醒').click()
        const row = center(page).getByRole('article').filter({ hasText: '交材料' })
        await expect(row.locator('time')).toHaveAttribute('datetime', '2027-05-03T01:30:00.000Z')
        // 在提醒页改时间不会丢掉单独设置的日期。
        await row.getByRole('button', { name: '编辑 交材料' }).click()
        const alarmEditor = page.getByRole('dialog', { name: '修改提醒' })
        await alarmEditor.getByLabel('时间', { exact: true }).fill('10:00')
        await alarmEditor.locator('button[type="submit"]').click()
        await expect(alarmEditor).toBeHidden()
        await expect(row.locator('time')).toHaveAttribute('datetime', '2027-05-03T02:00:00.000Z')
        expect((await rules())[0]).toMatchObject({ time: '10:00', date: '2027-05-03' })
        await row.getByRole('button', { name: '移到明天' }).click()
        await expect(row.locator('time')).toHaveAttribute('datetime', '2027-05-02T02:00:00.000Z')
        await expect.poll(async () => (await rules())[0].date).toBe('')
        await nav(page, '待办清单').click()
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await page.locator('.agenda-card').filter({ hasText: '交材料' }).locator('.agenda-title').press('Enter')
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await expect(editor.getByLabel('提醒时间', { exact: true })).toHaveValue('10:00')
        await expect(editor.getByLabel('日期', { exact: true })).toHaveValue('2027-05-02')
        await expect(editor.locator('.reminder-time')).toBeVisible()
    },
)

test(
    'a task without a due date shows its independent reminder in the inbox and project',
    { tag: ['@reminders', '@todo-agenda', '@todos.board'] },
    async ({ page }) => {
        await page.goto('/')
        await page
            .getByRole('region', { name: '今天待办' })
            .getByRole('button', { name: '新增待办' })
            .first()
            .press('Enter')
        const form = page.getByRole('dialog', { name: '新增待办' })
        const title = form.getByLabel('任务标题')
        await title.fill('寄样品')
        await form.getByLabel('待办日期', { exact: true }).fill('')
        await form.locator('.task-more summary').press('Enter')
        await form.getByLabel('提醒时间', { exact: true }).fill('09:30')
        await form.getByLabel('日期', { exact: true }).fill('2027-05-03')
        await title.press('Control+Enter')
        await expect(form).toBeHidden()
        await nav(page, '待办清单').click()
        const view = (name: string) => page.getByRole('radio', { name, exact: true }).press('Space')
        await view('待办')
        const card = page.locator('.agenda-card').filter({ hasText: '寄样品' })
        await expect(card.locator('.reminder-time')).toHaveText('5/3 09:30')
        await view('项目')
        await page.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
        const name = page.getByRole('dialog').getByLabel('项目名称')
        await name.fill('日常')
        await name.press('Enter')
        await expect(name).toBeHidden()
        await view('待办')
        await card.locator('.agenda-title').press('Enter')
        const edit = page.getByRole('dialog', { name: '修改待办' })
        await edit.getByLabel('所属项目').selectOption({ label: '日常' })
        await edit.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(edit).toBeHidden()
        await view('项目')
        await expect(page.locator('.task-row .reminder-time')).toHaveText('5/3 09:30')
        await nav(page, '闹钟提醒').click()
        await expect(center(page).getByRole('article').filter({ hasText: '寄样品' }).locator('time')).toHaveAttribute(
            'datetime',
            '2027-05-03T01:30:00.000Z',
        )
    },
)

test(
    'task edits merge different reminder fields and preserve concurrent changes on conflict',
    { tag: ['@reminders', '@todo-agenda'] },
    async ({ page }) => {
        await page.goto('/')
        await addTodayTask(page, '交报告', '18:00')
        await nav(page, '待办清单').click()
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        const card = page.locator('.agenda-card').filter({ hasText: '交报告' })
        const editor = page.getByRole('dialog', { name: '修改待办' })
        const day = editor.getByLabel('日期', { exact: true })
        const time = editor.getByLabel('提醒时间', { exact: true })
        const tag = card.locator('.reminder-time')
        async function update(change: Partial<ReminderRule> | null, expected: string) {
            await card.locator('.agenda-title').press('Enter')
            await expect(editor).toBeVisible()
            await page.evaluate((change) => {
                const key = 'aye.workbench.reminders.v1'
                const copy = JSON.parse(localStorage.getItem(key)!)
                if (change) Object.assign(copy.rules[0], change)
                else copy.rules = []
                localStorage.setItem(key, JSON.stringify(copy))
                window.dispatchEvent(new StorageEvent('storage', { key }))
            }, change)
            if (expected) await expect(tag).toHaveText(expected)
            else await expect(tag).toHaveCount(0)
        }
        async function save(expected: string) {
            await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
            await expect(editor).toBeHidden()
            if (expected) await expect(tag).toHaveText(expected)
            else await expect(tag).toHaveCount(0)
        }
        await update({ date: '2027-05-03' }, '5/3 18:00')
        // 本机现在是 5 月 1 日中午。10:00 在旧日期已过，在新日期仍有效。
        await time.fill('10:00')
        await save('5/3 10:00')
        await update({ time: '09:30' }, '5/3 09:30')
        await day.fill('2027-05-04')
        await save('5/4 09:30')
        await update({ date: '2027-05-05' }, '5/5 09:30')
        await day.fill('2027-05-06')
        await save('5/5 09:30')
        await expect(page.getByText(/内容已保存，但提醒未保存/).first()).toBeVisible()
        await update({ date: '2027-05-07' }, '5/7 09:30')
        await editor.getByRole('button', { name: '取消提醒' }).press('Enter')
        await save('5/7 09:30')
        await update({ enabled: false }, '')
        await time.fill('10:00')
        await save('')
        await page.reload()
        await nav(page, '待办清单').click()
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await update({ enabled: true }, '5/7 09:30')
        await save('5/7 09:30')
        await update(null, '')
        await day.fill('2027-05-08')
        await save('')
        await expect(card.locator('.reminder-time')).toHaveCount(0)
        await expect(card.locator('.agenda-detail time')).toHaveAttribute('datetime', '2027-05-01')
    },
)

test(
    'home stacks reminder over project at every width and keeps time visible after the task title',
    { tag: ['@reminders', '@home-tasks', '@calendar.view', '@todo-agenda', '@todos.board'] },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/')
        const long = '闹钟提醒，从梦幻助手提出来，放到首页'
        const short = '领取快递包裹'
        const plain = '整理书签并检查工作台快捷入口在不同窗口宽度下的显示效果'
        await addTodayTask(page, long, '18:00')
        await addTodayTask(page, short, '19:30')
        await addTodayTask(page, plain)
        const item = (title: string) => page.locator('.task-item').filter({ hasText: title })
        await expect(item(long).getByRole('checkbox', { name: long, exact: true })).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        // 有提醒时上下排列，无提醒时分类与标题垂直居中，保留同样的列宽。
        const layout = (title: string) =>
            item(title).evaluate((row) => {
                const time = row.querySelector('.reminder-time')!.getBoundingClientRect()
                const project = row.querySelector('.project-name')!.getBoundingClientRect()
                const text = row.querySelector('.checkbox-field > span:last-child')!.getBoundingClientRect()
                return {
                    stacked: time.bottom <= project.top,
                    centered: Math.abs(time.left + time.right - (project.left + project.right)) < 1,
                    offset: Math.abs(project.top + project.bottom - text.top - text.bottom) / 2,
                    height: row.getBoundingClientRect().height,
                    top: row.getBoundingClientRect().top,
                    right: project.right,
                }
            })
        const label = (title: string) => item(title).locator('.checkbox-field > span:last-child')
        const wide = { width: 1440, height: 900 }
        let compared = 0
        for (const viewport of [wide, standardViewport, compactViewport, minimumViewport]) {
            await page.setViewportSize(viewport)
            for (const title of [long, short]) {
                await expect.poll(async () => (await layout(title)).stacked).toBe(true)
                expect((await layout(title)).centered).toBe(true)
            }
            // 并排时两条待办各占一列，只有上下排列的行才要求右边缘对齐。
            const first = await layout(long)
            const second = await layout(short)
            const untimed = await layout(plain)
            expect(untimed.offset).toBeLessThan(1)
            expect(untimed.height).toBeCloseTo(first.height, 0)
            expect(untimed.right).toBeCloseTo(first.right, 0)
            if (Math.abs(first.top - second.top) > 1) {
                expect(Math.abs(first.right - second.right)).toBeLessThan(1)
                compared++
            }
            // 最小窗口的行高为 14.95px，字形的滚动高度可能多出 1px。
            const shortLines = await label(short).evaluate(
                (el) => el.scrollHeight / parseFloat(getComputedStyle(el).lineHeight),
            )
            expect(shortLines).toBeCloseTo(1, 0)
        }
        expect(compared).toBeGreaterThan(0)
        await page.setViewportSize(wide)
        await expect(item(plain).getByRole('checkbox', { name: plain, exact: true })).toBeVisible()
        expect(await item(plain).locator('.reminder-time:not(.is-empty)')).toHaveCount(0)
        expect((await label(plain).boundingBox())!.height).toBeGreaterThan((await label(short).boundingBox())!.height)

        // 日历的日格空间小，不显示时间标签；仍然可以从标题打开任务。
        await nav(page, '日历').press('Enter')
        const task = page.locator('.calendar-task .task-title').filter({ hasText: long })
        await expect(task).toHaveAccessibleName(long)
        await expect(task.locator('.reminder-time')).toHaveCount(0)
        await page.setViewportSize(minimumViewport)
        await task.click()
        const editor = page.getByRole('dialog', { name: '修改待办' })
        await expect(editor).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(task).toBeFocused()

        await page.setViewportSize(standardViewport)
        await page.getByRole('button', { name: '待办 3', exact: true }).press('Enter')
        const agenda = page.locator('.agenda-title').filter({ hasText: long })
        // 日期和提醒在同一行，项目标签靠后。
        const detail = agenda.locator('xpath=..').locator('.agenda-detail')
        await expect(agenda).toHaveAccessibleName(long)
        await expect(detail.locator('.reminder-time')).toHaveText('18:00')
        await expect(detail.locator('time')).toBeVisible()
        // 日期行与标题左对齐，长标题不覆盖快捷操作。
        const card = agenda.locator('xpath=ancestor::li[contains(@class,"agenda-card")]')
        const agendaLayout = await card.evaluate((el) => {
            const rect = (node: Element | null) => node!.getBoundingClientRect()
            return {
                meta: rect(el.querySelector('.agenda-meta')).left,
                reminder: rect(el.querySelector('.reminder-time')),
                title: rect(el.querySelector('.agenda-title')).left,
                titleRight: rect(el.querySelector('.agenda-title')).right,
                titleBottom: rect(el.querySelector('.agenda-title')).bottom,
                date: rect(el.querySelector('.agenda-meta time')).right,
                actions: rect(el.querySelector('.agenda-actions')),
            }
        })
        expect(Math.abs(agendaLayout.meta - agendaLayout.title)).toBeLessThan(1)
        expect(agendaLayout.actions.left).toBeGreaterThan(agendaLayout.titleRight)
        expect(agendaLayout.reminder.top).toBeGreaterThan(agendaLayout.titleBottom)
        expect(agendaLayout.reminder.left).toBeGreaterThan(agendaLayout.date)
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        await page.getByRole('button', { name: '新增项目', exact: true }).first().press('Enter')
        const name = page.getByRole('dialog').getByLabel('项目名称')
        await name.fill('日常')
        await name.press('Enter')
        await expect(name).toBeHidden()
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        await agenda.press('Enter')
        await editor.locator('summary').filter({ hasText: '更多设置' }).press('Space')
        await editor.getByLabel('所属项目').selectOption({ label: '日常' })
        await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(editor).toBeHidden()
        await expect(agenda).not.toHaveAttribute('aria-disabled', 'true')
        await expect(detail.locator('.reminder-time')).toHaveText('18:00')
        await expect(card.locator('.agenda-project')).toHaveText('日常')
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        await expect(page.locator('.task-row .task-title')).toHaveAccessibleName(/放到首页\s*18:00$/)
    },
)

test(
    'workbench navigation and today summary share equal visible insets in sidebars and the keyboard flyout',
    { tag: ['@reminders', '@shell'] },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.goto('/')
        const summary = page.getByRole('region', { name: '今日安排' })
        await expect(summary).toHaveCount(0)
        await addTodayTask(page, '浇花')
        await expect(summary.getByRole('button')).toHaveCount(2)
        await addTodayTask(page, '整理工作交接材料并更新日历'.repeat(4), '18:00')
        const next = summary.locator('button.upcoming')
        await expect(summary).toHaveClass(/is-glass/)
        await expect(next.locator('.upcoming-label')).toHaveText('待办')
        await expect(next.locator('time')).toHaveText('18:00')
        const primary = rail(page).getByRole('button', { name: '工作台', exact: true })
        for (const size of [standardViewport, compactViewport, minimumViewport]) {
            await page.setViewportSize(size)
            if (size === minimumViewport) await openRailFlyout(primary)
            await expect(summary).toBeInViewport({ ratio: 1 })
            const gaps = await summary.evaluate((el) => {
                const menu = el.closest('.workspace-sidebar')!
                const card = el.getBoundingClientRect()
                const nav = menu.querySelector('.sidebar-nav')!.getBoundingClientRect()
                const home = menu.querySelector('.nav-item')!.getBoundingClientRect()
                const flyout = el.closest('.rail-flyout')
                const frame = (flyout ?? el.closest('.shell-window')!).getBoundingClientRect()
                const end = flyout ? frame.right : document.querySelector('.shell-main')!.getBoundingClientRect().left
                return {
                    inFlyout: !!flyout,
                    edges: [
                        card.left - frame.left,
                        end - card.right,
                        frame.bottom - card.bottom,
                        nav.left - frame.left,
                        end - nav.right,
                    ],
                    homeOffset: Math.abs(home.left - frame.left - (end - home.right)),
                }
            })
            expect(gaps.inFlyout).toBe(size === minimumViewport)
            expect(Math.min(...gaps.edges)).toBeGreaterThan(0)
            expect(Math.max(...gaps.edges) - Math.min(...gaps.edges)).toBeLessThanOrEqual(1)
            expect(gaps.homeOffset).toBeLessThanOrEqual(1)
        }
        await next.press('Escape')
        await expect(primary).toBeFocused()
        await page.setViewportSize(standardViewport)
        await summary.getByRole('button', { name: '待响 1' }).press('Enter')
        await expect(center(page)).toBeVisible()
    },
)

test(
    'a task follows its scheduled date, completion and restoration across views',
    { tag: ['@reminders', '@reminders.card'] },
    async ({ page }) => {
        await page.goto('/')
        const tasks = page.getByRole('region', { name: '今天待办' })
        await tasks.getByRole('button', { name: '新增待办' }).first().click()
        const capture = page.getByRole('dialog', { name: '新增待办' })
        const title = capture.getByLabel('任务标题')
        await title.fill('发周报')
        await capture.locator('.task-more summary').press('Enter')
        await capture.getByLabel('提醒时间', { exact: true }).fill('12:15')
        await title.press('Control+Enter')
        await expect(tasks).toContainText('12:15')
        const summary = page.getByRole('region', { name: '今日安排' })
        await expect(summary).toContainText('待响 1')
        await expect(summary).toContainText('待办 1')
        await expect(summary).toContainText('发周报')
        const next = summary.locator('button.upcoming')
        await expect(next.locator('.upcoming-label')).toHaveText('待办')
        await next.click()
        await expect(center(page).getByRole('region', { name: '待办提醒' })).toBeVisible()
        const row = center(page).getByRole('article').filter({ hasText: '发周报' })
        await row.getByRole('button', { name: '移到明天' }).click()
        await expect(row.locator('time')).toHaveAttribute('datetime', '2027-05-02T04:15:00.000Z')
        await expect(next).toContainText('明天')
        await page.getByRole('navigation', { name: '工作台二级导航' }).getByRole('button', { name: /^待办/ }).click()
        await page.getByRole('radio', { name: '待办', exact: true }).press('Space')
        // 无所属项目时只显示提醒时间。
        await expect(page.locator('.agenda-card').filter({ hasText: '发周报' }).locator('.reminder-time')).toHaveText(
            '12:15',
        )
        await page.clock.fastForward(24 * 3600_000)
        await nav(page, '闹钟提醒').click()
        await row.getByRole('button', { name: '完成' }).click()
        await expect(row).toHaveCount(0)
        await nav(page, '首页').click()
        const done = tasks.getByRole('checkbox', { name: /发周报/ })
        await expect(done).toBeChecked()
        await expect(tasks.locator('.reminder-time:not(.is-empty)')).toHaveCount(0)
        await done.press('Space')
        await expect(tasks).toContainText('12:15')
        await page.clock.fastForward(15 * 60_000)
        await alerts(page).getByRole('button', { name: '10 分钟后提醒' }).click()
        await expect(alerts(page).getByRole('button', { name: '完成' })).toHaveCount(0)
        await page.clock.fastForward(10 * 60_000)
        await alerts(page).getByRole('button', { name: '完成' }).click()
        await expect(done).toBeChecked()
    },
)

test(
    'switching to a one-time alarm picks the next valid date and keeps focus when toggled',
    { tag: ['@reminders', '@reminders.card'] },
    async ({ page }) => {
        await page.goto('/')
        await nav(page, '闹钟提醒').click()
        await center(page).getByRole('button', { name: '新增闹钟', exact: true }).click()
        const form = page.getByRole('dialog', { name: '新增闹钟' })
        await form.getByLabel('时间', { exact: true }).fill('07:30')
        await form.getByRole('radio', { name: '仅一次' }).press('Space')
        await expect(form.getByLabel('日期', { exact: true })).toHaveValue('2027-05-02')
        await form.getByLabel('名称', { exact: true }).fill('晨练')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        const card = center(page).getByRole('article').filter({ hasText: '晨练' })
        await expect(card).toContainText('明天')
        const toggle = card.getByRole('switch')
        await toggle.press('Space')
        await expect(toggle).not.toBeChecked()
        await expect(toggle).toBeFocused()
        await toggle.press('Space')
        await expect(toggle).toBeChecked()
        await expect(toggle).toBeFocused()
        await expect(card.locator('time')).toHaveAttribute('datetime', '2027-05-01T23:30:00.000Z')
    },
)

test(
    'long alarm names keep the switch accessible in light and dark categories',
    { tag: '@reminders.card' },
    async ({ page }, info) => {
        const title = '每日晨练与读书计划'.repeat(7)
        await page.goto('/')
        await nav(page, '闹钟提醒').click()
        await center(page).getByRole('button', { name: '新增闹钟', exact: true }).click()
        const form = page.getByRole('dialog', { name: '新增闹钟' })
        await form.getByLabel('时间', { exact: true }).fill('16:30')
        await form.getByLabel('名称', { exact: true }).fill(title)
        await form.getByRole('button', { name: '保存', exact: true }).click()
        const card = center(page).getByRole('article').filter({ hasText: title })
        for (const theme of ['stone', 'nacre']) {
            if (theme === 'nacre') {
                await page.evaluate(() => localStorage.setItem('aye.settings.theme', 'nacre'))
                await page.reload()
                await nav(page, '闹钟提醒').click()
            }
            await expect(page.locator('html')).toHaveAttribute('data-aye-theme', theme)
            for (const size of [standardViewport, minimumViewport]) {
                await page.setViewportSize(size)
                await expect(card.getByRole('heading')).toHaveAttribute('title', title)
                await expect(card.getByRole('heading')).toHaveCSS('text-overflow', 'ellipsis')
                await expect(card.getByRole('switch')).toBeInViewport()
                expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
                await page.screenshot({ path: info.outputPath(`alarm-${theme}-${size.width}.png`) })
            }
        }
        await card.getByRole('switch').press('Space')
        await expect(card).toHaveClass(/\boff\b/)
        await expect(card.getByRole('switch')).toBeFocused()
    },
)

test(
    'changing a habit title preserves a newer reminder received during editing',
    { tag: '@reminders' },
    async ({ page }) => {
        await page.goto('/')
        await nav(page, '习惯计划').click()
        await page.getByRole('button', { name: '新建计划' }).first().click()
        const form = page.getByRole('dialog')
        await form.getByLabel('计划名称').fill('慢走')
        await form.getByLabel('周期目标').fill('1')
        await form.getByLabel('提醒时间', { exact: true }).fill('21:00')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        await expect(form).toBeHidden()
        const title = page.locator('.habit-card header')
        await page.getByRole('button', { name: '编辑计划' }).click()
        await expect(form.getByLabel('提醒时间', { exact: true })).toHaveValue('21:00')
        await page.evaluate(() => {
            const key = 'aye.workbench.reminders.v1'
            const copy = JSON.parse(localStorage.getItem(key)!)
            copy.rules[0].time = '19:30'
            localStorage.setItem(key, JSON.stringify(copy))
            window.dispatchEvent(new StorageEvent('storage', { key }))
        })
        await expect(title).toContainText('19:30')
        await form.getByLabel('计划名称').fill('饭后慢走')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        await expect(form).toBeHidden()
        await expect(page.locator('.plan-banner')).toContainText('饭后慢走')
        await expect(title).toContainText('19:30')
    },
)

test(
    'an evening habit already completed yesterday stays silent after waking past midnight',
    { tag: ['@reminders', '@habits'] },
    async ({ page }) => {
        await page.goto('/')
        await nav(page, '习惯计划').click()
        await page.getByRole('button', { name: '新建计划' }).first().click()
        const form = page.getByRole('dialog', { name: '新建计划' })
        await form.getByLabel('计划名称').fill('睡前阅读')
        await form.getByLabel('周期', { exact: true }).selectOption('day')
        await form.getByLabel('周期目标').fill('1')
        await form.getByLabel('提醒时间', { exact: true }).fill('23:59')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        await page.getByRole('button', { name: '记 1 次：睡前阅读' }).click()
        const progress = page.getByRole('progressbar')
        await expect(progress).toHaveAttribute('aria-valuetext', '1 / 1 次')
        await page.clock.fastForward(12 * 3600_000 + 60_000)
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(progress).toHaveAttribute('aria-valuetext', '0 / 1 次')
        await page.clock.runFor(16_000)
        await expect(alerts(page).getByRole('button', { name: '打卡' })).toHaveCount(0)
        await page.clock.fastForward((23 * 60 + 58) * 60_000)
        await expect(alerts(page).getByRole('button', { name: '打卡' })).toHaveCount(1)
    },
)

test(
    'habit reminder stops on reaching the daily target and resumes tomorrow',
    { tag: ['@reminders', '@reminders.card'] },
    async ({ page }) => {
        await page.goto('/')
        await nav(page, '习惯计划').click()
        await page.getByRole('button', { name: '新建计划' }).first().click()
        const form = page.getByRole('dialog', { name: '新建计划' })
        await form.getByLabel('计划名称').fill('散步')
        await form.getByLabel('周期', { exact: true }).selectOption('day')
        await form.getByLabel('周期目标').fill('1')
        await form.getByLabel('提醒时间', { exact: true }).fill('12:02')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        await expect(form).toBeHidden()
        await page.clock.fastForward(121_000)
        await alerts(page).getByRole('button', { name: '打卡' }).click()
        await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 1 次')
        await nav(page, '闹钟提醒').click()
        await expect(center(page).getByRole('article')).toHaveCount(0)
        // No intervening timer or focus event. Yesterday's completed habit is due again.
        await page.clock.setSystemTime(new Date('2027-05-02T04:02:01Z'))
        await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
            window.dispatchEvent(new Event('online'))
        })
        await expect(alerts(page).getByRole('status')).toContainText('散步')
        await expect(center(page).getByRole('article').filter({ hasText: '散步' })).toHaveClass(/\bhabit\b/)
    },
)

test(
    'a one-time alarm shows on the calendar, previews safely, snoozes locally and fires only once after reload',
    { tag: ['@reminders', '@reminders.card'] },
    async ({ page }) => {
        await page.goto('/')
        await nav(page, '闹钟提醒').click()
        await page.getByRole('button', { name: '新增闹钟' }).click()
        const form = page.getByRole('dialog', { name: '新增闹钟' })
        await form.getByLabel('名称', { exact: true }).fill('取快递')
        // 先填时间再选「仅一次」：默认的 07:30 已过，直接切换会把日期推到明天。
        await form.getByLabel('时间', { exact: true }).fill('12:15')
        await form.getByRole('radio', { name: '仅一次' }).press('Space')
        await form.getByRole('button', { name: '保存', exact: true }).click()
        await nav(page, '日历').click()
        await page.getByRole('switch', { name: '显示闹钟' }).press('Space')
        await page.locator('.cell-reminder').filter({ hasText: '12:15' }).click()
        await page
            .getByRole('dialog')
            .getByRole('button', { name: /取快递/ })
            .click()
        await expect(page.getByRole('dialog', { name: '修改闹钟' })).toBeVisible()
        await page.keyboard.press('Escape')
        await center(page).getByRole('button', { name: '预览提醒' }).click()
        await expect(alerts(page)).toContainText('提醒预览')
        await expect(alerts(page).getByRole('button', { name: /分钟后提醒/ })).toHaveCount(0)
        await page.clock.fastForward(16 * 60_000)
        await alerts(page).getByRole('button', { name: '5 分钟后提醒' }).click()
        await expect(center(page)).toContainText('已延后')
        await page.reload()
        await nav(page, '闹钟提醒').click()
        await expect(center(page)).toContainText('已延后')
        await page.clock.fastForward(301_000)
        await expect(alerts(page).getByRole('status')).toContainText('取快递')
        await page.reload()
        await nav(page, '闹钟提醒').click()
        await expect(center(page)).toContainText('已关闭')
        await expect(alerts(page).getByRole('status')).toBeEmpty()
    },
)

function linkedRules(count: number): ReminderRule[] {
    return Array.from({ length: count }, (_, i) => ({
        id: 'task:' + i,
        kind: 'task',
        target: String(i),
        name: '',
        date: '',
        time: '14:01',
        enabled: false,
        zone: 'local',
        repeat: 'once',
        lead: 0,
        start: 0,
        weekdays: [],
    }))
}

test(
    'reminder capacity keeps the form and permits editing and removing at the limit',
    { tag: '@reminders' },
    async ({ page }) => {
        const key = 'aye.workbench.reminders.v1'
        const rules = linkedRules(499)
        await page.goto('/')
        await page.evaluate(({ key, rules }) => localStorage.setItem(key, JSON.stringify({ rules })), { key, rules })
        await page.reload()
        await nav(page, '闹钟提醒').click()
        const form = page.getByRole('dialog')
        const name = form.getByLabel('名称', { exact: true })
        const save = form.getByRole('button', { name: '保存', exact: true })
        const add = page.getByRole('button', { name: '新增闹钟' })
        const stored = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).rules as ReminderRule[], key)
        await add.click()
        await name.fill('   ')
        await save.click()
        await center(page).getByRole('button', { name: '编辑 未命名闹钟' }).click()
        await name.fill('满额修改')
        await save.click()
        await expect(form).toBeHidden()
        const full = await stored()
        expect(full).toHaveLength(500)
        expect(full[499].name).toBe('满额修改')
        const remove = center(page).getByRole('button', { name: '删除 满额修改' })
        const top = await remove.evaluate((el) => el.getBoundingClientRect().top)
        await add.click()
        await name.fill('等待重试')
        await save.click()
        await expect(form.getByRole('alert')).toContainText('500')
        await expect(name).toHaveValue('等待重试')
        expect(await stored()).toEqual(full)
        await name.press('Escape')
        await expect(center(page).getByRole('alert')).toHaveCount(0)
        expect(await remove.evaluate((el) => el.getBoundingClientRect().top)).toBe(top)
        await remove.click()
        await page.getByRole('button', { name: '确认删除' }).click()
        await expect.poll(stored).toEqual(rules)
        await add.click()
        await name.fill('等待重试')
        await save.click()
        await expect(form).toBeHidden()
        await page.reload()
        await nav(page, '闹钟提醒').click()
        await expect(center(page)).toContainText('等待重试')
        expect(await stored()).toHaveLength(500)
    },
)

test(
    'deleting the last reminder clears its delivery and snooze after reload',
    { tag: '@reminders' },
    async ({ page }) => {
        const key = 'aye.workbench.reminders.v1'
        const rule: ReminderRule = {
            ...linkedRules(1)[0],
            kind: 'alarm',
            target: '',
            repeat: 'daily',
            name: '末条闹钟',
        }
        await page.goto('/')
        await page.evaluate(
            ({ key, rule }) => {
                localStorage.setItem(
                    key,
                    JSON.stringify({
                        rules: [rule],
                        sent: [{ id: rule.id, at: Date.now(), snooze: Date.now() + 60_000 }],
                    }),
                )
            },
            { key, rule },
        )
        await page.reload()
        await nav(page, '闹钟提醒').click()
        await center(page).getByRole('button', { name: '删除 末条闹钟' }).click()
        await page.getByRole('button', { name: '确认删除' }).click()
        await expect(center(page)).toContainText('暂无提醒')
        await page.reload()
        await nav(page, '闹钟提醒').click()
        await expect(center(page)).toContainText('暂无提醒')
        expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key)).toEqual({
            rules: [],
            sent: [],
        })
    },
)

test(
    'desktop sync merges independent alarms and isolates delivery data and offline changes',
    { tag: ['@reminders', '@account.sync'] },
    async ({ page }) => {
        const personal: ReminderRule = {
            id: 'my-alarm',
            kind: 'alarm',
            zone: 'local',
            name: '晨会',
            time: '12:03',
            date: '',
            target: '',
            repeat: 'daily',
            lead: 0,
            weekdays: [],
            start: 5,
            enabled: true,
        }
        let cloud = [personal]
        let revision = 1
        let selected = 'guest'
        const objects = new Map<string, { version: number; data: unknown }>()
        const writes: unknown[] = []
        const notifications: string[] = []
        const settings = { todos: false, habits: false, notes: false, bookmarks: false, reminders: true }
        await page.exposeFunction(
            'testWorkspace',
            (
                command: string,
                req: {
                    operation: string
                    op: string
                    kind: string
                    mode: string
                    origin: string
                    user: string
                    lease: string
                    version: number
                    data: unknown
                    message: string
                    body: { username: string; revision: number; rules: ReminderRule[] }
                },
            ) => {
                if (command === 'show_reminder_notification') {
                    notifications.push(req.message)
                    return true
                }
                if (command === 'request_aye_account') {
                    const ok = (data: unknown) => ({ status: 200, data })
                    if (req.operation === 'login') {
                        const { username } = req.body
                        return ok({
                            user: { id: username, username, nickname: username, role: 'member' },
                            rolling: true,
                            protectedToken: [1, 2],
                        })
                    }
                    if (req.operation === 'readReminders')
                        return ok(selected === 'bob' ? { revision: 0, rules: [] } : { revision, rules: cloud })
                    if (req.operation === 'updateReminders') {
                        writes.push(req.body)
                        if (req.body.revision !== revision) return ok({ revision, rules: cloud, conflict: true })
                        cloud = req.body.rules
                        return ok({ revision: ++revision, rules: cloud, conflict: false })
                    }
                    return ok({})
                }
                if (req.op === 'select') {
                    if (req.mode === 'account') selected = req.user
                    return {
                        id: selected,
                        lease: selected,
                        owner: selected === 'guest' ? null : JSON.stringify([req.origin, selected]),
                        settings,
                    }
                }
                if (req.lease !== selected) throw new Error('stale lease')
                const key = selected + '/' + req.kind
                if (req.op === 'readObject') return objects.get(key) ?? null
                if (req.op === 'writeObject') {
                    objects.set(key, { version: req.version + 1, data: req.data })
                    return req.version + 1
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
                if (req.op === 'archive') return 0
                return null
            },
        )
        await page.addInitScript(() => {
            localStorage.setItem('aye.account.service-origin', 'https://test.invalid')
            Object.assign(window, {
                isTauri: true,
                __TAURI_INTERNALS__: {
                    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
                    transformCallback: () => 1,
                    invoke: async (command: string, args: { request: unknown }) =>
                        ['workspace_data', 'request_aye_account', 'show_reminder_notification'].includes(command)
                            ? Reflect.get(window, 'testWorkspace')(command, args.request ?? args)
                            : command === 'plugin:event|listen'
                              ? 1
                              : false,
                },
            })
        })
        async function login(username: string) {
            await page.getByRole('button', { name: '账号登录' }).first().click()
            const dialog = page.getByRole('dialog', { name: 'Aye App' })
            await dialog.getByLabel('用户名', { exact: true }).fill(username)
            await dialog.getByLabel('密码', { exact: true }).fill('integration-test-only')
            await dialog.getByRole('button', { name: '登录工作台' }).click()
            await expect(dialog).toBeHidden()
            await expect.poll(() => selected).toBe(username)
            await nav(page, '闹钟提醒').click()
        }
        async function logout() {
            await page.getByRole('button', { name: '我的账号：alice' }).first().click()
            const sync = page.getByRole('region', { name: '数据与同步' })
            const hint = sync.getByText(/同步单独设置的待办提醒日期/)
            await sync.getByRole('button', { name: '同步设置' }).press('Enter')
            await expect(hint).toHaveCount(0)
            await page.getByRole('button', { name: '退出登录' }).click()
            await expect(page.getByText('未登录', { exact: true })).toBeVisible()
            await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
            await nav(page, '闹钟提醒').click()
        }
        await page.goto('/')
        await login('alice')
        await expect(center(page)).toContainText('晨会')
        await page.evaluate(() => {
            document.hasFocus = () => false
        })
        await page.clock.fastForward(181_000)
        await expect.poll(() => notifications).toEqual(['闹钟：晨会'])
        expect(writes).toEqual([])
        await logout()
        await center(page).getByRole('button', { name: '编辑 晨会' }).click()
        await page.getByLabel('名称', { exact: true }).fill('离线改名')
        await page.getByRole('button', { name: '保存', exact: true }).click()
        await expect(center(page)).toContainText('离线改名')
        expect(objects.get('alice/reminders')?.data).toMatchObject({ rules: [{ name: '离线改名' }] })
        await page.clock.fastForward(70_000)
        expect(writes).toEqual([])
        cloud = [
            { ...personal, name: '另一设备修改' },
            { ...personal, id: 'two', name: '云端新增', time: '14:00' },
        ]
        revision++
        await login('alice')
        await center(page).getByRole('button', { name: '保留本机修改' }).click()
        await expect(center(page)).toContainText('云端新增')
        await expect(center(page)).toContainText('离线改名')
        expect(writes).toEqual([{ revision: 2, rules: [expect.objectContaining({ name: '离线改名' }), cloud[1]] }])
        // 另一台设备填满剩余名额，本机离线新建一条。两端单独有效，合并首次超限。
        await logout()
        await page.getByRole('button', { name: '新增闹钟' }).press('Enter')
        await page.getByLabel('名称', { exact: true }).fill('离线新增')
        await page.getByRole('button', { name: '保存', exact: true }).click()
        await expect(center(page)).toContainText('离线新增')
        const offline = objects.get('alice/reminders')
        cloud = [...cloud, ...linkedRules(498)]
        revision++
        await login('alice')
        await expect(center(page).getByRole('alert')).toContainText('合并后超过 500 条')
        expect(objects.get('alice/reminders')).toEqual(offline)
        expect(writes).toHaveLength(1)
        cloud = cloud.slice(0, -1)
        revision++
        await center(page).getByRole('button', { name: '重试', exact: true }).click()
        await expect(center(page).getByRole('alert')).toHaveCount(0)
        expect(cloud).toHaveLength(500)
        expect(cloud.some((rule) => rule.name === '离线新增')).toBe(true)
        expect(objects.get('alice/reminders')?.data).toMatchObject({ rules: cloud, base: cloud })
        await logout()
        await login('bob')
        await expect(center(page)).toContainText('暂无提醒')
        expect(writes).toHaveLength(2)
    },
)

test(
    'device voice ignores stale local settings and keeps the saved state after a failed write',
    { tag: ['@reminders', '@fantasy.alarm'] },
    async ({ page }) => {
        await page.addInitScript(() => {
            if (sessionStorage.getItem('seed')) return
            sessionStorage.setItem('seed', '1')
            localStorage.setItem(
                'aye.reminders.device.v1',
                JSON.stringify({ enabled: true, voice: true, system: false }),
            )
            const write = Storage.prototype.setItem
            Storage.prototype.setItem = function (key, value) {
                if (key === 'aye.fantasy.alarm-voice.v1')
                    throw new DOMException('Storage is full', 'QuotaExceededError')
                write.call(this, key, value)
            }
        })
        await page.goto('/')
        await nav(page, '闹钟提醒').click()
        await page.getByRole('button', { name: '本机提醒设置' }).press('Enter')
        const dialog = page.getByRole('dialog', { name: '本机提醒设置' })
        const voice = dialog.getByRole('switch', { name: '语音播报' })
        await expect(voice).not.toBeChecked()
        await voice.press('Space')
        await expect(voice).not.toBeChecked()
        expect(await page.evaluate(() => localStorage.getItem('aye.fantasy.alarm-voice.v1'))).toBeNull()
        await page.keyboard.press('Escape')
        await expect(center(page).getByRole('alert')).toContainText('提醒保存失败')
        await page.reload()
        await nav(page, '闹钟提醒').click()
        await page.getByRole('button', { name: '本机提醒设置' }).press('Enter')
        await expect(voice).not.toBeChecked()
        await voice.press('Space')
        await expect(voice).toBeChecked()
        expect(await page.evaluate(() => localStorage.getItem('aye.fantasy.alarm-voice.v1'))).toBe('true')
    },
)

test('voice announcements are one setting shared by reminders and assistant settings', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await nav(page, '闹钟提醒').click()
    await page.getByRole('button', { name: '本机提醒设置' }).click()
    const settings = page.getByRole('dialog', { name: '本机提醒设置' })
    await settings.getByRole('switch', { name: '语音播报' }).press('Space')
    await expect(settings.getByRole('switch', { name: '语音播报' })).toBeChecked()
    await page.keyboard.press('Escape')
    await rail(page).getByRole('button', { name: '梦幻助手', exact: true }).click()
    const assistantNav = page.getByRole('navigation', { name: '梦幻助手二级导航' })
    if (!(await assistantNav.isVisible()))
        await rail(page).getByRole('button', { name: '梦幻助手', exact: true }).click()
    await assistantNav.getByRole('button', { name: '助手设置', exact: true }).click()
    const assistant = page.getByRole('region', { name: '助手设置', exact: true })
    await expect(assistant.getByRole('switch', { name: '语音播报' })).toBeChecked()
    await assistant.getByRole('switch', { name: '语音播报' }).press('Space')
    await expect(assistant.getByRole('switch', { name: '语音播报' })).not.toBeChecked()
    const workbenchNav = page.getByRole('navigation', { name: '工作台二级导航' })
    if (!(await workbenchNav.isVisible())) await rail(page).getByRole('button', { name: '工作台', exact: true }).click()
    await nav(page, '闹钟提醒').click()
    await page.getByRole('button', { name: '本机提醒设置' }).click()
    await expect(settings.getByRole('switch', { name: '语音播报' })).not.toBeChecked()
})
