import { expect, test, type Page } from '@playwright/test'
import type { ReminderRule } from '../src/contracts/reminders'
import { compactViewport, minimumViewport, standardViewport } from './fixtures/desktop-viewport'
import { rail, useDesktopShell } from './fixtures/workbench'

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

async function addTodayTask(page: Page, name: string, time?: string) {
    await page.getByRole('region', { name: '今天待办' }).getByRole('button', { name: '新增待办' }).press('Enter')
    const form = page.getByRole('dialog', { name: '新增待办' })
    const title = form.getByLabel('今天的任务标题')
    await title.fill(name)
    if (time) {
        await form.getByRole('button', { name: '设置提醒' }).press('Enter')
        await form.getByLabel('提醒时间', { exact: true }).fill(time)
    }
    await title.press('Enter')
    await expect(form).toBeHidden()
}

test(
    'reminder options sit right, center the time and change height with a transition',
    { tag: ['@reminders', '@todo-agenda'] },
    async ({ page }) => {
        await useDesktopShell(page)
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        test.skip(
            !(await page.evaluate(() => CSS.supports('interpolate-size: allow-keywords'))),
            '需要支持 interpolate-size 的浏览器',
        )
        await page.goto('/')
        await page.getByRole('region', { name: '今天待办' }).getByRole('button', { name: '新增待办' }).press('Enter')
        const form = page.getByRole('dialog', { name: '新增待办' })
        const body = form.locator('.reminder-body')
        expect(await body.evaluate((el) => el.getBoundingClientRect().height)).toBe(0)
        const set = form.getByRole('button', { name: '设置提醒' })
        expect(await set.evaluate((el) => el.querySelector('svg') !== null)).toBe(true)
        // 入口靠右：与弹窗内容区右边缘的间距明显小于左边缘。
        const edges = await set.evaluate((el) => {
            const box = el.getBoundingClientRect()
            const area = (el.closest('form') ?? el.parentElement!).getBoundingClientRect()
            return { left: box.left - area.left, right: area.right - box.right }
        })
        expect(edges.right).toBeLessThan(edges.left / 4)

        // 逐帧记录内容区高度：展开时从 0 经过中间值到完整高度，收起时相反。
        const record = () =>
            page.evaluate(
                () =>
                    new Promise<number[]>((resolve) => {
                        const heights: number[] = []
                        const start = performance.now()
                        const tick = () => {
                            heights.push(document.querySelector('.reminder-body')!.getBoundingClientRect().height)
                            if (performance.now() - start < 450) requestAnimationFrame(tick)
                            else resolve(heights)
                        }
                        requestAnimationFrame(tick)
                    }),
            )
        let frames = record()
        await set.click()
        let heights = await frames
        const full = heights[heights.length - 1]
        expect(full).toBeGreaterThan(60)
        expect(heights.some((height) => height > 1 && height < full - 1)).toBe(true)
        await expect(form.getByLabel('提醒时间', { exact: true })).toBeVisible()
        const timeBox = (await form.locator('.reminder-time').boundingBox())!
        const formBox = (await form.boundingBox())!
        expect(Math.abs(timeBox.x + timeBox.width / 2 - (formBox.x + formBox.width / 2))).toBeLessThan(2)
        const quick = form.getByRole('button', { name: /分钟后/ })
        await expect(quick).toHaveCount(3)
        const quickBox = (await quick.first().boundingBox())!
        expect(quickBox.y).toBeGreaterThan(timeBox.y + timeBox.height)
        const row = (await quick.last().boundingBox())!
        expect(Math.abs((quickBox.x + row.x + row.width) / 2 - (formBox.x + formBox.width / 2))).toBeLessThan(2)

        frames = record()
        await form.getByRole('button', { name: '取消提醒' }).click()
        heights = await frames
        expect(heights[0]).toBeGreaterThan(60)
        expect(heights[heights.length - 1]).toBe(0)
        expect(heights.some((height) => height > 1 && height < heights[0] - 1)).toBe(true)
        await expect(set).toBeVisible()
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
        const plain = '整理书签'
        await addTodayTask(page, long, '18:00')
        await addTodayTask(page, short, '19:30')
        await addTodayTask(page, plain)
        const item = (title: string) => page.locator('.task-item').filter({ hasText: title })
        await expect(item(long).getByRole('checkbox', { name: long, exact: true })).toBeVisible()
        await page.evaluate(() => document.fonts.ready)
        // 每条待办右侧都是时间在上、分类在下，沿同一竖轴居中；没有时间的行用不可见的标签占位。
        // 各行右边缘对齐，不随宽度改为同排。
        const layout = (title: string) =>
            item(title).evaluate((row) => {
                const time = row.querySelector('.reminder-time')!.getBoundingClientRect()
                const project = row.querySelector('.project-name')!.getBoundingClientRect()
                return {
                    stacked: time.bottom <= project.top,
                    centered: Math.abs(time.left + time.right - (project.left + project.right)) < 1,
                    top: row.getBoundingClientRect().top,
                    right: project.right,
                }
            })
        const label = (title: string) => item(title).locator('.checkbox-field > span:last-child')
        const wide = { width: 1440, height: 900 }
        let compared = 0
        for (const viewport of [wide, standardViewport, compactViewport]) {
            await page.setViewportSize(viewport)
            for (const title of [long, short, plain]) {
                await expect.poll(async () => (await layout(title)).stacked).toBe(true)
                expect((await layout(title)).centered).toBe(true)
            }
            // 并排时两条待办各占一列，只有上下排列的行才要求右边缘对齐。
            const first = await layout(long)
            const second = await layout(short)
            if (Math.abs(first.top - second.top) > 1) {
                expect(Math.abs(first.right - second.right)).toBeLessThan(1)
                compared++
            }
            expect(await label(short).evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
        }
        expect(compared).toBeGreaterThan(0)
        await page.setViewportSize(wide)
        await expect(item(plain).getByRole('checkbox', { name: plain, exact: true })).toBeVisible()
        // 没有时间的行只放不可见的占位标签；各行的分类到行顶的距离相同、行高相同，上下两条待办的分类因此左右、上下都对齐。
        expect(await item(plain).locator('.reminder-time:not(.is-empty)')).toHaveCount(0)
        const marks = await Promise.all(
            [long, short, plain].map((title) =>
                item(title).evaluate((row) => {
                    const rowBox = row.getBoundingClientRect()
                    const project = row.querySelector('.project-name')!.getBoundingClientRect()
                    return { height: rowBox.height, top: project.top - rowBox.top }
                }),
            ),
        )
        for (const mark of marks) {
            expect(mark.height).toBeCloseTo(marks[0].height, 0)
            expect(mark.top).toBeCloseTo(marks[0].top, 0)
        }

        // 日历的日格空间小，不显示时间标签；仍然可以从标题打开任务。
        await nav(page, '日历').press('Enter')
        const task = page.locator('.calendar-task .task-title').filter({ hasText: long })
        await expect(task).toHaveAccessibleName(long)
        await expect(task.locator('.reminder-time')).toHaveCount(0)
        await page.setViewportSize(minimumViewport)
        await task.click()
        const editor = page.getByRole('dialog', { name: '任务详情' })
        await expect(editor).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(task).toBeFocused()

        await page.setViewportSize(standardViewport)
        await page.getByRole('button', { name: '待办 3', exact: true }).press('Enter')
        const agenda = page.locator('.agenda-title').filter({ hasText: long })
        // 待办日程的第二行：时间标签在前，分类在后。
        const detail = agenda.locator('xpath=..').locator('.agenda-detail')
        await expect(agenda).toHaveAccessibleName(long)
        await expect(detail.locator('.reminder-time')).toHaveText('18:00')
        await expect(detail).toHaveText(/^18:00\S/)
        // 标签的左边缘与标题对齐；操作按钮在底部一行靠右，不再占用标题的宽度。
        const card = agenda.locator('xpath=ancestor::li[contains(@class,"agenda-card")]')
        const agendaLayout = await card.evaluate((el) => {
            const rect = (node: Element | null) => node!.getBoundingClientRect()
            return {
                tag: rect(el.querySelector('.reminder-time')).left,
                title: rect(el.querySelector('.agenda-title')).left,
                titleBottom: rect(el.querySelector('.agenda-title')).bottom,
                date: rect(el.querySelector('.agenda-meta time')).right,
                actions: rect(el.querySelector('.agenda-actions')),
            }
        })
        expect(Math.abs(agendaLayout.tag - agendaLayout.title)).toBeLessThan(1)
        expect(agendaLayout.actions.left).toBeGreaterThan(agendaLayout.date)
        expect(agendaLayout.actions.top).toBeGreaterThan(agendaLayout.titleBottom)
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        await page.getByRole('button', { name: '新建项目', exact: true }).first().press('Enter')
        const name = page.getByRole('dialog').getByLabel('项目名称')
        await name.fill('日常')
        await name.press('Enter')
        await expect(name).toBeHidden()
        await page.getByRole('radio', { name: '今天', exact: true }).press('Space')
        await agenda.press('Enter')
        await editor.locator('summary').filter({ hasText: '更多任务设置' }).press('Space')
        await editor.getByLabel('所属项目').selectOption({ label: '日常' })
        await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(editor).toBeHidden()
        await expect(agenda).not.toHaveAttribute('aria-disabled', 'true')
        await page.getByRole('radio', { name: '项目', exact: true }).press('Space')
        await expect(page.locator('.task-row .task-title')).toHaveAccessibleName(/放到首页\s*18:00$/)
    },
)

test(
    'today summary has equal visible insets in both sidebars and the keyboard flyout',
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
            if (size === minimumViewport) await primary.press('ArrowRight')
            await expect(summary).toBeInViewport({ ratio: 1 })
            const gaps = await summary.evaluate((el) => {
                const card = el.getBoundingClientRect()
                const flyout = el.closest('.rail-flyout')
                const frame = (flyout ?? el.closest('.shell-window')!).getBoundingClientRect()
                const end = flyout ? frame.right : document.querySelector('.shell-main')!.getBoundingClientRect().left
                return [card.left - frame.left, end - card.right, frame.bottom - card.bottom]
            })
            expect(Math.min(...gaps)).toBeGreaterThan(0)
            expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1)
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
        await tasks.getByRole('button', { name: '新增待办' }).click()
        const capture = page.getByRole('dialog', { name: '新增待办' })
        const title = capture.getByLabel('今天的任务标题')
        await title.fill('发周报')
        await capture.getByRole('button', { name: '设置提醒' }).click()
        await expect(capture.getByLabel('提醒时间', { exact: true })).toHaveValue('12:15')
        await title.press('Enter')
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
        await page.getByRole('radio', { name: '未来 7 天', exact: true }).press('Space')
        // 时间标签排在分类前面。
        await expect(page.locator('.agenda-task').filter({ hasText: '发周报' })).toHaveText(/^发周报\s*12:15\s*待办$/)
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
        await form.getByLabel('备注（可空）').fill('晨练')
        await form.getByRole('button', { name: '保存闹钟' }).click()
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
        await form.getByLabel('备注（可空）').fill(title)
        await form.getByRole('button', { name: '保存闹钟' }).click()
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
        await nav(page, '待办清单').click()
        await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
        await page.getByRole('button', { name: '新建习惯' }).click()
        const form = page.getByRole('dialog')
        await form.getByLabel('习惯名称').fill('慢走')
        await form.getByLabel('周期目标').fill('1')
        await form.getByRole('button', { name: '每日提醒' }).click()
        await form.getByRole('button', { name: '保存习惯' }).click()
        await expect(form).toBeHidden()
        const title = page.locator('.habit-title').filter({ hasText: '慢走' })
        await title.click()
        await expect(form.getByLabel('每日提醒', { exact: true })).toHaveValue('21:00')
        await page.evaluate(() => {
            const key = 'aye.workbench.reminders.v1'
            const copy = JSON.parse(localStorage.getItem(key)!)
            copy.rules[0].time = '19:30'
            localStorage.setItem(key, JSON.stringify(copy))
            window.dispatchEvent(new StorageEvent('storage', { key }))
        })
        await expect(title).toContainText('19:30')
        await form.getByLabel('习惯名称').fill('饭后慢走')
        await form.getByRole('button', { name: '保存习惯' }).click()
        await expect(form).toBeHidden()
        await expect(title).toContainText('饭后慢走')
        await expect(title).toContainText('19:30')
    },
)

