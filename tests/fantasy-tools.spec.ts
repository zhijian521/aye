import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { CharacterDraft } from '../src/contracts/characters'
import type { Page } from '@playwright/test'

async function open(page: Page, label: string) {
  const nav = page.getByRole('navigation', { name: '梦幻助手二级导航' })
  if (!(await nav.isVisible())) await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' }).click()
  if (['活动日历', '养成计算器'].includes(label)) {
    await nav.getByRole('button', { name: '工具箱', exact: true }).click()
    await page.getByRole('region', { name: '工具箱', exact: true }).getByRole('button', { name: label, exact: true }).click()
  } else {
    await nav.getByRole('button', { name: label, exact: true }).click()
  }
  return page.getByRole('region', { name: label, exact: true })
}

test('calendar uses China dates, resolves month-boundary weekends and saves one occurrence', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2027-04-29T16:30:00Z'))
  await page.goto('/')
  const calendar = await open(page, '活动日历')
  const date = calendar.getByLabel('查看日期', { exact: true })
  await expect(date).toHaveValue('2027-04-30')
  await expect(calendar.getByRole('textbox', { name: '筛选活动' })).toHaveCount(0)
  await expect(calendar.getByRole('article').filter({ has: page.getByRole('heading', { name: '星辰碎片', exact: true }) })
    .getByText('随机／待核对')).toHaveClass(/\bis-raised\b/)
  const sessions = calendar.getByRole('button', { name: '查看决战华山场次' })
  await sessions.press('Enter')
  const reminder = page.getByRole('dialog', { name: '决战华山' })
  await reminder.getByRole('button', { name: '提醒 19:30 决战华山' }).click()
  const added = reminder.getByRole('button', { name: '已添加 19:30 决战华山' })
  await expect(added).toBeDisabled()
  await expect(added).toBeFocused()
  await added.press('Enter')
  await page.keyboard.press('Escape')
  await expect(sessions).toBeFocused()
  await calendar.getByRole('button', { name: '查看地煞星场次' }).press('Enter')
  const multiSession = page.getByRole('dialog', { name: '地煞星' })
  const cards = multiSession.getByRole('listitem')
  await expect(cards).toHaveCount(8)
  await expect(cards.last()).toContainText('23:30–次日 00:30')
  const positions = await cards.evaluateAll((items) => items.slice(0, 2).map((item) => {
    const { x, y } = item.getBoundingClientRect()
    return { x, y }
  }))
  expect(positions[1].y).toBe(positions[0].y)
  expect(positions[1].x).toBeGreaterThan(positions[0].x)
  await page.keyboard.press('Escape')
  await calendar.getByRole('button', { name: '后一天' }).press('Enter')
  await expect(date).toHaveValue('2027-05-01')
  await date.fill('')
  await expect(calendar.getByRole('status')).toHaveText('请选择有效日期。')
  await calendar.getByRole('button', { name: '今天', exact: true }).press('Enter')
  await expect(date).toHaveValue('2027-04-30')
  expect(await calendar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.reload()
  const alarm = await open(page, '定时提醒')
  const item = alarm.getByRole('listitem').filter({ hasText: '决战华山' })
  await expect(item).toHaveCount(1)
  await expect(item.locator('.alarm-time')).toHaveText('19:30')
  await expect(item).toContainText('4月30日')
  await item.getByRole('button', { name: '删除 决战华山' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认删除' }).click()
  await expect(item).toHaveCount(0)
})

test('calendar omits the three retired activities on days when they used to be scheduled', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-04-27T04:00:00Z'))
  await page.goto('/')
  const calendar = await open(page, '活动日历')
  await expect(calendar.getByRole('heading', { name: '卡牌风云赛' })).toBeVisible()
  await expect(calendar.getByRole('heading', { name: /小龟快跑|幻境寻宝/ })).toHaveCount(0)
  await calendar.getByRole('button', { name: '后一天' }).press('Enter')
  await expect(calendar.getByRole('heading', { name: '天下美食' })).toBeVisible()
  await expect(calendar.getByRole('heading', { name: '乾坤盘对抗赛' })).toHaveCount(0)
})

test('a calendar reminder added inside the five-minute lead still fires once', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-04-30T11:27:00Z') })
  await page.goto('/')
  const calendar = await open(page, '活动日历')
  await calendar.getByRole('button', { name: '查看决战华山场次' }).press('Enter')
  const sessions = page.getByRole('dialog', { name: '决战华山' })
  await sessions.getByRole('button', { name: '提醒 19:30 决战华山' }).press('Enter')
  await expect(sessions.getByRole('button', { name: '已添加 19:30 决战华山' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.clock.fastForward(16_000)
  const notice = page.getByRole('status').filter({ hasText: '闹钟：决战华山' })
  await expect(notice).toBeVisible()
  await page.getByRole('button', { name: '关闭闹钟提醒横幅' }).click()
  await page.clock.fastForward(180_000)
  await expect(notice).toHaveCount(0)
})

test('daily alarm edited by keyboard fires outside its page and rolls to tomorrow', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date('2027-05-01T04:00:00Z') })
  await page.goto('/')
  const alarm = await open(page, '定时提醒')
  await alarm.getByRole('button', { name: '新增闹钟' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '新增闹钟' })
  await expect(dialog.getByLabel('备注（可空）')).toBeFocused()
  const dialogActions = dialog.locator('.alarm-dialog-actions')
  const actionsBounds = (await dialogActions.boundingBox())!
  const cancelBounds = (await dialogActions.getByRole('button', { name: '取消' }).boundingBox())!
  const saveBounds = (await dialogActions.getByRole('button', { name: '保存闹钟' }).boundingBox())!
  expect(cancelBounds.x).toBeLessThan(saveBounds.x)
  expect(saveBounds.x + saveBounds.width).toBeCloseTo(actionsBounds.x + actionsBounds.width, 0)
  await dialog.getByLabel('备注（可空）').fill('每日任务')
  const time = dialog.getByLabel('时间（北京时间）', { exact: true })
  await expect(time).toHaveCSS('min-block-size', '48px')
  await time.fill('12:06')
  await dialog.getByRole('button', { name: '保存闹钟' }).press('Enter')
  await expect(dialog).toBeHidden()
  const alarmCard = alarm.getByRole('article').filter({ hasText: '每日任务' })
  await expect(alarmCard).toHaveClass(/is-glass/)
  await expect(alarmCard).toHaveCSS('padding-block', '12px')
  await expect(alarmCard).toHaveCSS('gap', '8px')
  await expect(alarmCard.locator('.alarm-time')).toHaveText('12:06')
  await expect(alarmCard).toContainText('每天')
  expect(await alarm.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台' }).click()
  await page.clock.fastForward(61_000)
  await expect(page.getByRole('status').filter({ hasText: '闹钟：每日任务' })).toBeVisible()
  await page.getByRole('button', { name: '关闭闹钟提醒横幅' }).click()
  await open(page, '定时提醒')
  const nextDaily = alarm.getByRole('listitem').filter({ hasText: '每日任务' })
  await expect(nextDaily.locator('.alarm-time')).toHaveAttribute('datetime', '2027-05-02T04:06:00.000Z')
})

test('hourly alarms repeat each hour and keep an accessible switch without visible label text', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date('2027-05-01T04:00:00Z') })
  await page.goto('/')
  const alarms = await open(page, '定时提醒')
  await alarms.getByRole('button', { name: '新增闹钟' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '新增闹钟' })
  await dialog.getByRole('radio', { name: '每小时' }).press('Space')
  await expect(dialog.getByLabel('日期（北京时间）')).toBeHidden()
  await expect(dialog.getByLabel('时间（北京时间）', { exact: true })).toBeHidden()
  await dialog.getByLabel('每小时的几分').fill('6')
  await dialog.getByLabel('备注（可空）').fill('每小时任务')
  await dialog.getByRole('button', { name: '保存闹钟' }).press('Enter')

  const card = alarms.getByRole('article').filter({ hasText: '每小时任务' })
  const enabled = card.getByRole('switch', { name: '启用 每小时任务' })
  await expect(enabled).toBeChecked()
  await expect(card.locator('.switch-label')).toHaveCSS('position', 'absolute')
  await expect(card.locator('.alarm-time')).toHaveText(':06')
  await expect(card).toContainText('每小时')
  await card.getByRole('button', { name: '编辑 每小时任务' }).press('Enter')
  const editDialog = page.getByRole('dialog', { name: '编辑闹钟' })
  await expect(editDialog.getByLabel('每小时的几分')).toHaveValue('06')
  await expect(editDialog.getByLabel('时间（北京时间）', { exact: true })).toBeHidden()
  await editDialog.getByRole('button', { name: '取消' }).press('Enter')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台' }).click()
  await page.clock.fastForward(61_000)
  await expect(page.getByRole('status').filter({ hasText: '闹钟：每小时任务' })).toBeVisible()
  await page.getByRole('button', { name: '关闭闹钟提醒横幅' }).click()
  await open(page, '定时提醒')
  await expect(card.locator('.alarm-time')).toHaveAttribute('datetime', '2027-05-01T05:06:00.000Z')
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台' }).click()
  await page.clock.fastForward(60 * 60_000)
  await expect(page.getByRole('status').filter({ hasText: '闹钟：每小时任务' })).toBeVisible()
})

