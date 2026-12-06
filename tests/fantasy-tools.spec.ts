import { expect, test } from '@playwright/test'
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
  await page.clock.setFixedTime(new Date('2027-04-29T16:30:00Z'))
  await page.goto('/')
  const calendar = await open(page, '活动日历')
  await expect(calendar.getByLabel('查看日期', { exact: true })).toHaveValue('2027-04-30')
  await calendar.getByLabel('筛选活动').fill('决战华山')
  await calendar.getByRole('button', { name: '查看决战华山场次' }).click()
  const reminder = page.getByRole('dialog', { name: '决战华山' })
  await reminder.getByRole('button', { name: '提醒 19:30 决战华山' }).click()
  await expect(reminder.getByRole('button', { name: '已添加 19:30 决战华山' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await calendar.getByLabel('筛选活动').fill('地煞星')
  await calendar.getByRole('button', { name: '查看地煞星场次' }).press('Enter')
  await expect(page.getByRole('dialog', { name: '地煞星' }).getByText('23:30–次日 00:30')).toBeVisible()
  await page.keyboard.press('Escape')
  await calendar.getByRole('button', { name: '后一天' }).click()
  await expect(calendar.getByLabel('查看日期', { exact: true })).toHaveValue('2027-05-01')
  await page.reload()
  const alarm = await open(page, '定时提醒')
  const item = alarm.getByRole('listitem').filter({ hasText: '决战华山' })
  await expect(item).toHaveCount(1)
  await expect(item).toContainText('2027-04-30 19:30')
  await item.getByRole('button', { name: '删除 决战华山' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认删除' }).click()
  await expect(item).toHaveCount(0)
})

test('daily alarm edited by keyboard fires outside its page and rolls to tomorrow', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-05-01T04:00:00Z') })
  await page.goto('/')
  const alarm = await open(page, '定时提醒')
  await alarm.getByRole('button', { name: '新增闹钟' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '新增闹钟' })
  await expect(dialog.getByLabel('闹钟名称')).toBeFocused()
  await dialog.getByLabel('闹钟名称').fill('每日任务')
  await dialog.getByLabel('时间（北京时间）', { exact: true }).fill('12:01')
  await dialog.getByLabel('重复').selectOption('daily')
  await dialog.getByRole('button', { name: '保存闹钟' }).press('Enter')
  await expect(dialog).toBeHidden()
  await page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '工作台' }).click()
  await page.clock.fastForward(61_000)
  await expect(page.getByRole('status').filter({ hasText: '闹钟：每日任务' })).toBeVisible()
  await page.getByRole('button', { name: '关闭闹钟提醒横幅' }).click()
  await open(page, '定时提醒')
  await expect(alarm.getByRole('listitem').filter({ hasText: '每日任务' })).toContainText('2027-05-02 12:01')
})

test('calculator rejects invalid inputs, queries offline data and keeps tools usable in reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 710, height: 650 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const growth = await open(page, '养成计算器')
  await expect(growth.getByRole('group', { name: '计算项目' }).getByRole('button', { name: '等级经验' })).toHaveAttribute('aria-pressed', 'true')
  await growth.getByLabel('当前等级').fill('-1')
  await expect(growth.getByRole('alert')).toContainText('当前等级必须')
  await growth.getByLabel('当前等级').fill('0')
  await growth.getByLabel('目标等级').fill('1')
  await expect(growth.getByRole('definition')).toHaveText('40')
  await expect(growth.getByRole('group', { name: '计算类别' }).getByRole('button')).toHaveText(['人物', '技能', '修炼', '召唤兽'])
  await growth.getByRole('group', { name: '计算项目' }).getByRole('button', { name: '转门派' }).press('Enter')
  await expect(growth.getByLabel('飞升阶段')).toHaveValue('nofly')
  await expect(growth.getByLabel('飞升后已有潜能果', { exact: false })).toHaveCount(0)
  await growth.getByLabel('飞升阶段').selectOption('fly')
  await expect(growth.getByLabel('飞升后已有潜能果', { exact: false })).toBeVisible()
  await growth.getByRole('button', { name: '综合计算' }).click()
  await expect(growth.getByText('先在角色页添加角色，即可带入养成数据。')).toBeVisible()
  expect(await growth.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await growth.getByRole('button', { name: '单项计算' }).press('Enter')
  await expect(growth.getByLabel('飞升阶段')).toHaveValue('fly')
  const resources = await open(page, '游戏图鉴')
  await resources.getByLabel('资源分类').selectOption('门派')
  await resources.getByLabel('搜索名称或分类细节').fill('大唐官府')
  await expect(resources.getByRole('listitem')).toHaveCount(1)
  await expect(resources.getByRole('listitem')).toContainText('大唐官府')
  await resources.getByRole('button', { name: '大唐官府' }).press('Enter')
  await expect(page.getByRole('dialog', { name: '大唐官府' })).toContainText('门派')
  await page.keyboard.press('Escape')
})

