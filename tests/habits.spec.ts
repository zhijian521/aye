import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'
import type { Page, Route } from '@playwright/test'
import type { HabitCloudChange } from '../src/contracts/habits'
import { applyHabitDelta, type HabitDeltaBoard } from '../src/features/project-todos/habits/habit-delta'

async function newHabit(page: Page, title: string, period: string, unit: string, target: string) {
    const trigger = page.getByRole('button', { name: '新增习惯', exact: true }).first()
    await expect(trigger).toBeEnabled()
    await trigger.press('Enter')
    const dialog = page.getByRole('dialog', { name: '新增习惯' })
    const name = dialog.getByLabel('习惯名称')
    await expect(name).toBeFocused()
    await name.fill(title)
    await dialog.getByLabel('周期', { exact: true }).selectOption(period)
    await dialog.getByLabel('记录单位').selectOption(unit)
    await dialog.getByLabel('周期目标', { exact: false }).fill(target)
    await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
}

test('tracks daily minutes, weekly counts and monthly counts across local calendar boundaries', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 11, 6, 12)) // Sunday
    await page.goto('/')
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    const manager = page.getByRole('region', { name: '习惯目标' })
    await expect(manager.locator('.empty-state .empty-title')).toHaveText('暂无习惯')
    // 空状态里直接提供「新增习惯」。
    await expect(manager.locator('.empty-state').getByRole('button', { name: '新增习惯', exact: true })).toBeEnabled()
    await expect(manager.getByRole('heading', { name: '周期目标', exact: true })).toHaveCount(0)
    await expect(manager.getByText('仅本机保存', { exact: true })).toHaveCount(0)

    await newHabit(page, '锻炼', 'week', 'times', '3')
    await newHabit(page, '学习', 'day', 'minutes', '20')
    await newHabit(page, '游泳', 'month', 'times', '2')
    const exercise = page.getByRole('article', { name: '锻炼', exact: true })
    const study = page.getByRole('article', { name: '学习', exact: true })
    const swim = page.getByRole('article', { name: '游泳', exact: true })
    await expect(exercise.getByText('每周 3 次')).toBeVisible()
    await expect(study.getByText('每天 20 分钟')).toBeVisible()
    await expect(swim.getByText('每月 2 次')).toBeVisible()
    const cards = page.getByRole('region', { name: '习惯目标' }).getByRole('article')
    const columns = () =>
        cards.evaluateAll((items) => new Set(items.map((item) => item.getBoundingClientRect().x)).size)
    const grid = page.getByRole('region', { name: '习惯目标' })
    await grid.evaluate((node) => {
        node.style.maxInlineSize = '410px'
    })
    await expect.poll(columns).toBe(1)
    await grid.evaluate((node) => {
        node.style.removeProperty('max-inline-size')
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(columns).toBe(3)
    await page.setViewportSize(minimumViewport)
    await expect.poll(columns).toBe(2)

    const recordOnce = exercise.getByRole('button', { name: '记 1 次：锻炼' })
    await expect(recordOnce).toHaveText('')
    await expect(recordOnce).toHaveAttribute('title', '记 1 次')
    for (const count of [1, 2, 3]) {
        await recordOnce.press('Enter')
        await expect(exercise.getByRole('progressbar')).toHaveAttribute('aria-valuetext', `${count} / 3 次`)
    }
    await expect(page.getByRole('button', { name: '关闭提示：锻炼 · 已记 1 次' }).last()).toBeVisible()
    await expect(recordOnce).toBeFocused()
    const achieved = exercise.locator('header').getByText('已达标', { exact: true })
    await expect(achieved).toBeVisible()
    await expect(achieved).toHaveClass(/\bis-success\b/)
    await swim.getByRole('button', { name: '记 1 次：游泳' }).press('Enter')
    await expect(swim.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 2 次')

    const recordTime = study.getByRole('button', { name: '记录时长：学习' })
    const recordDialog = page.getByRole('dialog', { name: '记录时长' })
    for (const [minutes, total] of [
        [9, 9],
        [11, 20],
    ]) {
        await recordTime.press('Enter')
        const input = recordDialog.getByLabel('实际分钟数')
        await expect(input).toBeFocused()
        if (minutes === 9) {
            await input.fill('0')
            await input.press('Enter')
            await expect(recordDialog.getByRole('alert')).toContainText('1–1440')
        }
        await input.fill(String(minutes))
        await input.press('Enter')
        await expect(recordDialog).toBeHidden()
        await expect(recordTime).toBeFocused()
        await expect(study.getByRole('progressbar')).toHaveAttribute('aria-valuetext', `${total} / 20 分钟`)
    }
    await expect(study.getByText('已达标')).toBeVisible()

    await page.reload()
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await expect(page.getByRole('radio', { name: '习惯', exact: true })).toBeChecked()
    await expect(study.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '20 / 20 分钟')
    await expect(exercise.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '3 / 3 次')

    await page.clock.setFixedTime(new Date(2026, 11, 7, 12)) // Monday
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(exercise.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 / 3 次')
    await expect(achieved).toHaveCount(0)
    await expect(study.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 / 20 分钟')
    await expect(swim.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 2 次')
    const history = study.locator('details')
    const studyHistory = history.locator('summary')
    const remove = study.getByRole('button', { name: '移除记录：2026-12-06，9 分钟' })
    await expect(history).toHaveClass(/\bzj-disclosure\b/)
    await expect(remove).toBeHidden()
    await studyHistory.press('Enter')
    await expect(remove).toBeVisible()
    await studyHistory.press('Enter')
    await expect(remove).toBeHidden()
    await expect(studyHistory).toBeFocused()
    await studyHistory.press('Enter')
    await expect(study.locator('time')).toHaveText(['2026-12-06', '2026-12-06'])
    await remove.press('Enter')
    await expect(studyHistory).toBeFocused()
    await expect(study.locator('time')).toHaveCount(1)

    await page.clock.setFixedTime(new Date(2027, 0, 1, 12))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(swim.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 / 2 次')
    await swim.locator('summary').press('Enter')
    await expect(swim.locator('time')).toHaveText('2026-12-06')

    const edit = swim
        .getByRole('heading', { name: '游泳', exact: true })
        .getByRole('button', { name: '游泳', exact: true })
    await edit.press('Enter')
    const editor = page.getByRole('dialog', { name: '修改习惯' })
    await editor.getByLabel('暂停', { exact: true }).check()
    await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(editor).toBeHidden()
    await expect(edit).toBeFocused()
    await expect(swim.getByText('已暂停')).toBeVisible()
    await expect(swim.getByRole('button', { name: '记 1 次：游泳' })).toHaveCount(0)
    await edit.press('Enter')
    await editor.getByLabel('暂停', { exact: true }).uncheck()
    await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(swim.getByRole('button', { name: '记 1 次：游泳' })).toBeVisible()
})

test('shows shared habits in today and previews the next seven days without future check-ins', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.setFixedTime(new Date(2026, 11, 27, 12)) // Sunday, just before the year rolls over.
    await page.goto('/')
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    const view = (name: string) => page.getByRole('radio', { name, exact: true }).press('Space')
    await view('习惯')
    await newHabit(page, '锻炼', 'week', 'times', '3')
    await newHabit(page, '学习', 'day', 'minutes', '20')
    await newHabit(page, '游泳', 'month', 'times', '2')

    await view('今天')
    const today = page.getByRole('region', { name: '今日习惯' })
    await expect(today.getByRole('article')).toHaveCount(3)
    await page.getByRole('button', { name: '新增待办', exact: true }).first().press('Enter')
    const capture = page.getByRole('textbox', { name: '任务标题' })
    await capture.fill('整理本周工作')
    await capture.press('Control+Enter')
    await expect(
        page.getByRole('region', { name: '今天要做' }).getByRole('button', { name: '整理本周工作', exact: true }),
    ).toBeVisible()
    const exercise = today.getByRole('article', { name: '锻炼' })
    await exercise.getByRole('button', { name: '记 1 次：锻炼' }).press('Enter')
    await expect(exercise.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await today.getByRole('button', { name: '记录时长：学习' }).press('Enter')
    const minutes = page.getByRole('dialog', { name: '记录时长' }).getByLabel('实际分钟数')
    await minutes.fill('20')
    await minutes.press('Enter')
    await expect(today.getByRole('article', { name: '学习' }).getByText('已达标')).toBeVisible()

    await view('未来 7 天')
    const upcoming = page.getByRole('region', { name: '未来 7 天的习惯' })
    await expect(upcoming.getByRole('article')).toHaveCount(3)
    await expect(upcoming.getByRole('article', { name: '学习' })).toContainText('2026-12-28 至 2027-01-03')
    await expect(upcoming.getByRole('heading', { level: 2 })).toHaveText('未来 7 天的习惯')
    await expect(upcoming.getByRole('article', { name: '锻炼' })).toContainText('下周 · 2026-12-28')
    await expect(upcoming.getByRole('article', { name: '游泳' })).toContainText('下月 · 2027-01-01')
    await expect(upcoming.getByRole('button', { name: /记 1 次|记录时长/ })).toHaveCount(0)
    await expect(upcoming.getByText('已达标', { exact: true })).toHaveCount(0)

    const swimTitle = upcoming.getByRole('button', { name: '游泳', exact: true })
    await swimTitle.click()
    const editor = page.getByRole('dialog', { name: '修改习惯' })
    await expect(editor.getByRole('textbox', { name: '习惯名称' })).toHaveValue('游泳')
    await editor.getByRole('button', { name: '取消', exact: true }).press('Enter')
    await expect(swimTitle).toBeFocused()

    await view('习惯')
    const manager = page.getByRole('region', { name: '习惯目标' })
    await expect(manager.getByRole('article', { name: '锻炼' }).getByRole('progressbar')).toHaveAttribute(
        'aria-valuetext',
        '1 / 3 次',
    )
    await expect(manager.getByRole('article', { name: '学习' }).getByRole('progressbar')).toHaveAttribute(
        'aria-valuetext',
        '20 / 20 分钟',
    )
    await view('今天')
    await today.getByRole('button', { name: '游泳', exact: true }).press('Enter')
    await expect(editor.getByRole('textbox', { name: '习惯名称' })).toBeFocused()
    await editor.getByLabel('暂停', { exact: true }).check()
    await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(editor).toBeHidden()
    await expect(today.getByRole('button', { name: '锻炼', exact: true })).toBeFocused()
    await expect(today.getByRole('article')).toHaveCount(2)
    await expect(today.getByRole('article', { name: '游泳' })).toHaveCount(0)
    await view('未来 7 天')
    await expect(upcoming.getByRole('article')).toHaveCount(2)
    await expect(upcoming.getByRole('article', { name: '游泳' })).toHaveCount(0)
    const upcomingView = page.getByRole('radio', { name: '未来 7 天', exact: true })
    for (const name of ['锻炼', '学习']) {
        await upcoming.getByRole('button', { name, exact: true }).press('Enter')
        await editor.getByLabel('暂停', { exact: true }).check()
        await editor.getByRole('button', { name: '保存', exact: true }).press('Enter')
        await expect(editor).toBeHidden()
    }
    await expect(upcoming).toHaveCount(0)
    await expect(upcomingView).toBeFocused()
})

test('merges independent habit edits and reports conflicts from another window', async ({ page, context }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    await newHabit(page, '每周锻炼', 'week', 'times', '3')
    const other = await context.newPage()
    await other.goto('/')
    await other.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    const edit = async (window: Page, title: string) => {
        await window.getByRole('button', { name: title, exact: true }).press('Enter')
        return window.getByRole('dialog', { name: '修改习惯' })
    }
    const primary = await edit(page, '每周锻炼')
    const secondary = await edit(other, '每周锻炼')
    const target = secondary.getByLabel('周期目标', { exact: false })
    await primary.getByLabel('习惯名称').fill('每周力量训练')
    await primary.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(primary).toBeHidden()
    await page.getByRole('button', { name: '记 1 次：每周力量训练' }).press('Enter')
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await target.fill('5')
    await target.press('Enter')
    await expect(secondary).toBeHidden()
    await expect(other.getByRole('button', { name: '每周力量训练', exact: true })).toBeFocused()
    await expect(other.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 5 次')

    await edit(page, '每周力量训练')
    await edit(other, '每周力量训练')
    await secondary.getByLabel('习惯名称').fill('健身计划')
    await secondary.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(secondary).toBeHidden()
    await primary.getByLabel('习惯名称').fill('我的训练')
    await primary.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(primary.getByRole('alert')).toContainText('另一窗口')
    await expect(primary.getByLabel('习惯名称')).toHaveValue('我的训练')
    await primary.getByRole('button', { name: '取消', exact: true }).press('Enter')
    await expect(primary).toBeHidden()
    await edit(page, '健身计划')
    await expect(primary.getByLabel('习惯名称')).toHaveValue('健身计划')
    await expect(primary.getByLabel('周期目标', { exact: false })).toHaveValue('5')
})

test('refreshes habit progress from another window without losing keyboard focus', async ({ page, context }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    await newHabit(page, '散步', 'week', 'times', '3')
    const other = await context.newPage()
    await other.goto('/')
    await other.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    const title = other.getByRole('button', { name: '散步', exact: true })
    const progress = other.getByRole('progressbar')
    await expect(progress).toHaveAttribute('aria-valuetext', '0 / 3 次')
    await title.focus()
    await page.getByRole('button', { name: '记 1 次：散步' }).press('Enter')
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await other.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(progress).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await expect(title).toBeFocused()
})

async function requestHabitDeletion(page: Page, title: string) {
    await page.getByRole('button', { name: title, exact: true }).press('Enter')
    const editor = page.getByRole('dialog', { name: '修改习惯', exact: true })
    await editor.getByRole('button', { name: '删除习惯', exact: true }).press('Enter')
    return page.getByRole('dialog', { name: '删除习惯', exact: true })
}

test('confirms deletion in the habit editor and restores focus in a narrow window', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    const view = page.getByRole('radio', { name: '习惯', exact: true })
    await view.press('Space')
    const create = page.getByRole('button', { name: '新增习惯', exact: true }).first()
    await create.press('Enter')
    const newDialog = page.getByRole('dialog', { name: '新增习惯' })
    await expect(newDialog.getByRole('button', { name: '删除习惯' })).toHaveCount(0)
    await newDialog.getByRole('button', { name: '取消', exact: true }).press('Enter')
    await newHabit(page, '阅读', 'day', 'minutes', '20')
    await newHabit(page, '晨跑', 'week', 'times', '3')
    await page.getByRole('button', { name: '记 1 次：晨跑' }).press('Enter')
    const run = page.getByRole('article', { name: '晨跑' })
    await expect(run.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')

    const confirmation = await requestHabitDeletion(page, '晨跑')
    const editor = page.getByRole('dialog', { name: '修改习惯' })
    const cancel = confirmation.getByRole('button', { name: '取消', exact: true })
    await expect(cancel).toBeFocused()
    await expect(confirmation).toContainText('全部打卡记录将一并删除')
    await cancel.press('Enter')
    const remove = editor.getByRole('button', { name: '删除习惯', exact: true })
    await expect(remove).toBeFocused()
    await editor.getByLabel('习惯名称').clear() // Deletion must not require a valid unsaved draft.
    await remove.press('Enter')
    await expect(confirmation).toContainText('「晨跑」')
    await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
    await expect(editor).toBeHidden()
    await expect(run).toHaveCount(0)
    await expect(page.getByRole('button', { name: '阅读', exact: true })).toBeFocused()
    await expect(page.getByRole('button', { name: '关闭提示：已删除习惯' })).toBeVisible()

    await page.reload()
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await page.getByRole('radio', { name: '今天', exact: true }).press('Space')
    await expect(run).toHaveCount(0)
    await expect(page.getByRole('article', { name: '阅读' })).toBeVisible()
    await page.getByRole('radio', { name: '未来 7 天', exact: true }).press('Space')
    await expect(run).toHaveCount(0)
    await expect(page.getByRole('article', { name: '阅读' })).toBeVisible()
    await view.press('Space')
    await requestHabitDeletion(page, '阅读')
    await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
    await expect(page.getByText('暂无习惯', { exact: true })).toBeVisible()
    await expect(view).toBeFocused()
})

function habitServer() {
    const cloud: HabitDeltaBoard = { revision: 0, habits: [], positions: {} }
    const items = new Map<string, { revision: number; change: HabitCloudChange }>()
    async function respond(
        route: Route,
        options: {
            beforeWrite?: (revision: number) => Promise<boolean>
            loseReceipt?: (revision: number) => boolean
        } = {},
    ) {
        if (route.request().method() === 'GET') {
            const since = new URL(route.request().url()).searchParams.get('since')
            const changes = [...items.values()]
                .filter((item) => item.revision > Number(since))
                .map((item) => item.change)
            return route.fulfill({
                json: { status: 'ready', reset: since === null, revision: cloud.revision, changes, nextOffset: null },
            })
        }
        const { revision, changes } = route.request().postDataJSON() as {
            revision: number
            changes: HabitCloudChange[]
        }
        if (options.beforeWrite && !(await options.beforeWrite(revision))) return route.abort('connectionreset')
        if (revision !== cloud.revision)
            return route.fulfill({ json: { status: 'conflict', revision: cloud.revision } })
        Object.assign(cloud, applyHabitDelta(cloud, changes, revision + 1))
        for (const change of changes) {
            if (change.type === 'goal' && !change.value) {
                for (const [key, item] of items) {
                    if (item.change.habitId === change.habitId) items.delete(key)
                }
            }
            const key = change.type === 'goal' ? change.habitId : `${change.habitId}/${change.recordId}`
            items.set(key, { revision: cloud.revision, change })
        }
        if (options.loseReceipt?.(revision)) return route.abort('connectionreset')
        return route.fulfill({ json: { status: 'saved', revision: cloud.revision } })
    }
    return { cloud, respond }
}

async function signInForHabits(page: Page, user = 'reader') {
    await page.getByRole('button', { name: '账号登录', exact: true }).press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Aye App', exact: true })
    await dialog.getByLabel('用户名').fill(user)
    await dialog.getByLabel('密码').fill('test-password')
    await dialog.getByRole('button', { name: '登录工作台' }).press('Enter')
    await expect(dialog).toBeHidden()
}

test('keeps editing the account habits after sign-out and uploads them on the next sign-in', async ({ page }) => {
    const { cloud, respond } = habitServer()
    let habitRequests = 0
    let expired = false
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'reader', username: 'reader', nickname: '读者', role: 'member' },
            },
        }),
    )
    await page.route('**/api/v1/logout', (route) => route.fulfill({ json: { ok: true } }))
    await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
    await page.route('**/api/v1/habits/changes*', (route) => {
        habitRequests++
        if (expired) return route.fulfill({ status: 401, json: { code: 'session_expired' } })
        return respond(route)
    })
    const openHabits = async () => {
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    }
    const card = page.getByRole('article', { name: '骑车', exact: true })
    const progress = card.getByRole('progressbar')
    const record = card.getByRole('button', { name: '记 1 次：骑车' })

    await page.goto('/')
    await openHabits()
    await newHabit(page, '访客习惯', 'week', 'times', '3')
    await signInForHabits(page)
    await expect(page.getByRole('article', { name: '访客习惯' })).toBeHidden()
    await newHabit(page, '骑车', 'week', 'times', '3')
    await expect.poll(() => cloud.habits.map((habit) => habit.title)).toEqual(['骑车'])
    await expect(page.locator('.workspace-sync-content')).toHaveText('已同步')

    await page.getByRole('button', { name: '我的账号：读者' }).press('Enter')
    await page.getByRole('button', { name: '退出登录' }).press('Enter')
    await expect(
        page.getByRole('region', { name: '账号', exact: true }).getByText('未登录', { exact: true }),
    ).toBeVisible()
    const requestsAtSignOut = habitRequests
    await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
    await openHabits()
    await expect(progress).toHaveAttribute('aria-valuetext', '0 / 3 次')
    await record.press('Enter')
    await expect(progress).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await page.reload()
    await openHabits()
    await expect(progress).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await expect(page.getByRole('article', { name: '访客习惯' })).toBeHidden()
    expect(habitRequests).toBe(requestsAtSignOut)
    expect(cloud.habits[0].records).toHaveLength(0)

    await signInForHabits(page)
    await expect.poll(() => cloud.habits[0]?.records.length).toBe(1)
    await expect(progress).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await expect(page.locator('.workspace-sync-content')).toHaveText('已同步')

    expired = true
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByRole('button', { name: '账号登录', exact: true })).toBeVisible()
    await expect(progress).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await record.press('Enter')
    await expect(progress).toHaveAttribute('aria-valuetext', '2 / 3 次')
    expect(cloud.habits[0].records).toHaveLength(1)
    expired = false
    await signInForHabits(page)
    await expect.poll(() => cloud.habits[0]?.records.length).toBe(2)
})