test('alarm editor follows weekly and one-time fields and migrates existing alarm cards', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install({ time: new Date('2027-05-01T04:00:00Z') })
  await page.addInitScript(({ key, alarm }) => localStorage.setItem(key, JSON.stringify([alarm])), {
    key: 'aye.fantasy.alarms.v1',
    alarm: { id: 'existing-weekly', name: '旧闹钟', at: new Date('2027-05-03T04:30:00Z').getTime(), repeat: 'weekly', enabled: true },
  })
  await page.goto('/')
  const alarms = await open(page, '定时提醒')
  const existingCard = alarms.getByRole('article').filter({ hasText: '旧闹钟' })
  await expect(existingCard.locator('.alarm-time')).toHaveText('12:30')
  await expect(existingCard).toContainText('每周')

  await alarms.getByRole('button', { name: '新增闹钟' }).first().press('Enter')
  const dialog = page.getByRole('dialog', { name: '新增闹钟' })
  const weekdays = dialog.getByRole('group', { name: '每周的哪几天' })
  await expect(dialog.getByLabel('日期（北京时间）')).toBeHidden()
  await dialog.getByRole('radio', { name: '每周' }).press('Space')
  await expect(weekdays).toBeVisible()
  for (const label of ['周一', '周二', '周三', '周四', '周五']) {
    await weekdays.getByLabel(label).uncheck()
  }
  await weekdays.getByLabel('周日').check()
  await dialog.getByLabel('时间（北京时间）', { exact: true }).fill('12:20')
  await dialog.getByLabel('备注（可空）').fill('周日任务')
  await dialog.getByRole('button', { name: '保存闹钟' }).press('Enter')

  const weeklyCard = alarms.getByRole('article').filter({ hasText: '周日任务' })
  await expect(weeklyCard.locator('.alarm-time')).toHaveText('12:20')
  await expect(weeklyCard.locator('small')).toContainText('周日')
  await weeklyCard.getByRole('button', { name: '编辑 周日任务' }).press('Enter')
  const editDialog = page.getByRole('dialog', { name: '编辑闹钟' })
  const editWeekdays = editDialog.getByRole('group', { name: '每周的哪几天' })
  await expect(editWeekdays.getByLabel('周日')).toBeChecked()
  await editDialog.getByRole('radio', { name: '仅一次' }).press('Space')
  await expect(editDialog.getByLabel('日期（北京时间）', { exact: true })).toHaveCSS('min-block-size', '48px')
  await expect(editDialog.getByRole('group', { name: '每周的哪几天' })).toBeHidden()
  await editDialog.getByRole('button', { name: '取消' }).press('Enter')
})