test('desktop maintenance docks inside the app, follows resize, and cleans up on close or failure', async ({ page, context }) => {
  type Bounds = { x: number; y: number; width: number; height: number }
  const requests: { type: string; bounds?: Bounds; close?: Bounds }[] = []
  let fail = false
  await page.exposeFunction('noticeTestInvoke', (cmd: string, args: { action?: typeof requests[number] }) => {
    if (cmd === 'set_maintenance_view' && args.action) {
      requests.push(args.action)
      if (fail && args.action.type === 'show') throw new Error('notice-view-unavailable')
    } else if (cmd === 'open_maintenance_notices') {
      requests.push({ type: 'external' })
    }
    return []
  })
  await page.addInitScript(() => {
    const host = window as unknown as { noticeTestInvoke: (cmd: string, args: unknown) => Promise<unknown> }
    Object.assign(window, {
      isTauri: true, __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1, invoke: (cmd: string, args: unknown) => host.noticeTestInvoke(cmd, args) },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
  await page.setViewportSize({ width: 700, height: 600 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const toolbox = await open(page, '工具箱')
  const notice = toolbox.getByRole('button', { name: '维护公告', exact: true })
  await notice.press('Enter')
  const dialog = page.getByRole('dialog', { name: '维护公告' })
  const close = dialog.getByRole('button', { name: '关闭弹窗' })
  await expect(close).toBeFocused()
  await expect(dialog.getByLabel('公告网页正文')).toHaveAttribute('tabindex', '0')
  await expect(dialog.getByRole('button')).toHaveCount(1)
  await expect(dialog.locator('header, footer')).toHaveCount(0)
  const body = await dialog.getByLabel('公告网页正文').boundingBox()
  const bounds = await dialog.boundingBox()
  expect(body).not.toBeNull()
  expect(bounds).not.toBeNull()
  if (!body || !bounds) throw new Error('Expected visible notice bounds')
  expect(bounds.x).toBeGreaterThan(0)
  expect(bounds.y).toBeGreaterThan(0)
  expect(bounds.x + bounds.width).toBeLessThan(700)
  expect(bounds.y + bounds.height).toBeLessThan(600)
  const closeBounds = await close.boundingBox()
  if (!closeBounds) throw new Error('Expected a visible floating close control')
  expect(requests.at(-1)).toEqual({ type: 'show', bounds: body, close: closeBounds })
  const topInset = closeBounds.y - bounds.y
  const rightInset = bounds.x + bounds.width - closeBounds.x - closeBounds.width
  expect(topInset).toBeGreaterThan(0)
  expect(rightInset).toBeCloseTo(topInset)
  expect(body.y - bounds.y).toBeLessThan(16)
  expect(closeBounds.y).toBeGreaterThan(body.y)
  expect(body.x + body.width - closeBounds.x - closeBounds.width).toBeGreaterThanOrEqual(12)
  expect(bounds.y + bounds.height - body.y - body.height).toBeCloseTo(body.y - bounds.y)
  expect(context.pages()).toHaveLength(1)
  await page.setViewportSize({ width: 850, height: 700 })
  const latestLayout = () => requests.filter(({ type }) => type === 'show').at(-1)
  await expect.poll(() => latestLayout()?.bounds?.width).toBeGreaterThan(body.width)
  expect(latestLayout()?.close).toEqual(await close.boundingBox())
  await page.keyboard.press('Tab')
  await expect.poll(() => requests.at(-1)?.type).toBe('focus')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(notice).toBeFocused()
  await expect.poll(() => requests.at(-1)?.type).toBe('hide')

  await notice.press('Enter')
  await expect(dialog.getByLabel('公告网页正文')).toHaveAttribute('tabindex', '0')
  await close.click()
  await expect(dialog).toBeHidden()
  await expect(notice).toBeFocused()
  await expect.poll(() => requests.at(-1)?.type).toBe('hide')

  fail = true
  await notice.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('无法打开公告网页')
  await dialog.getByRole('button', { name: '在系统浏览器查看' }).click()
  await expect.poll(() => requests.at(-1)?.type).toBe('external')
  await close.click()
  await expect(notice).toBeFocused()
  await expect.poll(() => requests.at(-1)?.type).toBe('hide')
})

test('growth plans hydrate role data, separate resource totals, and never persist trial edits', async ({ page }) => {
  const writes: string[] = []
  const base: CharacterDraft = {
    id: 'sample', name: '测试角色甲', server: '', school: '大唐官府', level: 120, archived: false,
    metrics: [{ group: 'attributes', name: '人物经验', value: 20 }, { group: 'school-skills', name: '为官之道', value: 50 },
      { group: 'life-skills', name: '强身术', value: 5 }, { group: 'training', name: '攻击修炼', value: 3 }],
    equipment: [], pets: [{ name: '测试召唤兽', level: 10, details: '' }],
  }
  await page.exposeFunction('planTestInvoke', (cmd: string) => {
    if (cmd === 'list_characters') return [base, { ...base, id: 'sample-b', name: '测试角色乙', level: 130, metrics: [], pets: [] }].map((draft) => ({ draft, revision: 1, savedAt: '2026-11-02T10:00:00Z' }))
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
  await growth.getByRole('button', { name: '综合计算' }).press('Enter')
  await expect(growth.getByLabel('人物等级当前')).toHaveValue('120')
  await expect(growth.getByLabel('现有经验（点）')).toHaveValue('20')
  await growth.getByLabel('为官之道目标').fill('51')
  await growth.getByLabel('攻击修炼目标').fill('4')
  await growth.getByLabel('测试召唤兽目标').fill('11')
  const summary = growth.getByRole('region', { name: '总消耗' })
  await expect(summary.locator('.plan-amounts dt')).toHaveText(['人物经验', '梦幻币', '修炼经验', '召唤兽经验', '资材'])
  await summary.getByText('消耗明细').press('Enter')
  await expect(summary.getByText('为官之道 50 → 51').first()).toBeVisible()
  await growth.getByLabel('人物等级目标').fill('100')
  await expect(summary.getByRole('alert')).toContainText('暂不汇总')
  await growth.getByLabel('计算角色').selectOption('sample-b')
  await expect(growth.getByLabel('人物等级当前')).toHaveValue('130')
  await growth.getByLabel('计算角色').selectOption('sample')
  await expect(growth.getByLabel('人物等级目标')).toHaveValue('100')
  await growth.getByLabel('新增辅助技能计算').selectOption({ label: '冥想' })
  await growth.getByRole('button', { name: '新增', exact: true }).press('Enter')
  await expect(growth.getByLabel('冥想目标')).toBeVisible()
  await growth.getByRole('button', { name: '恢复所选角色档案的当前等级' }).press('Enter')
  await page.getByRole('dialog', { name: '重置当前角色的试算？' }).getByRole('button', { name: '重置' }).press('Enter')
  await expect(growth.getByLabel('人物等级目标')).toHaveValue('120')
  await expect(growth.getByLabel('冥想目标')).toHaveCount(0)
  expect(writes).toEqual([])
})