test('imports habits and syncs check-ins and deletions across devices after reconnect', async ({ page, browser }) => {
    const { cloud, respond } = habitServer()
    let offline = false
    const configure = async (client: Page, canDisconnect = false) => {
        await client.setViewportSize(minimumViewport)
        await client.emulateMedia({ reducedMotion: 'reduce' })
        await client.route('**/api/v1/login', (route) =>
            route.fulfill({
                json: {
                    token: 'a'.repeat(43),
                    user: { id: 'reader', username: 'reader', nickname: '读者', role: 'member' },
                },
            }),
        )
        await client.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
        await client.route('**/api/v1/habits/changes*', (route) => {
            if (canDisconnect && offline) return route.abort('internetdisconnected')
            return respond(route)
        })
        await client.goto('/')
    }
    const openHabits = async (client: Page) => {
        await client.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await client.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    }
    const other = await browser.newPage()
    try {
        await configure(page, true)
        await openHabits(page)
        await newHabit(page, '骑车', 'week', 'times', '3')
        const record = (client: Page) => client.getByRole('button', { name: '记 1 次：骑车' })
        const progress = (client: Page) => client.getByRole('article', { name: '骑车' }).getByRole('progressbar')
        await record(page).press('Enter')
        await expect(progress(page)).toHaveAttribute('aria-valuetext', '1 / 3 次')
        await page.reload()
        await signInForHabits(page)
        await openHabits(page)
        const syncStatus = page.locator('.workspace-sync-content')
        await expect(page.locator('.workspace-sync').getByRole('status')).toHaveText('')
        const importButton = page.getByRole('button', { name: '迁入本机习惯', exact: true })
        await expect(importButton).toHaveCount(0)
        await page.getByRole('button', { name: '设置', exact: true }).press('Enter')
        await page
            .getByRole('navigation', { name: '设置二级导航' })
            .getByRole('button', { name: '账号', exact: true })
            .press('Enter')
        const syncSettings = page.getByRole('region', { name: '数据同步', exact: true })
        await expect(syncSettings.getByRole('listitem').filter({ hasText: '清单与习惯' })).toContainText('已同步')
        await expect(syncSettings.getByText('本机有 1 个未归入账号的习惯。')).toBeVisible()
        await expect(importButton).toBeVisible()
        expect(cloud.habits).toHaveLength(0)
        await importButton.press('Enter')
        await page
            .getByRole('dialog', { name: '迁入本机习惯' })
            .getByRole('button', { name: '迁入习惯' })
            .press('Enter')
        await expect.poll(() => cloud.habits[0]?.records.length).toBe(1)
        await expect(importButton).toHaveCount(0)
        await expect(page.getByRole('heading', { name: '数据同步', exact: true })).toBeFocused()
        await page.getByRole('button', { name: '工作台', exact: true }).press('Enter')
        await openHabits(page)

        await configure(other)
        await signInForHabits(other)
        await openHabits(other)
        await expect(progress(other)).toHaveAttribute('aria-valuetext', '1 / 3 次')
        offline = true
        await record(page).press('Enter')
        await expect(progress(page)).toHaveAttribute('aria-valuetext', '2 / 3 次')
        await expect(syncStatus).toHaveText('习惯未同步')
        expect(cloud.habits[0].records).toHaveLength(1)
        await record(other).press('Enter')
        await expect.poll(() => cloud.habits[0].records.length).toBe(2)

        offline = false
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect(progress(page)).toHaveAttribute('aria-valuetext', '3 / 3 次')
        await expect(syncStatus).toHaveText('已同步')
        expect(new Set(cloud.habits[0].records.map((record) => record.id)).size).toBe(3)
        await other.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(progress(other)).toHaveAttribute('aria-valuetext', '3 / 3 次')

        await other.getByRole('article', { name: '骑车' }).locator('summary').press('Enter')
        await other
            .getByRole('button', { name: /^移除记录：/ })
            .first()
            .press('Enter')
        await expect.poll(() => cloud.habits[0].records.length).toBe(2)
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(progress(page)).toHaveAttribute('aria-valuetext', '2 / 3 次')
        await page.reload()
        await signInForHabits(page)
        await openHabits(page)
        await expect(progress(page)).toHaveAttribute('aria-valuetext', '2 / 3 次')

        await newHabit(other, '散步', 'day', 'times', '2')
        await expect.poll(() => cloud.habits.map((habit) => habit.title)).toEqual(['骑车', '散步'])
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        const card = (client: Page, name: string) => client.getByRole('article', { name, exact: true })
        await expect(card(page, '散步')).toBeVisible()
        offline = true
        // This device deletes 骑车 and edits 散步; the online device does the opposite.
        const removeBike = await requestHabitDeletion(page, '骑车')
        await removeBike.getByRole('button', { name: '确认删除' }).press('Enter')
        await expect(card(page, '骑车')).toHaveCount(0)
        await page.getByRole('button', { name: '记 1 次：散步' }).press('Enter')
        await expect(card(page, '散步').getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 2 次')
        await record(other).press('Enter')
        await expect.poll(() => cloud.habits[0]?.records.length).toBe(3)
        const removeWalk = await requestHabitDeletion(other, '散步')
        await removeWalk.getByRole('button', { name: '确认删除' }).press('Enter')
        await expect.poll(() => cloud.habits.map((habit) => habit.title)).toEqual(['骑车'])

        offline = false
        await page.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect.poll(() => cloud.habits).toEqual([])
        await expect(card(page, '散步')).toHaveCount(0)
        await other.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(card(other, '骑车')).toHaveCount(0)
        await page.reload()
        await signInForHabits(page)
        await openHabits(page)
        await expect(page.getByText('暂无习惯', { exact: true })).toBeVisible()
    } finally {
        await other.close()
    }
})

test('a deleted habit stays deleted after reload when its creation receipt was lost', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { cloud, respond } = habitServer()
    let offline = false
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'reader', username: 'reader', nickname: '读者', role: 'member' },
            },
        }),
    )
    await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
    await page.route('**/api/v1/habits/changes*', (route) => {
        if (offline) return route.abort('internetdisconnected')
        return respond(route, {
            loseReceipt: (revision) => {
                offline = revision === 0
                return offline
            },
        })
    })
    const openHabits = async () => {
        await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    }
    await page.goto('/')
    await signInForHabits(page)
    await openHabits()
    await newHabit(page, '登山', 'week', 'times', '2')
    await expect.poll(() => cloud.habits.map((habit) => habit.title)).toEqual(['登山'])
    await expect(page.getByRole('button', { name: /习惯未同步/ })).toBeVisible()
    const confirmation = await requestHabitDeletion(page, '登山')
    await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
    await expect(page.getByText('暂无习惯', { exact: true })).toBeVisible()

    // Recreate the signed-in client from IndexedDB; the deletion must not depend on in-memory state.
    await page.reload()
    await signInForHabits(page)
    await openHabits()
    await expect(page.getByText('暂无习惯', { exact: true })).toBeVisible()
    offline = false
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => cloud).toMatchObject({ revision: 2, habits: [] })
    await expect(page.getByRole('button', { name: /习惯未同步/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '登山', exact: true })).toHaveCount(0)
})