test('hourly alarms catch the latest slot on wake and keep the saved switch state on write failure', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-05-01T04:00:00Z') })
  await page.addInitScript(() => localStorage.setItem('aye.fantasy.alarms.v1', JSON.stringify([{
    id: 'hourly', name: '整点任务', at: Date.parse('2027-05-01T04:30:35Z'), repeat: 'hourly', enabled: true,
  }])))
  await page.goto('/')
  const alarms = await open(page, '定时提醒')
  const card = alarms.getByRole('article').filter({ hasText: '整点任务' })
  const enabled = card.getByRole('switch', { name: '启用 整点任务' })
  await expect(card.locator('time')).toHaveAttribute('datetime', '2027-05-01T04:30:00.000Z')
  await page.clock.fastForward(3 * 3_600_000 + 26 * 60_000)
  await expect(page.getByRole('status').filter({ hasText: '闹钟：整点任务' })).toBeVisible()
  await expect(card.locator('time')).toHaveAttribute('datetime', '2027-05-01T08:30:00.000Z')
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'aye.fantasy.alarms.v1') throw new DOMException('Storage is full', 'QuotaExceededError')
      setItem.call(this, key, value)
    }
  })
  await enabled.press('Space')
  await expect(alarms.getByRole('alert')).toHaveText('无法保存闹钟；已有记录未修改。')
  await expect(enabled).toBeChecked()
  await expect(enabled).toBeFocused()
})