test(
    'habit reminder stops on reaching the daily target and resumes tomorrow',
    { tag: ['@reminders', '@reminders.card'] },
    async ({ page }) => {
        await page.goto('/')
        await nav(page, '待办清单').click()
        await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
        await page.getByRole('button', { name: '新建习惯' }).click()
        const form = page.getByRole('dialog', { name: '新建习惯' })
        await form.getByLabel('习惯名称').fill('散步')
        await form.getByLabel('周期', { exact: true }).selectOption('day')
        await form.getByLabel('周期目标').fill('1')
        await form.getByRole('button', { name: '每日提醒' }).click()
        await form.getByLabel('每日提醒', { exact: true }).fill('12:02')
        await form.getByRole('button', { name: '保存习惯' }).click()
        await expect(form).toBeHidden()
        await page.clock.fastForward(121_000)
        await alerts(page).getByRole('button', { name: '打卡' }).click()
        await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 1 次')
        await nav(page, '闹钟提醒').click()
        await expect(center(page).getByRole('article')).toHaveCount(0)
        await page.clock.fastForward(24 * 3600_000)
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(alerts(page).getByRole('status')).toContainText('散步')
        await expect(center(page).getByRole('article').filter({ hasText: '散步' })).toHaveClass(/\bhabit\b/)
    },
)

test(
    'a calendar alarm previews safely, snoozes locally and fires only once after reload',
    { tag: ['@reminders', '@reminders.card'] },
    async ({ page }) => {
        await page.goto('/')
        await nav(page, '日历').click()
        await page.getByRole('button', { name: '新增闹钟' }).click()
        const form = page.getByRole('dialog', { name: '新增闹钟' })
        await form.getByLabel('备注（可空）').fill('取快递')
        await form.getByRole('button', { name: '保存闹钟' }).click()
        await page.getByRole('switch', { name: '显示其他提醒' }).press('Space')
        await page.locator('.cell-reminder').filter({ hasText: '12:15' }).click()
        await page
            .getByRole('dialog')
            .getByRole('button', { name: /取快递/ })
            .click()
        await expect(page.getByRole('dialog', { name: '编辑闹钟' })).toBeVisible()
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
        await page.getByLabel('备注（可空）').fill('离线改名')
        await page.getByRole('button', { name: '保存闹钟' }).click()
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
        await logout()
        await login('bob')
        await expect(center(page)).toContainText('暂无提醒')
        expect(writes).toHaveLength(1)
    },
)