test('does not clear a deletion while another window can still commit an older habit snapshot', async ({
    page,
    context,
}) => {
    const { cloud, respond } = habitServer()
    let release!: () => void
    const delayedWrite = new Promise<void>((resolve) => {
        release = resolve
    })
    let firstWriteStarted = false
    await context.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'reader', username: 'reader', nickname: '读者', role: 'member' },
            },
        }),
    )
    await context.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
    await context.route('**/api/v1/habits/changes*', (route) =>
        respond(route, {
            beforeWrite: async (revision) => {
                if (revision !== 0) return true
                if (firstWriteStarted) return false
                firstWriteStarted = true
                await delayedWrite
                return true
            },
            loseReceipt: (revision) => revision === 0,
        }),
    )
    const openHabits = async (client: Page) => {
        await client.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
        await client.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    }
    const other = await context.newPage()
    try {
        await Promise.all([page.goto('/'), other.goto('/')])
        await Promise.all([signInForHabits(page), signInForHabits(other)])
        await Promise.all([openHabits(page), openHabits(other)])
        await newHabit(page, '拉伸', 'day', 'times', '1')
        await expect.poll(() => firstWriteStarted).toBe(true)
        // Delay the write until the second window observes cloud revision 0 after deleting locally.
        await other.evaluate(() => window.dispatchEvent(new Event('focus')))
        const confirmation = await requestHabitDeletion(other, '拉伸')
        const checked = other.waitForResponse(
            (response) =>
                new URL(response.url()).pathname === '/api/v1/habits/changes' && response.request().method() === 'GET',
        )
        await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
        await checked
        await expect(other.getByText('暂无习惯', { exact: true })).toBeVisible()
        await expect(other.locator('.workspace-sync').getByRole('status')).not.toHaveText(/同步中|习惯未同步/)
        expect(cloud.revision).toBe(0)
        release()
        await expect.poll(() => cloud.revision).toBe(1)
        await other.evaluate(() => window.dispatchEvent(new Event('online')))
        await expect.poll(() => cloud).toMatchObject({ revision: 2, habits: [] })
        await expect(other.getByRole('button', { name: '拉伸', exact: true })).toHaveCount(0)
    } finally {
        release()
        await other.close()
    }
})