test('assistant settings keeps keyboard focus when saving fails and preserves the saved voice preference', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'speechSynthesis')
  })
  await page.goto('/')
  const settings = await open(page, '助手设置')
  const reminders = settings.getByRole('region', { name: '提醒偏好' })
  const voice = reminders.getByRole('switch', { name: '语音播报' })
  await expect(settings.getByRole('region', { name: '本机收益数据' })).toHaveCount(0)
  await expect(voice).not.toBeChecked()
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'aye.fantasy.alarm-voice.v1') throw new DOMException('Storage is full', 'QuotaExceededError')
      setItem.call(this, key, value)
    }
  })
  await voice.press('Space')
  await expect(reminders.getByRole('status')).toHaveText('无法保存语音偏好。')
  await expect(voice).not.toBeChecked()
  await expect(voice).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(settings.getByRole('button', { name: '导出助手数据' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(settings.getByRole('button', { name: '导入助手数据' })).toBeFocused()
  expect(await settings.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)

  await page.reload()
  await open(page, '助手设置')
  await voice.press('Space')
  await expect(voice).toBeChecked()
  await expect(reminders.getByRole('status')).toHaveText('当前运行环境不支持语音。')
  await page.reload()
  await open(page, '助手设置')
  await expect(voice).toBeChecked()
  await voice.press('Space')
  await expect(voice).not.toBeChecked()
  await expect(reminders.getByRole('status')).toHaveCount(0)
})

test('assistant backup downloads local reminders and restores only after confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(new Date('2027-05-01T04:00:00Z'))
  await page.goto('/')
  const alarms = await open(page, '定时提醒')
  await alarms.getByRole('button', { name: '新增闹钟' }).press('Enter')
  const editor = page.getByRole('dialog', { name: '新增闹钟' })
  await editor.getByLabel('备注（可空）').fill('备份中的提醒')
  await editor.getByLabel('时间（北京时间）', { exact: true }).fill('12:10')
  await editor.getByRole('button', { name: '保存闹钟' }).press('Enter')
  const settings = await open(page, '助手设置')
  const data = settings.getByRole('region', { name: '助手数据', exact: true })
  const exported = page.waitForEvent('download')
  await data.getByRole('button', { name: '导出助手数据' }).press('Enter')
  const download = await exported
  expect(download.suggestedFilename()).toBe('aye-assistant-2027-05-01.json')
  const contents = await readFile(await download.path())
  expect(JSON.parse(contents.toString())).toMatchObject({
    format: 'aye-assistant', version: 1, desktop: null, local: { alarms: [{ name: '备份中的提醒' }] },
  })
  await open(page, '定时提醒')
  await alarms.getByRole('button', { name: '删除 备份中的提醒' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认删除' }).click()
  await expect(alarms.getByRole('listitem')).toHaveCount(0)

  await open(page, '助手设置')
  const opener = data.getByRole('button', { name: '导入助手数据' })
  const dialog = page.getByRole('dialog', { name: '导入助手数据' })
  const file = dialog.getByLabel('助手备份文件', { exact: true })
  const confirm = dialog.getByRole('button', { name: '替换并导入' })
  await opener.press('Enter')
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await file.setInputFiles({ name: 'earnings.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"aye-earnings"}') })
  await expect(dialog.getByRole('alert')).toContainText('这不是有效的 Aye 助手备份')
  await expect(confirm).toBeDisabled()
  await file.setInputFiles({ name: 'assistant.json', mimeType: 'application/json', buffer: contents })
  await expect(dialog.getByRole('status')).toContainText('替换本机的定时提醒')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('aye.fantasy.alarms.v1') ?? '[]'))).toEqual([])
  await dialog.getByRole('button', { name: '取消', exact: true }).press('Enter')
  await expect(opener).toBeFocused()
  await opener.press('Enter')
  await expect(confirm).toBeDisabled()
  await file.setInputFiles({ name: 'assistant.json', mimeType: 'application/json', buffer: contents })
  await expect(confirm).toBeEnabled()
  await confirm.press('Enter')
  await expect(data.getByRole('status')).toHaveText('助手数据已导入。')
  await expect(opener).toBeFocused()
  await open(page, '定时提醒')
  await expect(alarms.getByRole('listitem')).toContainText('备份中的提醒')
})

