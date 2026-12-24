import { expect, test, type Page } from '@playwright/test'
import type { ReminderRule } from '../src/contracts/reminders'
import { minimumViewport, standardViewport } from './fixtures/desktop-viewport'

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
        await summary.getByRole('button', { name: /下一条/ }).click()
        await expect(center(page).getByRole('region', { name: '待办提醒' })).toBeVisible()
        const row = center(page).getByRole('article').filter({ hasText: '发周报' })
        await row.getByRole('button', { name: '移到明天' }).click()
        await expect(row.locator('time')).toHaveAttribute('datetime', '2027-05-02T04:15:00.000Z')
        await nav(page, '日历').click()
        await expect(page.locator('.reminder-time').first()).toHaveText('12:15')
        await page.clock.fastForward(24 * 3600_000)
        await nav(page, '闹钟提醒').click()
        await row.getByRole('button', { name: '完成' }).click()
        await expect(row).toHaveCount(0)
        await nav(page, '首页').click()
        const done = tasks.getByRole('checkbox', { name: /发周报/ })
        await expect(done).toBeChecked()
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