test('habit delta pages retry as one revision and lost check-in receipts do not duplicate or restore records', async ({
    page,
}) => {
    const goalId = '00000000-0000-4000-8000-000000000010'
    const goal: HabitCloudChange = {
        type: 'goal',
        habitId: goalId,
        value: { title: '增量习惯', period: 'day', unit: 'times', target: 2, paused: false, position: 0 },
    }
    const prior: HabitCloudChange[] = Array.from({ length: 201 }, (_, i) => ({
        type: 'record',
        habitId: goalId,
        recordId: `00000000-0000-4000-8001-${String(i).padStart(12, '0')}`,
        value: { date: '2026-01-01', amount: 1 },
    }))
    const writes: HabitCloudChange[][] = []
    const reads: URLSearchParams[] = []
    const indexed = new Map<string, { revision: number; change: HabitCloudChange }>([
        ['goal', { revision: 1, change: goal }],
        ...prior.map(
            (change) => [change.type === 'record' ? change.recordId : 'goal', { revision: 1, change }] as const,
        ),
    ])
    let revision = 1
    let legacyCalls = 0
    let changedDuringFirstPage = false
    let loseReceipt = true
    await page.clock.setFixedTime(new Date(2026, 11, 8, 12))
    await page.setViewportSize(minimumViewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/api/v1/login', (route) =>
        route.fulfill({
            json: {
                token: 'a'.repeat(43),
                user: { id: 'reader', username: 'reader', nickname: '读者', role: 'member' },
            },
        }),
    )
    await page.route('**/api/v1/project-todos', (route) => route.fulfill({ json: { revision: 0, projects: [] } }))
    await page.route('**/api/v1/habits', (route) => {
        legacyCalls++
        return route.abort('failed')
    })
    await page.route('**/api/v1/habits/changes*', async (route) => {
        if (route.request().method() === 'POST') {
            const input = route.request().postDataJSON() as { revision: number; changes: HabitCloudChange[] }
            if (input.revision !== revision) return route.fulfill({ json: { status: 'conflict', revision } })
            revision++
            writes.push(input.changes)
            for (const change of input.changes)
                indexed.set(change.type === 'goal' ? 'goal' : change.recordId, { revision, change })
            if (loseReceipt) {
                loseReceipt = false
                return route.abort('failed')
            }
            return route.fulfill({ json: { status: 'saved', revision } })
        }
        const query = new URL(route.request().url()).searchParams
        reads.push(query)
        const offset = Number(query.get('offset') ?? '0')
        if (offset && !changedDuringFirstPage) {
            changedDuringFirstPage = true
            revision++
            const oldest = prior[0]
            if (oldest.type === 'record') indexed.set(oldest.recordId, { revision, change: { ...oldest, value: null } })
            return route.fulfill({ json: { status: 'conflict' } })
        }
        const items = [...indexed.values()].filter((entry) => entry.revision > Number(query.get('since') ?? '0'))
        return route.fulfill({
            json: {
                status: 'ready',
                revision,
                reset: !query.has('since'),
                changes: items.slice(offset, offset + 200).map((entry) => entry.change),
                nextOffset: items.length > offset + 200 ? offset + 200 : null,
            },
        })
    })
    await page.goto('/')
    await signInForHabits(page)
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    const card = page.getByRole('article', { name: '增量习惯', exact: true })
    await expect(card.locator('summary')).toContainText('记录 · 200')
    expect(reads.some((query) => query.get('through') === '1' && query.get('offset') === '200')).toBe(true)
    expect(reads.some((query) => query.get('through') === '2' && query.get('offset') === '200')).toBe(true)
    await card.locator('summary').press('Enter')
    await expect(card.locator('li')).toHaveCount(30)
    await card.getByRole('button', { name: '查看更多记录：增量习惯' }).press('Enter')
    await expect(card.locator('li')).toHaveCount(60)
    const nextRecord = card.locator('li').nth(30).getByRole('button')
    await expect(nextRecord).toBeFocused()
    await expect(nextRecord).toBeInViewport()
    await card.getByRole('button', { name: '记 1 次：增量习惯' }).press('Enter')
    await expect.poll(() => writes.length).toBe(1)
    expect(writes[0]).toEqual([expect.objectContaining({ type: 'record', value: { date: '2026-12-08', amount: 1 } })])
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 2 次')
    await card.getByRole('button', { name: '移除记录：2026-12-08，1 次' }).press('Enter')
    await expect.poll(() => writes.length).toBe(2)
    expect(writes[1]).toEqual([{ ...writes[0][0], value: null }])
    await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 / 2 次')
    expect(reads.some((query) => query.get('since') === '2')).toBe(true)
    expect(legacyCalls).toBe(0)
})