test('desktop assistant backup rolls back local preferences when native restore fails and can retry', async ({ page }) => {
  const snapshot = { version: 1, profiles: [], history: [], goals: [], adjustments: [], entries: [], prices: [], stock: [], stockChanges: [] }
  const restores: unknown[] = []
  let fail = true
  await page.exposeFunction('backupTestInvoke', (command: string, args?: { backup: string }) => {
    if (command === 'export_assistant_backup') return JSON.stringify(snapshot)
    if (command === 'restore_assistant_backup') {
      restores.push(JSON.parse(args!.backup))
      if (fail) throw new Error('storage-unavailable')
    }
    return []
  })
  await page.addInitScript(() => {
    localStorage.setItem('aye.fantasy.alarm-voice.v1', 'false')
    const host = window as unknown as { backupTestInvoke: (cmd: string, args: unknown) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true, __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 1,
        invoke: (cmd: string, args: unknown) => host.backupTestInvoke(cmd, args),
      }, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.goto('/')
  const settings = await open(page, '助手设置')
  const data = settings.getByRole('region', { name: '助手数据', exact: true })
  const exported = page.waitForEvent('download')
  await data.getByRole('button', { name: '导出助手数据' }).press('Enter')
  const backup = JSON.parse(await readFile(await (await exported).path(), 'utf8'))
  expect(backup.desktop).toEqual(snapshot)
  backup.local.voice = true
  await data.getByRole('button', { name: '导入助手数据' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '导入助手数据' })
  await dialog.getByLabel('助手备份文件', { exact: true }).setInputFiles({
    name: 'assistant.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })
  await expect(dialog.getByRole('status')).toContainText('替换本机的角色档案')
  const confirm = dialog.getByRole('button', { name: '替换并导入' })
  await confirm.press('Enter')
  await expect(dialog.getByRole('alert')).toHaveText('无法导入助手数据，请重试。')
  expect(await page.evaluate(() => localStorage.getItem('aye.fantasy.alarm-voice.v1'))).toBe('false')
  expect(restores).toEqual([snapshot])

  fail = false
  await confirm.press('Enter')
  await expect(data.getByRole('status')).toHaveText('助手数据已导入。')
  await expect(settings.getByRole('switch', { name: '语音播报' })).toBeChecked()
  expect(restores).toEqual([snapshot, snapshot])
})

test('calculator rejects invalid inputs and keeps tools usable in reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const growth = await open(page, '养成计算器')
  const projects = growth.getByRole('radiogroup', { name: '计算项目' })
  const modes = growth.getByRole('radiogroup', { name: '计算方式' })
  await expect(projects.getByRole('radio', { name: '等级经验' })).toBeChecked()
  const current = growth.getByLabel('当前等级')
  await current.fill('-1')
  await expect(current).toHaveAccessibleDescription('当前等级必须为 0 至 175 的整数。')
  await expect(current).toHaveAttribute('aria-invalid', 'true')
  await growth.getByLabel('当前等级').fill('0')
  await growth.getByLabel('目标等级').fill('1')
  await expect(growth.getByRole('definition')).toHaveText('40')
  const categories = growth.getByRole('radiogroup', { name: '计算类别' })
  await categories.getByRole('radio', { name: '人物', exact: true }).press('ArrowRight')
  await expect(categories.getByRole('radio', { name: '技能' })).toBeChecked()
  await expect(projects.getByRole('radio', { name: '师门技能' })).toBeChecked()
  await categories.getByRole('radio', { name: '技能' }).press('ArrowLeft')
  await projects.getByRole('radio', { name: '转门派' }).press('Space')
  await expect(growth.getByLabel('飞升阶段')).toHaveValue('nofly')
  await expect(growth.getByLabel('飞升后已有潜能果', { exact: false })).toHaveCount(0)
  await growth.getByLabel('飞升阶段').selectOption('fly')
  const fruits = growth.getByLabel('飞升后已有潜能果')
  const level = growth.getByLabel('人物等级', { exact: true })
  const result = growth.getByRole('region', { name: '计算结果' })
  await level.fill('100')
  await fruits.fill('')
  await expect(level).toHaveAccessibleDescription('人物等级必须为 129 至 175 的整数。')
  await expect(result.getByRole('definition')).toHaveCount(0)
  await level.fill('129')
  await expect(fruits).toHaveAccessibleDescription('请填写飞升后已有潜能果。')
  await expect(result.getByRole('definition')).toHaveCount(0)
  await fruits.fill('0')
  await expect(result.getByText('需补潜能果')).toBeVisible()
  await fruits.fill('10')
  await categories.getByRole('radio', { name: '人物', exact: true }).press('ArrowRight')
  await categories.getByRole('radio', { name: '技能' }).press('ArrowLeft')
  await expect(projects.getByRole('radio', { name: '转门派' })).toBeChecked()
  await expect(growth.getByLabel('飞升阶段')).toHaveValue('fly')
  await expect(fruits).toHaveValue('10')
  await expect(level).toHaveValue('129')
  await modes.getByRole('radio', { name: '单项计算' }).press('ArrowRight')
  await expect(modes.getByRole('radio', { name: '综合计算' })).toBeChecked()
  await expect(growth.getByLabel('飞升阶段')).toBeHidden()
  await expect(growth.getByText('先在角色页添加角色，即可带入养成数据。')).toBeVisible()
  expect(await growth.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await modes.getByRole('radio', { name: '综合计算' }).press('ArrowLeft')
  await expect(growth.getByLabel('飞升阶段')).toHaveValue('fly')
  await expect(growth.getByText('先在角色页添加角色，即可带入养成数据。')).toBeHidden()
})

test('resource catalog filters, previews local icons and restores keyboard focus in a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const resources = await open(page, '游戏图鉴')
  const search = resources.getByRole('textbox', { name: '搜索名称、别名或分类' })
  const category = resources.getByLabel('资源分类')
  const group = resources.getByLabel('分组', { exact: true })
  const level = resources.getByLabel('等级', { exact: true })
  const pager = resources.getByRole('navigation', { name: '图鉴结果分页' })
  const count = resources.getByRole('status').filter({ hasText: '条匹配' })
  const items = resources.getByRole('listitem')
  await expect(search).toHaveAttribute('placeholder', '搜索名称、别名或分类')
  await expect(category).toHaveValue('gear')
  await expect(category.locator('option:checked')).toHaveText('装备')
  await expect(group.locator('option:checked')).toHaveText('全部分组')
  await expect(level.locator('option:checked')).toHaveText('全部等级')
  await expect(items).toHaveCount(40)
  const filters = [search, category, group, level]
  const filterWidths = () => Promise.all(filters.map(filter => filter.evaluate(element => element.getBoundingClientRect().width)))
  const narrowWidths = await filterWidths()
  await page.setViewportSize({ width: 1280, height: 800 })
  expect(await filterWidths()).toEqual(narrowWidths)
  await page.setViewportSize({ width: 700, height: 600 })
  const list = resources.getByRole('list')
  await expect(count).toHaveText('83 条匹配')
  const listBounds = (await list.boundingBox())!
  const countBounds = (await count.boundingBox())!
  const nextBounds = (await pager.getByRole('button', { name: '下一页' }).boundingBox())!
  expect(countBounds.y).toBeGreaterThanOrEqual(listBounds.y + listBounds.height)
  expect(countBounds.x).toBeCloseTo(listBounds.x, 0)
  expect(countBounds.y + countBounds.height / 2).toBeCloseTo(nextBounds.y + nextBounds.height / 2, 0)
  expect(nextBounds.x + nextBounds.width).toBeCloseTo(listBounds.x + listBounds.width, 0)
  const firstItem = items.first().getByRole('button')
  await expect(items.first().locator('.surface-panel')).toHaveClass(/\bis-glass\b/)
  await expect(firstItem).toHaveAccessibleName('水晶帽')
  const imageBottom = await firstItem.locator('img').evaluate(element => element.getBoundingClientRect().bottom)
  const captionTop = await firstItem.getByText('水晶帽', { exact: true }).evaluate(element => element.getBoundingClientRect().top)
  expect(captionTop).toBeGreaterThan(imageBottom)
  const secondPage = pager.getByRole('button', { name: '第 2 页' })
  await secondPage.press('Enter')
  await expect(secondPage).toHaveAttribute('aria-current', 'page')
  await expect(secondPage).toBeFocused()
  await expect(items).toHaveCount(40)
  await expect(items.first().getByRole('button')).not.toHaveAccessibleName('水晶帽')
  expect(await resources.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)

  await search.fill('水晶帽')
  await expect(items).toHaveCount(1)
  await expect(firstItem).toHaveAccessibleName('水晶帽')
  await expect(pager).toHaveCount(0)
  await expect(count).toHaveText('1 条匹配')
  await search.clear()
  await expect(pager.getByRole('button', { name: '第 1 页' })).toHaveAttribute('aria-current', 'page')
  await secondPage.press('Enter')
  await category.selectOption('petSkill')
  await expect(pager.getByRole('button', { name: '第 1 页' })).toHaveAttribute('aria-current', 'page')
  await search.fill('泡泡相伴')
  await expect(resources.getByRole('listitem')).toHaveCount(2)
  const skill = resources.getByRole('button', { name: '泡泡相伴（法）', exact: true })
  await skill.press('Enter')
  const preview = page.getByRole('dialog', { name: '泡泡相伴（法）' })
  const skillImage = preview.getByRole('img', { name: '泡泡相伴（法）' })
  await expect(skillImage).toHaveAttribute('src', /\/pet-special\/pet-special-489\.png$/)
  await expect(skillImage).toHaveJSProperty('complete', true)
  expect(await skillImage.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(preview).toContainText('别名：泡泡相伴')
  await page.keyboard.press('Escape')
  await expect(skill).toBeFocused()

  await search.fill('触类旁通')
  await resources.getByRole('button', { name: '触类旁通', exact: true }).press('Enter')
  await expect(page.getByRole('dialog', { name: '触类旁通' })).toContainText('暂无图片')
  await page.keyboard.press('Escape')

  await search.clear()
  await category.selectOption('gear')
  await secondPage.press('Enter')
  await group.selectOption('头盔')
  await level.selectOption('60')
  await expect(resources.getByRole('listitem')).toHaveCount(1)
  await expect(resources.getByRole('button', { name: '水晶帽' })).toBeVisible()
  await level.selectOption('')
  await expect(resources.getByRole('button', { name: '浑天玄火盔' })).toBeVisible()
  await search.fill('60 级')
  await expect(items).toHaveCount(1)
  await expect(firstItem).toHaveAccessibleName('水晶帽')
  await search.clear()
  await category.selectOption('weapon')
  await expect(count).toHaveText('231 条匹配')
  await expect(pager).toBeVisible()
  await page.route('**/game/icons/lingshi/ling-jiezhi-060.webp', route => route.fulfill({ status: 404 }))
  await category.selectOption('lingshi')
  await expect(resources.getByLabel('分组', { exact: true })).toHaveValue('')
  await search.fill('枫华戒')
  await resources.getByRole('button', { name: '枫华戒' }).press('Enter')
  await expect(page.getByRole('dialog', { name: '枫华戒' })).toContainText('暂无图片')
  await page.keyboard.press('Escape')

  await category.selectOption('school')
  await search.fill('大唐官府')
  await expect(resources.getByRole('listitem')).toHaveCount(1)
  await search.fill('没有这个词条')
  await expect(resources.getByText('未找到相关资源。')).toBeVisible()
  expect(await resources.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('resource catalog previews portraits and skill icons from the local assets', async ({ page }) => {
  await page.goto('/')
  const resources = await open(page, '游戏图鉴')
  const category = resources.getByRole('combobox', { name: '资源分类' })
  const search = resources.getByRole('textbox', { name: '搜索名称、别名或分类' })
  const examples = [
    ['pet', '司辰侍者（过去）', 'pet-portrait/pet-12071.png'],
    ['schoolSkill', '十方无敌', 'school/school-skill-datang-1.webp'],
    ['lifeSkill', '强身术', 'skill/skill-01.webp'],
    ['storySkill', '调息', 'story/story-01.webp'],
  ]
  for (const [kind, name, icon] of examples) {
    await category.selectOption(kind)
    await search.fill(name)
    await resources.getByRole('button', { name, exact: true }).click()
    const image = page.getByRole('dialog', { name }).getByRole('img', { name })
    await expect(image).toHaveAttribute('src', `/game/icons/${icon}`)
    await image.evaluate(element => (element as HTMLImageElement).decode())
    await page.keyboard.press('Escape')
  }
})

test('desktop maintenance opens the system browser directly and can retry after a failure', async ({ page, context }) => {
  const requests: string[] = []
  let fail = false
  await page.exposeFunction('noticeTestInvoke', (cmd: string) => {
    if (cmd.includes('maintenance')) requests.push(cmd)
    if (cmd === 'open_maintenance_notices' && fail) throw new Error('browser-open-failed')
    return []
  })
  await page.addInitScript(() => {
    const host = window as unknown as { noticeTestInvoke: (cmd: string) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1, invoke: (cmd: string) => host.noticeTestInvoke(cmd) },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.goto('/')
  const toolbox = await open(page, '工具箱')
  const notice = toolbox.getByRole('button', { name: '维护公告', exact: true })
  await notice.press('Enter')
  await expect.poll(() => requests).toEqual(['open_maintenance_notices'])
  await expect(page.getByRole('dialog', { name: '维护公告' })).toHaveCount(0)
  await expect(notice).toBeFocused()
  expect(context.pages()).toHaveLength(1)

  fail = true
  await notice.press('Enter')
  await expect(toolbox.getByRole('alert')).toHaveText('无法打开系统浏览器，请稍后重试。')
  await expect(notice).toBeFocused()

  fail = false
  await notice.press('Enter')
  await expect.poll(() => requests).toEqual(Array(3).fill('open_maintenance_notices'))
  await expect(toolbox.getByRole('alert')).toHaveCount(0)
})

test('growth plans hydrate role data, separate resource totals, and never persist trial edits', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const writes: string[] = []
  const base: CharacterDraft = {
    id: 'sample', name: '测试角色甲', server: '', school: '大唐官府', level: 120, archived: false,
    metrics: [{ group: 'attributes', name: '人物经验', value: 20 }, { group: 'school-skills', name: '为官之道', value: 50 },
      { group: 'life-skills', name: '强身术', value: 5 }, { group: 'training', name: '攻击修炼', value: 3 }],
    equipment: [], pets: [{ name: '测试召唤兽', level: 10, details: '' }],
  }
  await page.exposeFunction('planTestInvoke', (cmd: string) => {
    if (cmd === 'list_characters') return [base, { ...base, id: 'sample-b', name: '测试角色乙', level: 180, metrics: [], pets: [] }].map((draft) => ({ draft, revision: 1, savedAt: '2026-11-02T10:00:00Z' }))
    if (cmd.startsWith('save_')) writes.push(cmd)
    return []
  })
  await page.addInitScript(() => {
    const host = window as unknown as { planTestInvoke: (cmd: string) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } }, transformCallback: () => 1,
        invoke: (cmd: string) => host.planTestInvoke(cmd) }, __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.goto('/')
  const growth = await open(page, '养成计算器')
  const modes = growth.getByRole('radiogroup', { name: '计算方式' })
  await modes.getByRole('radio', { name: '综合计算' }).press('Space')
  await expect(growth.getByText('仅试算，不修改角色')).toHaveCount(0)
  await expect(growth.getByLabel('人物等级当前')).toHaveValue('120')
  await expect(growth.getByLabel('现有经验（点）')).toHaveValue('20')
  await growth.getByLabel('为官之道目标').fill('51')
  await growth.getByLabel('攻击修炼目标').fill('4')
  await growth.getByLabel('测试召唤兽目标').fill('11')
  const summary = growth.getByRole('region', { name: '总消耗' })
  await expect(summary.locator('.plan-amounts dt')).toHaveText(['人物经验', '梦幻币', '修炼经验', '召唤兽经验', '资材'])
  await summary.getByText('消耗明细').press('Enter')
  await expect(summary.getByText('为官之道 50 → 51').first()).toBeVisible()
  const roleTarget = growth.getByLabel('人物等级目标')
  await roleTarget.fill('100')
  await expect(roleTarget).toHaveAccessibleDescription('目标不能低于当前值。')
  await expect(summary.getByRole('status')).toContainText('1 个项目的输入无效')
  await expect(summary.getByText('为官之道 50 → 51').first()).toBeVisible()
  const ownedExp = growth.getByLabel('现有经验（点）')
  await expect(summary.getByText(/还需.*点/)).toBeVisible()
  await ownedExp.fill('不详')
  await expect(ownedExp).toHaveAttribute('aria-invalid', 'true')
  await expect(summary.getByText('人物经验', { exact: true })).toBeVisible()
  await expect(summary.getByText(/还需.*点/)).toHaveCount(0)
  await ownedExp.fill('20')
  await growth.getByLabel('计算角色').selectOption('sample-b')
  await expect(growth.getByLabel('人物等级当前')).toHaveValue('180')
  await expect(growth.getByLabel('人物等级当前')).toHaveAccessibleDescription('请输入 0 至 175 的整数。')
  await growth.getByLabel('乾元丹目标').fill('1')
  await expect(summary.locator('.plan-amounts dt')).toHaveText(['人物经验', '梦幻币'])
  await expect(summary.getByRole('status')).toContainText('1 个项目的输入无效')
  expect(await growth.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await growth.getByLabel('计算角色').selectOption('sample')
  await expect(growth.getByLabel('人物等级目标')).toHaveValue('100')
  await modes.getByRole('radio', { name: '综合计算' }).press('ArrowLeft')
  await expect(growth.getByLabel('人物等级目标')).toBeHidden()
  await modes.getByRole('radio', { name: '单项计算' }).press('ArrowRight')
  await expect(growth.getByLabel('人物等级目标')).toHaveValue('100')
  const skill = growth.getByLabel('新增辅助技能计算')
  const add = growth.getByRole('button', { name: '新增', exact: true })
  const narrowSkill = (await skill.boundingBox())!
  const narrowAdd = (await add.boundingBox())!
  expect(narrowAdd.y).toBeCloseTo(narrowSkill.y, 0)
  expect(narrowAdd.height).toBeCloseTo(narrowSkill.height, 0)
  const narrowRoleWidth = (await growth.getByLabel('计算角色').boundingBox())!.width
  const narrowExpWidth = (await ownedExp.boundingBox())!.width
  await page.setViewportSize({ width: 1250, height: 800 })
  expect((await skill.boundingBox())!.width).toBeCloseTo(narrowSkill.width, 0)
  expect((await growth.getByLabel('计算角色').boundingBox())!.width).toBeCloseTo(narrowRoleWidth, 0)
  expect((await ownedExp.boundingBox())!.width).toBeCloseTo(narrowExpWidth, 0)
  await skill.selectOption({ label: '冥想' })
  await add.press('Enter')
  await expect(growth.getByLabel('冥想目标')).toBeVisible()
  await growth.getByRole('button', { name: '恢复所选角色档案的当前等级' }).press('Enter')
  await page.getByRole('dialog', { name: '重置当前角色的试算？' }).getByRole('button', { name: '重置' }).press('Enter')
  await expect(growth.getByLabel('人物等级目标')).toHaveValue('120')
  await expect(growth.getByLabel('冥想目标')).toHaveCount(0)
  expect(writes).toEqual([])
})
