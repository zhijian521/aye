import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'
import type { Page, Route } from '@playwright/test'
import type { HabitCloudChange } from '../../app/src/contracts/habits'
import { applyHabitDelta, type HabitDeltaBoard } from '../../app/src/features/project-todos/habits/habit-delta'

async function newHabit(page: Page, title: string, period: string, unit: string, target: string) {
    const trigger = page.getByRole('button', { name: '新建计划', exact: true }).first()
    await expect(trigger).toBeEnabled()
    await trigger.press('Enter')
    const dialog = page.getByRole('dialog', { name: '新建计划' })
    const name = dialog.getByLabel('计划名称')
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
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')

    const manager = page.locator('.plans-page')
    await expect(manager.locator('.empty-state .empty-title')).toHaveText('暂无计划')
    const firstPlan = manager.getByRole('button', { name: '创建第一个计划' })
    await firstPlan.press('Enter')
    await expect(page.getByLabel('计划名称')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(firstPlan).toBeFocused()
    await expect(page.getByRole('button', { name: '新建计划', exact: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: '新增习惯' })).toHaveCount(0)
    await expect(manager.getByRole('heading', { name: '周期目标', exact: true })).toHaveCount(0)
    await expect(manager.getByText('仅本机保存', { exact: true })).toHaveCount(0)

    await newHabit(page, '锻炼', 'week', 'times', '3')
    await newHabit(page, '学习', 'day', 'minutes', '20')
    await newHabit(page, '游泳', 'month', 'times', '2')
    const exercise = page.getByRole('article', { name: '锻炼', exact: true })
    const study = page.getByRole('article', { name: '学习', exact: true })
    const swim = page.getByRole('article', { name: '游泳', exact: true })
    await expect(swim.getByText('每月 2 次')).toBeVisible()
    await page.setViewportSize(minimumViewport)
    await selectPlan(page, '锻炼')
    await expect(exercise.getByText('每周 3 次')).toBeVisible()
    const recordOnce = exercise.getByRole('button', { name: '记 1 次：锻炼' })
    const activity = exercise.getByRole('button', { name: '燃脂' })
    for (const count of [1, 2, 3]) {
        await expect(activity).toHaveAttribute('aria-pressed', 'false')
        if (count !== 2) await activity.click()
        else await exercise.getByLabel('打卡感想').fill('今天在外面走了一圈')
        await recordOnce.press('Enter')
        await expect(exercise.getByRole('progressbar')).toHaveAttribute('aria-valuetext', `${count} / 3 次`)
    }
    await expect(page.getByRole('button', { name: '关闭提示：锻炼 · 已记 1 次' }).last()).toBeVisible()
    await expect(recordOnce).toBeFocused()
    const achieved = exercise.locator('header').getByText('已达标', { exact: true })
    await expect(achieved).toBeVisible()
    await expect(achieved).toHaveClass(/\bis-success\b/)
    await expect(page.locator('.plan-banner dd')).toHaveText(['1 天', '3 次', '3 / 3 次'])
    await expect(exercise.locator('.log-name')).toHaveText(['燃脂', '', '燃脂'])
    await expect(exercise.locator('li').nth(1).locator('.reflection-text')).toHaveText('今天在外面走了一圈')
    await selectPlan(page, '游泳')
    await swim.getByRole('button', { name: '记 1 次：游泳' }).press('Enter')
    await expect(swim.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 2 次')

    await selectPlan(page, '学习')
    await expect(study.getByText('每天 20 分钟')).toBeVisible()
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
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
    await selectPlan(page, '学习')

    await expect(study.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '20 / 20 分钟')
    await selectPlan(page, '锻炼')
    await expect(exercise.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '3 / 3 次')

    await page.clock.setFixedTime(new Date(2026, 11, 7, 12)) // Monday
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(exercise.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 / 3 次')
    await expect(achieved).toHaveCount(0)
    await selectPlan(page, '游泳')
    await expect(swim.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 2 次')
    await selectPlan(page, '学习')
    await expect(study.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 / 20 分钟')
    const history = study.locator('details')
    const studyHistory = history.locator('summary')
    const remove = study.getByRole('button', { name: '移除记录：2026-12-06，9 分钟' })
    await expect(history).toHaveClass(/\bzj-disclosure\b/)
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
    await selectPlan(page, '游泳')
    await expect(swim.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '0 / 2 次')

    await expect(swim.locator('time')).toHaveText('2026-12-06')

    const edit = page.getByRole('button', { name: '编辑计划' })
    await edit.press('Enter')
    const editor = page.getByRole('dialog', { name: '编辑计划' })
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

async function selectPlan(page: Page, title: string) {
    await page.getByRole('button', { name: '查看计划 · ' + title, exact: true }).click()
}
test('each plan gets one note and a scrollable keyboard switch, with independent activities', async ({ page }) => {
    await page.setViewportSize(minimumViewport)
    await page.goto('/')
    await page.getByRole('button', { name: '习惯计划', exact: true }).click()
    await expect(page.getByRole('radio', { name: /全部计划|未来 7 天|今天/ })).toHaveCount(0)
    for (let i = 1; i <= 7; i++) await newHabit(page, '英语学习训练项目 ' + i, 'week', 'times', '3')
    const tabs = page.getByRole('group', { name: '切换计划' })
    await expect(tabs.getByRole('button')).toHaveCount(7)
    await expect.poll(() => tabs.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
    await tabs.getByRole('button').last().press('Home')
    await expect(tabs.getByRole('button').first()).toBeFocused()
    await tabs.getByRole('button').first().press('ArrowRight')
    await expect(page.locator('.reading')).toContainText('英语学习训练项目 2')
    await expect(page.locator('.reading')).toContainText('每周 3 次')
    await page.getByRole('button', { name: '编辑计划' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('活动选项').fill('复习、听力,听力')
    await form.getByRole('button', { name: '保存', exact: true }).click()
    await expect(form).toBeHidden()
    await expect(page.getByRole('button', { name: '听力', exact: true })).toBeVisible()
    const draft = page.getByLabel('打卡感想')
    await expect(draft).toHaveAttribute('rows', '2')
    await draft.fill('想法一\n<em>原文</em>')
    await expect(draft).toHaveValue('想法一\n<em>原文</em>')
    await selectPlan(page, '英语学习训练项目 1')
    await expect(draft).toHaveValue('')
    await selectPlan(page, '英语学习训练项目 2')
    await expect(draft).toHaveValue('想法一\n<em>原文</em>')
    await page.getByRole('button', { name: '听力', exact: true }).click()
    await page.getByRole('button', { name: /记 1 次：/ }).click()
    await expect(page.locator('.log-name')).toHaveText('听力')
    await expect(page.getByRole('button', { name: '听力', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: '编辑计划' }).click()
    await form.getByLabel('活动选项').fill('复习、朗读')
    await form.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByRole('button', { name: '听力', exact: true })).toHaveCount(0)
    await expect(page.locator('.log-name')).toHaveText('听力')
    await page.reload()
    await page.getByRole('button', { name: '习惯计划', exact: true }).click()
    await selectPlan(page, '英语学习训练项目 2')
    await expect(page.locator('.reflection-text')).toHaveText('想法一\n<em>原文</em>')
    await expect(page.locator('.plan-banner li .value').last()).toHaveText('1')
    await tabs.getByRole('button').last().click()
    await page.getByRole('button', { name: '打开原文' }).click()
    await expect(page.locator('.tree-row').filter({ hasText: '英语学习训练项目 7' })).toHaveCount(1)
    await page.getByRole('button', { name: '习惯计划', exact: true }).first().click()
    const restored = tabs.getByRole('button').last()
    await expect(restored).toHaveAttribute('aria-pressed', 'true')
    await expect(restored).toBeInViewport({ ratio: 0.95 })
    await expect(page.locator('.reading')).toContainText('英语学习训练项目 7')
})
test('merges independent habit edits and reports conflicts from another window', async ({ page, context }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')

    await newHabit(page, '每周锻炼', 'week', 'times', '3')
    const other = await context.newPage()
    await other.goto('/')
    await other.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
    const edit = async (window: Page, title: string) => {
        await expect(window.getByRole('article', { name: title, exact: true })).toBeVisible()
        await window.getByRole('button', { name: '编辑计划', exact: true }).press('Enter')
        return window.getByRole('dialog', { name: '编辑计划' })
    }
    const primary = await edit(page, '每周锻炼')
    const secondary = await edit(other, '每周锻炼')
    const target = secondary.getByLabel('周期目标', { exact: false })
    await primary.getByLabel('计划名称').fill('每周力量训练')
    await primary.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(primary).toBeHidden()
    await page.getByRole('button', { name: '记 1 次：每周力量训练' }).press('Enter')
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')
    await target.fill('5')
    await target.press('Enter')
    await expect(secondary).toBeHidden()
    await expect(other.getByRole('button', { name: '编辑计划', exact: true })).toBeFocused()
    await expect(other.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 5 次')

    await edit(page, '每周力量训练')
    await edit(other, '每周力量训练')
    await secondary.getByLabel('计划名称').fill('健身计划')
    await secondary.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(secondary).toBeHidden()
    await primary.getByLabel('计划名称').fill('我的训练')
    await primary.getByRole('button', { name: '保存', exact: true }).press('Enter')
    await expect(primary.getByRole('alert')).toContainText('另一窗口')
    await expect(primary.getByLabel('计划名称')).toHaveValue('我的训练')
    await primary.getByRole('button', { name: '取消', exact: true }).press('Enter')
    await expect(primary).toBeHidden()
    await edit(page, '健身计划')
    await expect(primary.getByLabel('计划名称')).toHaveValue('健身计划')
    await expect(primary.getByLabel('周期目标', { exact: false })).toHaveValue('5')
})

test('refreshes habit progress from another window without losing keyboard focus', async ({ page, context }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')

    await newHabit(page, '散步', 'week', 'times', '3')
    const other = await context.newPage()
    await other.goto('/')
    await other.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
    const title = other.getByRole('button', { name: '查看计划 · 散步', exact: true })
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
    await selectPlan(page, title)
    await page.getByRole('button', { name: '编辑计划', exact: true }).press('Enter')
    const editor = page.getByRole('dialog', { name: '编辑计划', exact: true })
    await editor.getByRole('button', { name: '删除计划', exact: true }).press('Enter')
    return page.getByRole('dialog', { name: '删除计划', exact: true })
}

test('confirms deletion in the habit editor and restores focus in a narrow window', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')

    const create = page.getByRole('button', { name: '新建计划', exact: true }).first()
    await create.press('Enter')
    const newDialog = page.getByRole('dialog', { name: '新建计划' })
    await expect(newDialog.getByRole('button', { name: '删除计划' })).toHaveCount(0)
    await newDialog.getByRole('button', { name: '取消', exact: true }).press('Enter')
    await newHabit(page, '阅读', 'day', 'minutes', '20')
    await newHabit(page, '晨跑', 'week', 'times', '3')
    await page.getByRole('button', { name: '记 1 次：晨跑' }).press('Enter')
    const run = page.getByRole('article', { name: '晨跑' })
    await expect(run.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')

    const confirmation = await requestHabitDeletion(page, '晨跑')
    const editor = page.getByRole('dialog', { name: '编辑计划' })
    const cancel = confirmation.getByRole('button', { name: '取消', exact: true })
    await expect(cancel).toBeFocused()
    await expect(confirmation).toContainText('全部打卡记录将一并删除')
    await cancel.press('Enter')
    const remove = editor.getByRole('button', { name: '删除计划', exact: true })
    await expect(remove).toBeFocused()
    await editor.getByLabel('计划名称').clear() // Deletion must not require a valid unsaved draft.
    await remove.press('Enter')
    await expect(confirmation).toContainText('「晨跑」')
    await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
    await expect(editor).toBeHidden()
    await expect(run).toHaveCount(0)
    await expect(page.getByRole('button', { name: '查看计划 · 阅读', exact: true })).toBeFocused()
    await expect(page.getByRole('button', { name: '关闭提示：已删除计划' })).toBeVisible()

    await page.reload()
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')

    await expect(run).toHaveCount(0)
    await expect(page.getByRole('button', { name: '查看计划 · 晨跑' })).toHaveCount(0)
    await expect(page.getByRole('article', { name: '阅读' })).toBeVisible()

    await requestHabitDeletion(page, '阅读')
    await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
    await expect(page.getByText('暂无计划', { exact: true })).toBeVisible()
    await expect(create).toBeFocused()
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
        await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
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
        await client.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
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
        await page.getByLabel('打卡感想').fill('今天骑到河边。\n明天再来。')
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
        await expect(other.locator('.reflection-text')).toHaveText('今天骑到河边。\n明天再来。')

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
        await selectPlan(page, '散步')
        await expect(card(page, '散步')).toBeVisible()
        offline = true
        // This device deletes 骑车 and edits 散步; the online device does the opposite.
        const removeBike = await requestHabitDeletion(page, '骑车')
        await removeBike.getByRole('button', { name: '确认删除' }).press('Enter')
        await expect(card(page, '骑车')).toHaveCount(0)
        await page.getByRole('button', { name: '记 1 次：散步' }).press('Enter')
        await expect(card(page, '散步').getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 2 次')
        await selectPlan(other, '骑车')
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
        await expect(page.getByText('暂无计划', { exact: true })).toBeVisible()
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
        await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
    }
    await page.goto('/')
    await signInForHabits(page)
    await openHabits()
    await newHabit(page, '登山', 'week', 'times', '2')
    await expect.poll(() => cloud.habits.map((habit) => habit.title)).toEqual(['登山'])
    await expect(page.getByRole('button', { name: /习惯未同步/ })).toBeVisible()
    const confirmation = await requestHabitDeletion(page, '登山')
    await confirmation.getByRole('button', { name: '确认删除' }).press('Enter')
    await expect(page.getByText('暂无计划', { exact: true })).toBeVisible()

    // Recreate the signed-in client from IndexedDB; the deletion must not depend on in-memory state.
    await page.reload()
    await signInForHabits(page)
    await openHabits()
    await expect(page.getByText('暂无计划', { exact: true })).toBeVisible()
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
        await client.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')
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
        await expect(other.getByText('暂无计划', { exact: true })).toBeVisible()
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
        value: {
            title: '增量习惯',
            period: 'day',
            unit: 'times',
            target: 2,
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
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')

    const card = page.getByRole('article', { name: '增量习惯', exact: true })
    await expect(card.locator('summary')).toContainText('记录 · 200')
    expect(reads.some((query) => query.get('through') === '1' && query.get('offset') === '200')).toBe(true)
    expect(reads.some((query) => query.get('through') === '2' && query.get('offset') === '200')).toBe(true)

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
    await page.getByRole('button', { name: '习惯计划', exact: true }).press('Enter')

    await page.getByRole('button', { name: '新建计划', exact: true }).first().press('Enter')
    const dialog = page.getByRole('dialog', { name: '新建计划' })
    const name = dialog.getByLabel('计划名称')
    await expect(name).toBeFocused()
    const reminder = dialog.getByLabel('提醒时间', { exact: true })
    await expect(reminder).toBeVisible()
    await expect(dialog.getByLabel('主要习惯')).toHaveCount(0)
    const date = dialog.getByLabel('开始日期', { exact: true })
    const [a, b] = await Promise.all([date.boundingBox(), reminder.boundingBox()])
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(8)
    expect(a!.x + a!.width).toBeLessThan(b!.x)
    await expect(dialog.locator('.days button[aria-pressed="true"]')).toHaveCount(7)
    // 表单左右多留边距且对称；取消和保存在弹窗底部。
    const insets = await dialog.evaluate((el) => {
        const body = el.querySelector('.zj-dialog-body')!
        const field = el.querySelector('.plan-form > .wide:first-child')!.getBoundingClientRect()
        const box = body.getBoundingClientRect()
        return { left: field.left - box.left, right: box.right - field.right }
    })
    expect(Math.abs(insets.left - insets.right)).toBeLessThan(1)
    expect(insets.left).toBeGreaterThan(16)
    const save = dialog.getByRole('button', { name: '保存', exact: true })
    const formBox = (await dialog.locator('.plan-form').boundingBox())!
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
    // 再次打开时提醒保留，标题是「编辑计划」，暂停直接可见。
    await page.getByRole('button', { name: '编辑计划' }).click()
    const editor = page.getByRole('dialog', { name: '编辑计划' })
    await expect(editor.getByLabel('提醒时间', { exact: true })).toHaveValue('21:00')
    await expect(editor.getByLabel('暂停', { exact: true })).not.toBeChecked()
    await expect(editor.getByLabel('周期', { exact: true })).toBeDisabled()
    await expect(editor.getByRole('button', { name: '删除计划', exact: true })).toBeVisible()
    await editor.getByRole('button', { name: '取消', exact: true }).press('Enter')
    await expect(editor).toBeHidden()
})

test(
    'plan links a note section without tasks, survives reload and archives without deleting data',
    { tag: ['@habits', '@notes', '@calendar', '@reminders', '@shared.markdown'] },
    async ({ page }, info) => {
        await page.clock.setFixedTime(new Date(2026, 11, 26, 12))
        await page.goto('/')
        const button = (name: string) => page.getByRole('button', { name, exact: true })
        await button('待办清单').click()
        await button('新增待办').first().click()
        const title = page.getByLabel('任务标题')
        await title.fill('整理本周训练记录')
        await title.press('Control+Enter')
        await expect(button('整理本周训练记录')).toBeVisible()
        await button('笔记文档').click()
        await button('新增文档').first().click()
        const editor = page.locator('[contenteditable][aria-label="Markdown 正文"]')
        await editor.fill(
            '# 力量训练手册\n\n## 周六 · 全身训练\n\n今天练习三个动作。\n先看要点，再按自己的节奏完成。\n\n### 01　准备\n\n> **热身**\n\n- [ ] 铺好垫子，按计划热身。\n\n### 02　主训练\n\n深蹲、划船、推举，按训练表完成。\n\n### 03　记录\n\n记下本次重量和感受，供下周回顾。\n\n## 周日 · 放松\n\n户外散步\n\n### 周末回顾\n\n写下本周的进步和遇到的困难。\n\n### 下周计划\n\n安排训练和休息的时间。',
        )
        await editor.press('Control+s')
        if (await button('展开目录').isVisible()) await button('展开目录').click()
        await page.locator('.tree-row[aria-current="true"]').press('Shift+F10')
        await page.getByRole('menuitem', { name: '创建习惯计划' }).click()
        const form = page.getByRole('dialog')
        await form.getByLabel('计划名称').fill('八周力量训练')
        await form.getByLabel('持续周数').fill('8')
        await form.getByLabel('提醒时间', { exact: true }).fill('19:30')
        await page.screenshot({ path: info.outputPath('editor.png') })
        for (const name of ['周一', '周三', '周五', '周日']) await button(name).click()
        await form.getByText('日历定位章节').click()
        for (const day of ['周二', '周四', '周六'])
            await form.getByLabel(day, { exact: true }).selectOption({ label: '周六 · 全身训练' })
        await expect(form.getByText('关联待办')).toHaveCount(0)
        await button('保存').click()
        const reading = page.locator('.reading')
        await expect(reading).toContainText('主训练')
        const readingTop = () => reading.locator('.reader').evaluate((el) => el.scrollTop)
        expect(await readingTop()).toBe(0)
        await expect(reading.locator('.md-content h1')).not.toHaveCSS('background-image', 'none')
        await expect(reading.locator('.md-content p').first().locator('br')).toHaveCount(1)
        await expect(reading.locator('blockquote strong')).not.toHaveCSS('background-image', 'none')
        await expect(reading.getByRole('img', { name: '未完成' })).toHaveCount(1)
        await expect(button('查看全文')).toHaveCount(0)
        await expect(page.locator('.habit-card header')).toContainText('19:30')
        await expect(reading).toContainText('户外散步')
        await expect(button('当天章节')).toHaveCount(0)
        // WebView2 中局部 scrollbar-width: thin 会覆盖全局细条并恢复系统箭头。
        for (const selector of ['.shortcuts', '.reader', '.record-body']) {
            await expect(page.locator('.plans-page ' + selector)).toHaveCSS('scrollbar-width', 'auto')
        }
        await button('记 1 次：八周力量训练').click()
        await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')
        const linked = page.getByRole('checkbox', { name: '整理本周训练记录' })

        await expect(linked).toHaveCount(0)
        for (const size of [{ width: 1280, height: 900 }, { width: 1200, height: 760 }, minimumViewport]) {
            // 网页预览不自动收起侧栏，手动对齐桌面最小窗。
            if (size === minimumViewport) await button('收起侧栏').click()
            await page.setViewportSize(size)
            await expect(reading).toBeVisible()
            const panels = await page.locator('.plans-page .layout').evaluate((el) => {
                const [left, right] = [...el.children].map((node) => node.getBoundingClientRect())
                const [note, record] = [...el.querySelectorAll(':scope > * > header')].map((header) =>
                    header.getBoundingClientRect(),
                )
                return {
                    compact: note.bottom - left.top <= 46 && Math.abs(note.bottom - record.bottom) < 1,
                    left: left.x < right.x,
                    aligned: Math.abs(left.height - right.height) < 1,
                    full: Math.abs(left.height - el.clientHeight) < 1,
                }
            })
            expect(panels).toEqual({ compact: true, left: true, aligned: true, full: true })
            const reader = reading.locator('.reader')
            expect(await reader.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
            await reader.evaluate((el) => {
                el.scrollTop = el.scrollHeight
            })
            await expect.poll(() => reader.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
            expect(await page.locator('.record-body').evaluate((el) => el.scrollTop)).toBe(0)
            await reader.evaluate((el) => {
                el.scrollTop = 0
            })
            expect(
                await page
                    .locator('.plan-scroll')
                    .evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1),
            ).toBeTruthy()
            await page.screenshot({ path: info.outputPath('detail-' + size.width + '.png') })
        }
        await page.setViewportSize({ width: 1280, height: 900 })
        await button('展开侧栏').click()
        await expect(button('收起侧栏')).toHaveAttribute('aria-expanded', 'true')
        await page.evaluate(() => localStorage.setItem('aye.settings.theme', 'nacre'))
        await page.reload()
        await button('习惯计划').click()
        await expect(linked).toHaveCount(0)
        await page.screenshot({ path: info.outputPath('today.png') })
        await button('查看计划 · 八周力量训练').click()
        await expect(reading).toContainText('主训练')
        await page.screenshot({ path: info.outputPath('detail-light.png') })
        await button('日历').click()
        await page.getByRole('switch', { name: '显示闹钟' }).click()
        await page.locator('.cell-reminder').last().click()
        await form.getByRole('button', { name: /八周力量训练/ }).click()
        await expect(button('返回今天')).toBeVisible()
        await expect.poll(readingTop).toBeGreaterThan(0)
        await expect(button('记 1 次：八周力量训练')).toBeHidden()
        await button('返回今天').click()
        await expect.poll(readingTop).toBe(0)
        await button('编辑计划').click()
        await form.getByRole('checkbox', { name: '归档计划' }).check()
        await button('保存').click()
        await expect(page.locator('.plan-banner')).toContainText('已归档')

        await expect(page.locator('.habit-card')).toHaveCount(1)

        await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 / 3 次')
        await page.getByRole('button', { name: /已归档 · 八周力量训练/ }).click()
        await expect(reading).toContainText('主训练')
        await expect(linked).toHaveCount(0)
        await button('编辑计划').click()
        await form.getByRole('checkbox', { name: '归档计划' }).uncheck()
        await button('保存').click()
        await expect(button('记 1 次：八周力量训练')).toBeVisible()
        await button('打开原文').click()
        await expect(editor).toBeVisible()
        await editor.fill('# 修改后的手册\n\n章节已经改名')
        await editor.press('Control+s')
        await expect(page.locator('.tree-row[aria-current="true"]')).toBeVisible()
        await page.locator('.tree-row[aria-current="true"]').press('Shift+F10')
        await page.getByRole('menuitem', { name: '创建习惯计划' }).click()
        await button('取消').click()
        await button('查看计划 · 八周力量训练').click()
        await expect(reading).toContainText('修改后的手册')
        await expect(reading).toContainText('章节已经改名')
    },
)

test(
    'a minutes plan keeps its history when renamed and rescheduled to rest today',
    { tag: ['@habits'] },
    async ({ page }) => {
        await page.clock.setFixedTime(new Date(2026, 11, 26, 12))
        await page.goto('/')
        const button = (name: string) => page.getByRole('button', { name, exact: true })
        await button('习惯计划').press('Enter')
        await newHabit(page, '听力练习', 'week', 'minutes', '60')
        await page.getByLabel('打卡感想').fill('第一段反复听了两遍')
        await button('记录时长：听力练习').click()
        await button('取消').click()
        await expect(page.getByLabel('打卡感想')).toHaveValue('第一段反复听了两遍')
        await button('记录时长：听力练习').click()
        await page.getByLabel('实际分钟数').fill('15')
        await button('保存').click()
        await expect(page.locator('.reflection-text')).toHaveText('第一段反复听了两遍')
        await expect(page.getByLabel('打卡感想')).toHaveValue('')
        await button('查看计划 · 听力练习').click()
        await button('编辑计划').click()
        const form = page.getByRole('dialog')
        await form.getByLabel('计划名称').fill('英语听说')
        await button('周六').click()
        await button('保存').click()
        await expect(page.locator('.plan-banner')).toContainText('休息日')
        await button('记录 20 分钟').click()
        await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '35 / 60 分钟')

        await expect(page.locator('.habit-card')).toHaveCount(1)
        await button('查看计划 · 英语听说').click()
        await expect(page.locator('.habit-history summary')).toContainText('2')
        await button('待办清单').click()
        await expect(page.locator('.todo-views')).toBeVisible()
    },
)