test('the habit editor shares the task dialog layout', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByRole('button', { name: '待办清单', exact: true }).press('Enter')
    await page.getByRole('radio', { name: '习惯', exact: true }).press('Space')
    await page.getByRole('button', { name: '新增习惯', exact: true }).first().press('Enter')
    const dialog = page.getByRole('dialog', { name: '新增习惯' })
    const name = dialog.getByLabel('习惯名称')
    await expect(name).toBeFocused()
    // 不再有「更多设置」：每日提醒与周期目标同一行、各占一半。
    await expect(dialog.locator('.habit-more')).toHaveCount(0)
    const reminder = dialog.getByLabel('每日提醒', { exact: true })
    await expect(reminder).toBeVisible()
    const halves = await dialog.evaluate((el) => {
        const boxes = ['.habit-field-pair:last-of-type > .zj-field', '.reminder-field'].map((selector) =>
            el.querySelector(selector)!.getBoundingClientRect(),
        )
        const row = el.querySelector('.habit-field-pair:last-of-type')!.getBoundingClientRect()
        // 时间输入框和取消按钮同一行：比较两者的垂直中心。
        const [time, clear] = ['.reminder-time', '.reminder-clear'].map((selector) =>
            el.querySelector(selector)!.getBoundingClientRect(),
        )
        return {
            widths: boxes.map((box) => box.width),
            tops: boxes.map((box) => box.top),
            right: boxes[1].right,
            row,
            centers: Math.abs(time.top + time.height / 2 - (clear.top + clear.height / 2)),
        }
    })
    expect(Math.abs(halves.widths[0] - halves.widths[1])).toBeLessThan(1)
    expect(Math.abs(halves.tops[0] - halves.tops[1])).toBeLessThan(1)
    expect(halves.centers).toBeLessThan(1)
    // 提醒（时间加取消按钮）在这一行的右半边内，不换行、不越界。
    expect(halves.right).toBeLessThanOrEqual(halves.row.x + halves.row.width)
    // 名称与待办标题一样固定两行、不可拖动，回车换行而不是保存。
    const title = await name.evaluate((el: HTMLTextAreaElement) => ({
        rows: el.rows,
        resize: getComputedStyle(el).resize,
    }))
    expect(title.rows).toBe(2)
    expect(title.resize).toBe('none')
    await name.fill('早读')
    await name.press('Enter')
    await expect(dialog).toBeVisible()
    await name.fill('早读')
    // 表单左右多留边距且对称；取消和保存在弹窗底部。
    const insets = await dialog.evaluate((el) => {
        const body = el.querySelector('.zj-dialog-body')!
        const field = el.querySelector('.habit-form > .zj-field')!.getBoundingClientRect()
        const box = body.getBoundingClientRect()
        return { left: field.left - box.left, right: box.right - field.right }
    })
    expect(Math.abs(insets.left - insets.right)).toBeLessThan(1)
    expect(insets.left).toBeGreaterThan(16)
    const save = dialog.getByRole('button', { name: '保存', exact: true })
    const formBox = (await dialog.locator('.habit-form').boundingBox())!
    expect((await save.boundingBox())!.y).toBeGreaterThan(formBox.y + formBox.height)
    // 名称只有空白时不能保存。
    await name.fill('  \n ')
    await expect(save).toBeDisabled()
    await name.fill('早读')
    await reminder.fill('21:00')
    await dialog.getByLabel('周期目标', { exact: false }).fill('1')
    // Ctrl+回车保存，与待办弹窗一致。
    await name.press('Control+Enter')
    await expect(dialog).toBeHidden()
    // 再次打开时提醒保留，标题是「修改习惯」，暂停直接可见。
    await page.locator('.habit-title').filter({ hasText: '早读' }).click()
    const editor = page.getByRole('dialog', { name: '修改习惯' })
    await expect(editor.getByLabel('每日提醒', { exact: true })).toHaveValue('21:00')
    await expect(editor.getByLabel('暂停', { exact: true })).not.toBeChecked()
    await expect(editor.getByLabel('周期', { exact: true })).toHaveCount(0)
    await expect(editor.getByRole('button', { name: '删除习惯', exact: true })).toBeVisible()
    await editor.getByRole('button', { name: '取消', exact: true }).press('Enter')
    await expect(editor).toBeHidden()
})
