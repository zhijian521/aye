import { expect, test } from '@playwright/test'
import { minimumViewport } from './fixtures/desktop-viewport'
import type { Page } from '@playwright/test'

import type { EarningsEntry, PointCardChange, PointCardRole, PointCardSession, QuickItem } from '../src/contracts/earnings'

type Request = { replacement?: EarningsEntry; month?: string; day?: string; entry?: EarningsEntry; item?: QuickItem; preset?: QuickItem;
  change?: PointCardChange; backup?: string }

async function mockDesktop(page: Page, invoke: (cmd: string, args: Request) => unknown) {
  await page.exposeFunction('earningsDesktopInvoke', invoke)
  await page.addInitScript(() => {
    const host = window as unknown as { earningsDesktopInvoke: (cmd: string, args: Request) => unknown }
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: () => 1,
        invoke: (cmd: string, args: Request) => host.earningsDesktopInvoke(cmd, args),
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    })
  })
}

function earnings(page: Page) {
  return page.getByRole('region', { name: '收益账本', exact: true })
}

async function openEarnings(page: Page) {
  const entry = page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手', exact: true })
  await entry.click()
  if (await entry.getAttribute('aria-expanded') === 'true') {
    await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '收益账本' }).click()
  }
  await expect(earnings(page).getByRole('heading', { name: '收益账本', exact: true })).toBeVisible()
}

test('the browser build does not expose ledger writes or restore controls', async ({ page }) => {
  await page.goto('/')
  await openEarnings(page)
  await expect(earnings(page).getByText('请在 Aye 桌面应用中记账')).toBeVisible()
  await expect(earnings(page).getByRole('button', { name: '保存记录' })).toHaveCount(0)
  await expect(earnings(page).locator('input[type=file]')).toHaveCount(0)
})

test('desktop ledger flow supports narrow keyboard navigation, month filtering and signed amounts without totals', async ({ page }) => {
  const data: EarningsEntry[] = []
  await mockDesktop(page, (cmd, args) => {
    if (cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day') return []
    if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
    if (cmd === 'list_earnings_month') return data.filter((row) => row.occurredOn.slice(0, 7) === args.month)
    if (cmd === 'save_earnings_entry' && args.entry) data.push(args.entry)
    return cmd === 'plugin:event|listen' ? 1 : false
  })
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const entry = page.getByRole('navigation', { name: '一级导航' }).getByRole('button', { name: '梦幻助手' })
  await entry.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('navigation', { name: '梦幻助手二级导航' }).getByRole('button', { name: '收益账本' }).press('Enter')
  const ledger = earnings(page)
  await expect(ledger).toBeFocused()
  const manual = ledger.getByRole('button', { name: '手工记账', exact: true })
  await manual.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(ledger.getByLabel('账目日期', { exact: true })).toBeFocused()
  await ledger.getByLabel('账目日期', { exact: true }).fill('2024-02-29')
  await ledger.getByLabel('金额（梦幻币）').fill('1.5')
  await ledger.getByRole('button', { name: '保存记录' }).click()
  await expect(ledger.getByRole('alert')).toHaveText('金额须为大于 0 的整数，单位为梦幻币。')
  expect(data).toHaveLength(0)

  await ledger.getByLabel('金额（梦幻币）').fill('10000')
  await ledger.getByLabel('备注（选填）').fill('合成收益')
  await ledger.getByLabel('备注（选填）').press('Enter')
  await expect(ledger.getByText('已保存到本机。')).toBeVisible()
  await ledger.getByLabel('收支方向').selectOption('expense')
  await ledger.getByLabel('金额（梦幻币）').fill('23000')
  await ledger.getByRole('button', { name: '保存记录' }).click()
  await expect.poll(() => data.length).toBe(2)
  await ledger.getByRole('button', { name: '历史流水' }).click()
  const history = page.getByRole('dialog', { name: '收益流水' })
  await expect(history.getByRole('list', { name: '本月流水' })).toContainText('合成收益')
  await expect(history.getByRole('list', { name: '本月流水' })).toContainText('−23,000 币')
  await expect(ledger.getByText('本月净额')).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(2)
  expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(ledger.getByLabel('账目月份', { exact: true })).toHaveValue('2024-02')
  await ledger.getByLabel('账目月份', { exact: true }).fill('2024-03')
  await expect(ledger.getByText('这个月还没有记录。')).toBeVisible()
  await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(0)
  await ledger.getByLabel('账目月份', { exact: true }).fill('2024-02')
  await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(2)
})

test('a lost write response does not show success and retry reuses the original entry', async ({ page }) => {
  const attempts: EarningsEntry[] = []
  const written = new Map<string, EarningsEntry>()
  let rejectFirst = () => {}
  const first = new Promise<void>((resolve) => { rejectFirst = resolve })
  await mockDesktop(page, async (cmd, args) => {
    if (cmd === 'plugin:event|listen') return 1
    if (cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day') return []
    if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
    if (cmd === 'list_earnings_month') return [...written.values()].filter((row) => row.occurredOn.slice(0, 7) === args.month)
    if (cmd !== 'save_earnings_entry' || !args.entry) return false
    const record = args.entry
    attempts.push(record)
    written.set(record.id, record)
    if (attempts.length === 1) {
      await first
      throw new Error('response lost after commit')
    }
  })
  await page.goto('/')
  await openEarnings(page)
  const ledger = earnings(page)
  await ledger.getByRole('button', { name: '手工记账', exact: true }).click()
  await ledger.getByLabel('账目日期', { exact: true }).fill('2024-02-29')
  await ledger.getByLabel('金额（梦幻币）').fill('100')
  const save = ledger.getByRole('button', { name: '保存记录' })
  await save.click()
  try {
    await expect(save).toHaveAttribute('aria-busy', 'true')
    await expect(ledger.getByText('已保存到本机。')).toHaveCount(0)
    await ledger.getByRole('region', { name: '手工记账' }).locator('form').dispatchEvent('submit')
  } finally {
    rejectFirst()
  }
  await expect(ledger.getByRole('alert')).toContainText('本次保存未确认')
  await expect(ledger.getByLabel('金额（梦幻币）')).toHaveValue('100')
  await page.keyboard.press('Control+1')
  await expect(page.getByRole('region', { name: '首页', exact: true })).toBeVisible()
  await openEarnings(page)
  await expect(ledger.getByLabel('金额（梦幻币）')).toHaveValue('100')
  expect(attempts).toHaveLength(1)
  await ledger.getByRole('button', { name: '重试保存' }).click()
  await expect(ledger.getByText('已保存到本机。')).toBeVisible()
  await ledger.getByRole('button', { name: '历史流水' }).click()
  await expect(page.getByRole('dialog', { name: '收益流水' }).getByRole('listitem')).toHaveCount(1)
  expect(attempts).toEqual([attempts[0], attempts[0]])
})

test('the fixed and floating catalog drives an adjacent today ledger with role, quantity, and price snapshots', async ({ page }) => {
  const items = new Map<string, QuickItem>()
  const written = new Map<string, EarningsEntry>()
  const attempts: EarningsEntry[] = []
  const ranges: string[] = []
  await mockDesktop(page, (cmd, { entry, item, preset, month, day }) => {
    if (cmd === 'list_point_cards') return { roles: [{ id: 'one', name: '归岚' }], sessions: [], unitCoins: 15000 }
    if (cmd === 'list_quick_items') return [...items.values()]
    if (cmd === 'list_quick_entries_for_day') {
      ranges.push('day')
      return [...written.values()].reverse().filter((row) => row.quick && row.occurredOn === day)
    }
    if (cmd === 'list_earnings_month') {
      ranges.push('month')
      return [...written.values()].reverse().filter((row) => row.occurredOn.slice(0, 7) === month)
    }
    if (cmd === 'save_quick_item' && item) items.set(item.id, item)
    if (cmd === 'save_earnings_entry' && entry) {
      if (preset && !written.has(entry.id)) items.set(preset.id, preset)
      written.set(entry.id, entry)
      attempts.push(entry)
      if (attempts.length === 2) throw new Error('response lost after commit')
    }
    return cmd === 'plugin:event|listen' ? 1 : false
  })
  await page.setViewportSize({ width: 1360, height: 1040 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await openEarnings(page)
  const ledger = earnings(page)
  const quick = ledger.getByRole('region', { name: '物品速记' })
  const fixed = quick.getByRole('region', { name: '固定价格' })
  const variable = quick.getByRole('region', { name: '浮动价格' })
  const todayPanel = ledger.getByRole('region', { name: '今日速记' })
  const receipts = todayPanel.getByRole('list', { name: '今日速记明细' })
  await expect(quick.getByRole('radio', { name: '归岚' })).toBeAttached()
  await expect(fixed.getByRole('listitem')).toHaveCount(40)
  const images = quick.locator('.earnings-item-grid img')
  await expect(images).toHaveCount(65)
  await expect.poll(() => images.evaluateAll((all) => all.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await expect(variable.getByRole('listitem')).toHaveCount(25)
  await expect(todayPanel.getByText('今天还没有速记')).toBeVisible()
  expect((await todayPanel.boundingBox())!.x).toBeGreaterThan((await quick.boundingBox())!.x)
  expect(Math.abs((await todayPanel.boundingBox())!.height - (await quick.boundingBox())!.height)).toBeLessThan(2)

  const role = quick.getByText('归岚', { exact: true })
  await role.click()
  const item = fixed.getByRole('listitem').filter({ has: page.getByRole('button', { name: '金刚石', exact: true }) })
  const tile = item.getByRole('button', { name: '金刚石', exact: true })
  await expect(tile).toHaveText('')
  await tile.hover()
  await expect(page.getByRole('tooltip')).toHaveText('金刚石')
  await expect(item).toHaveText('设价')
  await expect(item).toHaveCSS('background-image', 'none')
  await expect(item).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(item).toHaveCSS('box-shadow', 'none')
  await expect(variable.getByRole('list')).toHaveText('')
  await tile.click()
  const dialog = page.getByRole('dialog', { name: '金刚石' })
  await expect(dialog.getByLabel('单价（梦幻币）')).toBeFocused()
  await expect(dialog.getByLabel('单价（梦幻币）')).toHaveCSS('min-block-size', '48px')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(tile).toBeFocused()
  await page.keyboard.press('Tab')
  const priceChip = item.getByRole('button', { name: '设置金刚石单价或按数量记' })
  await expect(priceChip).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('单价（梦幻币）')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(priceChip).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(tile).toBeFocused()
  await page.keyboard.press('Enter')
  await dialog.getByLabel('单价（梦幻币）').fill('10000')
  await dialog.getByRole('button', { name: '记收入 +10,000 币', exact: true }).click()
  await expect(receipts.getByRole('button', { name: /×1.*更正金刚石 · 归岚/ })).toBeVisible()
  expect(attempts[0].quick?.roleId).toBe('one')

  await page.keyboard.press('Enter')
  await expect(quick.getByRole('alert')).toContainText('保存结果未确认')
  await quick.getByRole('button', { name: '重试速记保存' }).click()
  await expect(receipts.getByRole('listitem')).toHaveCount(2)
  expect(attempts[1]).toEqual(attempts[2])
  await tile.click({ button: 'right' })
  await dialog.getByLabel('单价（梦幻币）').fill('12000')
  await dialog.getByLabel('数量', { exact: true }).fill('3')
  await dialog.getByRole('button', { name: '记收入 +36,000 币', exact: true }).click()
  await expect(receipts.getByRole('button', { name: /×3.*1.2 万.*更正金刚石 · 归岚 · 合计 \+3.6 万/ })).toBeVisible()
  await expect(receipts.getByText('1 万', { exact: true })).toHaveCount(2)

  await quick.getByRole('searchbox', { name: '查找物品' }).fill('金币')
  await expect(fixed).toHaveCount(0)
  await variable.getByRole('button', { name: '金币', exact: true }).click()
  const coinDialog = page.getByRole('dialog', { name: '金币' })
  await coinDialog.getByLabel('金额（梦幻币）').fill('2000')
  await coinDialog.getByRole('button', { name: '记收入 +2,000 币', exact: true }).click()
  await expect(receipts).toContainText('金币')
  expect(items.size).toBe(1)
  await expect(receipts.getByRole('listitem').first()).toContainText('金币')
  await expect(todayPanel.getByText('5.8 万', { exact: true })).toBeVisible()

  await page.reload()
  await openEarnings(page)
  await expect(fixed.getByRole('button', { name: '设置金刚石单价或按数量记' })).toHaveText('1.2 万')
  await expect(receipts.getByRole('listitem')).toHaveCount(4)
  await expect(ledger.getByRole('region', { name: '今日收益' })).toContainText('5.8 万')
  expect(ranges).toContain('month')
  expect(ranges).toContain('day')
  await ledger.getByRole('button', { name: '历史流水' }).click()
  await expect(page.getByRole('dialog', { name: '收益流水' })).toContainText('3 件 × 12,000 币')
  await page.keyboard.press('Escape')
  await page.setViewportSize(minimumViewport)
  await ledger.locator('.earnings-view').evaluate(node => { node.style.maxInlineSize = '580px' })
  expect((await todayPanel.boundingBox())!.y).toBeGreaterThan((await quick.boundingBox())!.y)
  expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(ledger).toHaveCSS('scrollbar-width', 'none')
  expect(await ledger.evaluate((element) => (element as HTMLElement).offsetWidth - element.clientWidth)).toBe(0)
  await ledger.hover({ position: { x: 10, y: 10 } })
  await page.mouse.wheel(0, 240)
  await expect.poll(() => ledger.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await ledger.focus()
  await page.keyboard.press('Home')
  await expect.poll(() => ledger.evaluate((element) => element.scrollTop)).toBe(0)
  await page.keyboard.press('PageDown')
  await expect.poll(() => ledger.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
})

test('daily cards compare real ledger entries and split online time at the local month boundary', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2025, 1, 1, 1))
  const session: PointCardSession = { id: 'overnight', roleId: 'one', occurredOn: '2025-01-31',
    startedAt: new Date(2025, 0, 31, 23, 30).getTime(), seconds: 3600, costCoins: 90000, unitCoins: 15000 }
  const entries: EarningsEntry[] = [
    { id: 'yesterday', occurredOn: '2025-01-31', direction: 'income', amountCoins: 100000, note: '旧月' },
    { id: 'today', occurredOn: '2025-02-01', direction: 'income', amountCoins: 130000, note: '今日收入' },
    { id: 'expense', occurredOn: '2025-02-01', direction: 'expense', amountCoins: 10000, note: '今日支出' },
  ]
  await mockDesktop(page, (command, { month }) => {
    if (command === 'list_point_cards') return { roles: [{ id: 'one', name: '归岚' }], unitCoins: 15000,
      sessions: month === '2025-01' ? [session] : [] }
    if (command === 'list_earnings_month') return entries.filter(({ occurredOn }) => occurredOn.startsWith(month ?? ''))
    if (command === 'list_quick_items' || command === 'list_quick_entries_for_day') return []
    return 1
  })
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await openEarnings(page)
  const ledger = earnings(page)
  const income = ledger.getByRole('region', { name: '今日收益' })
  const online = ledger.getByRole('region', { name: '今日在线' })
  await expect(income).toContainText('12 万')
  await expect(income).toContainText('昨日 10 万')
  await expect(income).toContainText('+20%')
  await expect(income).toContainText('+1 笔')
  await expect(online.getByText('30 分', { exact: true })).toBeVisible()
  await expect(online.getByText('昨日 30 分', { exact: true })).toBeVisible()
  await expect(online.getByText('4.5 万', { exact: true })).toBeVisible()
  await expect(online.getByText('昨日 4.5 万', { exact: true })).toBeVisible()
  await ledger.getByRole('region', { name: '角色记录' }).getByRole('button', { name: '记录', exact: true }).click()
  await page.getByRole('dialog', { name: '点卡记录' }).locator('input[type=month]').fill('2024-11')
  await page.keyboard.press('Escape')
  await expect(online).toContainText('4.5 万')
  await expect(income).toContainText('12 万')
  expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await ledger.locator('.fantasy-theme').evaluate((element: HTMLElement) => element.style.setProperty('--zj-panel-quiet-background', '#234567'))
  await expect(income).toHaveCSS('background-color', 'rgb(35, 69, 103)')
  await expect(online).toHaveCSS('background-color', 'rgb(35, 69, 103)')
  await expect(ledger.getByRole('region', { name: '角色记录' })).toHaveCSS('background-color', 'rgb(35, 69, 103)')
})

test('point cards start independently per role and keep backfill separate from earnings', async ({ page }) => {
  const roles: PointCardRole[] = []
  const profiles = ['角色甲', '角色乙'].map((name, index) => ({ id: `p${index}`, name, revision: 1, server: '' }))
  const roleLinks: { roleId: string; characterId: string }[] = []
  const sessions = new Map<string, PointCardSession>()
  let price = 15000
  await mockDesktop(page, (cmd, { month, change }) => {
    if (cmd === 'list_earnings_month' || cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day') return []
    if (cmd === 'list_point_cards') return { roles, profiles, roleLinks, unitCoins: price, sessions: [...sessions.values()].filter((row) => row.seconds === null || row.occurredOn.slice(0, 7) === month) }
    if (cmd === 'change_point_cards' && change) {
      switch (change.type) {
        case 'set-price': price = change.unitCoins; break
        case 'link-role': {
          const { roleId, characterId } = change.request
          roles.push({ id: roleId, name: profiles.find(p => p.id === characterId)!.name })
          roleLinks.push({ roleId, characterId })
          break
        }
        case 'start': sessions.set(change.id, { id: change.id, roleId: change.roleId, occurredOn: change.occurredOn,
          startedAt: Date.now() - 600000, seconds: null, unitCoins: price, costCoins: null }); break
        case 'stop': {
          const row = sessions.get(change.id)!
          sessions.set(change.id, { ...row, seconds: 600, costCoins: row.unitCoins })
          break
        }
        case 'backfill': sessions.set(change.id, { id: change.id, roleId: change.roleId, occurredOn: change.occurredOn,
          startedAt: null, seconds: change.minutes * 60, unitCoins: change.unitCoins, costCoins: change.minutes * change.unitCoins / 10 }); break
      }
    }
    return cmd === 'plugin:event|listen' ? 1 : false
  })
  await page.setViewportSize(minimumViewport)
  await page.goto('/')
  await openEarnings(page)
  const ledger = earnings(page)
  const pointCards = ledger.getByRole('region', { name: '角色记录' })
  for (const name of ['角色甲', '角色乙']) {
    await pointCards.getByRole('button', { name: '关联档案', exact: true }).click()
    const add = page.getByRole('dialog', { name: '关联档案' })
    if (roles.length) await add.getByLabel('账本角色', { exact: true }).selectOption('+')
    await add.getByLabel('角色档案', { exact: true }).selectOption({ label: name })
    await add.getByRole('button', { name: '确认关联', exact: true }).click()
    await expect(pointCards.getByRole('button', { name: `${name}，上线` })).toBeVisible()
  }
  const firstStop = pointCards.getByRole('button', { name: '角色甲，下线' })
  const startButton = ledger.getByRole('button', { name: '上线', exact: true })
  await startButton.press('Enter')
  const start = page.getByRole('dialog', { name: '角色上线' })
  await expect(start.getByLabel('选择角色')).toBeFocused()
  await start.getByLabel('选择角色').selectOption({ label: '角色甲' })
  await start.getByRole('button', { name: '开始计时' }).click()
  await expect(start).toHaveCount(0)
  await expect(firstStop).toBeVisible()
  await pointCards.getByRole('button', { name: '角色乙，上线' }).click()
  await expect(pointCards.getByRole('button', { name: '角色乙，下线' })).toBeVisible()
  await page.reload()
  await openEarnings(page)
  await expect(firstStop).toBeVisible()
  await pointCards.getByRole('button', { name: /点价 15,000/ }).click()
  const priceDialog = page.getByRole('dialog', { name: '设置点卡单价' })
  await priceDialog.getByLabel('点卡单价（梦幻币 / 点）').fill('10000')
  await priceDialog.getByRole('button', { name: '保存点卡单价' }).click()
  await expect(pointCards.getByRole('button', { name: /点价 10,000/ })).toBeVisible()
  await firstStop.click()
  await expect(pointCards.getByRole('button', { name: '角色乙，下线' })).toBeVisible()
  await pointCards.getByRole('button', { name: '记录', exact: true }).click()
  const records = page.getByRole('dialog', { name: '点卡记录' })
  const history = records.getByRole('list', { name: '点卡记录' })
  await expect(history).toContainText('手动计时 · 10 分')
  await expect(history).toContainText('预计 15,000 币')
  await page.keyboard.press('Escape')
  await pointCards.getByRole('button', { name: '补记', exact: true }).click()
  const backfill = page.getByRole('dialog', { name: '补记在线时长' })
  await backfill.getByLabel('补记角色').selectOption({ label: '角色乙' })
  await backfill.getByLabel('补记日期', { exact: true }).fill('2024-02-29')
  await backfill.getByLabel('在线分钟数').fill('60')
  await backfill.getByRole('button', { name: '保存补记 · 预计 60,000 币' }).click()
  await expect(records.getByLabel('点卡月份', { exact: true })).toHaveValue('2024-02')
  await expect(history.getByRole('listitem')).toHaveCount(1)
  await expect(history).toContainText('角色乙')
  await expect(history).toContainText('预计 60,000 币')
  await expect(records.getByText('1 条角色记录 · 累计 1 小时 · 预计 60,000 币')).toBeVisible()
  await records.getByLabel('筛选点卡角色').selectOption({ label: '角色甲' })
  await expect(history).toHaveCount(0)
  await expect(ledger.getByRole('list', { name: '本月流水' })).toHaveCount(0)
  expect(await ledger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})


test('linking a legacy role distinguishes servers, retries the same link and preserves a timer if the profile goes missing', async ({ page }) => {
  const profiles = ['甲区', '乙区'].map((server, i) => ({ id: `p${i}`, name: '青禾', server, revision: 3 }))
  const attempts: PointCardChange[] = []
  let running = true
  await mockDesktop(page, (cmd, { change }) => {
    if (cmd === 'list_point_cards') return {
      profiles, roles: [{ id: 'r1', name: '旧号' }], usage: { r1: 3 }, unitCoins: 15000,
      roleLinks: attempts.length ? [{ roleId: 'r1', characterId: 'p1' }] : [],
      sessions: running ? [{ id: 's1', roleId: 'r1', occurredOn: '2026-12-14', startedAt: Date.now(), seconds: null, unitCoins: 15000, costCoins: null }] : [],
    }
    if (cmd === 'change_point_cards' && change) {
      attempts.push(change)
      if (attempts.length === 1) throw new Error('lost reply')
      if (change.type === 'stop') running = false
    }
    return []
  })
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await openEarnings(page)
  const openLink = earnings(page).getByRole('button', { name: '关联档案' })
  await openLink.press('Enter')
  const dialog = page.getByRole('dialog', { name: '关联档案' })
  await dialog.getByLabel('账本角色', { exact: true }).selectOption('r1')
  await expect(dialog).toContainText('3 条计时和收益记录')
  await dialog.getByLabel('角色档案', { exact: true }).selectOption({ label: '青禾 · 乙区' })
  await dialog.getByRole('button', { name: '确认关联' }).press('Enter')
  await dialog.getByRole('button', { name: '重试点卡保存' }).click()
  await expect(dialog).toBeHidden()
  expect(attempts).toEqual(Array(2).fill({ type: 'link-role', request: { roleId: 'r1', characterId: 'p1', revision: 3, create: false } }))
  await expect(earnings(page).getByRole('radio', { name: '青禾 · 乙区' })).toBeAttached()
  await openLink.click()
  await dialog.getByLabel('账本角色', { exact: true }).selectOption('r1')
  await expect(dialog).toContainText('请先结束该角色的计时')
  await page.keyboard.press('Escape')
  profiles.splice(1, 1)
  await page.reload()
  await openEarnings(page)
  await expect(earnings(page).getByRole('radio', { name: /青禾/ })).toHaveCount(0)
  await earnings(page).getByRole('button', { name: /旧号 · 待核对，下线/ }).click()
  await expect(earnings(page).getByRole('button', { name: /待核对，上线/ })).toBeDisabled()
  expect(attempts[2]).toEqual({ type: 'stop', id: 's1' })
  profiles.length = 0
  await openLink.click()
  await dialog.getByLabel('账本角色', { exact: true }).selectOption('r1')
  await dialog.getByLabel('角色档案', { exact: true }).selectOption({ label: '解除当前关联' })
  await expect(dialog).toContainText('仍保留在原账本角色下')
  await dialog.getByRole('button', { name: '确认解除关联' }).click()
  await expect(dialog).toBeHidden()
  expect(attempts[3]).toEqual({ type: 'unlink-role', roleId: 'r1', previous: 'p1' })
})

test('ledger labels separate unlinked aliases, unavailable profiles and temporary read errors', async ({ page }) => {
  let failed = true
  await mockDesktop(page, cmd => cmd === 'list_point_cards' ? {
    profiles: failed ? null : [{ id: 'p', name: '青禾', server: '', revision: 1 }],
    roles: [{ id: 'old', name: '青禾' }, { id: 'new', name: '青禾 #2' }, { id: 'other', name: '白露' }],
    roleLinks: [{ roleId: 'new', characterId: 'p' }, { roleId: 'other', characterId: 'missing' }], sessions: [], unitCoins: 15000,
  } : [])
  await page.goto('/')
  await openEarnings(page)
  const desk = earnings(page)
  await expect(desk.getByText('无法读取角色档案。')).toBeVisible()
  await expect(desk.getByRole('button', { name: /待核对/ })).toHaveCount(0)
  failed = false
  await desk.getByRole('button', { name: '重试', exact: true }).click()
  await expect(desk.getByRole('button', { name: '青禾 · 待关联，上线' })).toBeEnabled()
  await expect(desk.getByRole('button', { name: '青禾，上线', exact: true })).toBeEnabled()
  await expect(desk.getByRole('radio', { name: '青禾 · 待关联' })).toBeAttached()
  await expect(desk.getByRole('button', { name: '白露 · 待核对，上线' })).toBeDisabled()
})

test('locked quick entry stays open on workspace shortcuts and retries the combined command', async ({ page }) => {
  const attempts: Request[] = []
  const priceOnly: Request[] = []
  await mockDesktop(page, (cmd, args) => {
    if (cmd === 'list_quick_items' || cmd === 'list_quick_entries_for_day') return []
    if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
    if (cmd === 'save_quick_item') priceOnly.push(args)
    if (cmd === 'save_earnings_entry') {
      attempts.push(args)
      if (attempts.length === 1) throw new Error('lost response')
    }
    return cmd === 'plugin:event|listen' ? 1 : false
  })
  await page.goto('/')
  await openEarnings(page)
  await earnings(page).getByRole('button', { name: '设置金刚石单价或按数量记' }).click()
  const dialog = page.getByRole('dialog', { name: '金刚石' })
  await dialog.getByLabel('单价（梦幻币）').fill('100')
  await dialog.getByRole('button', { name: '记收入' }).click()
  await expect(dialog.getByRole('button', { name: '重试速记保存' })).toBeVisible()
  await page.keyboard.press('Control+1')
  await page.keyboard.press('Control+2')
  await expect(dialog).toBeVisible()
  await expect(earnings(page)).toBeVisible()
  await dialog.getByRole('button', { name: '重试速记保存' }).click()
  await expect(dialog).toBeHidden()
  expect(priceOnly).toEqual([])
  expect(attempts).toHaveLength(2)
  expect(attempts[0]).toMatchObject({ preset: { unitCoins: 100 }, entry: { amountCoins: 100 } })
  expect(attempts[1]).toEqual(attempts[0])
})

test('ledger backup downloads locally and confirms replacement before refreshing the read model', { tag: '@fantasy.backup' }, async ({ page }) => {
  const backup = JSON.stringify({ format: 'aye-earnings', version: 3, pointCards: { sessions: [] }, roleLinks: [] })
  const submitted: string[] = []
  let restored = false
  await mockDesktop(page, (cmd, args) => {
    if (cmd === 'list_quick_items') return []
    if (cmd === 'list_point_cards') return { roles: [], sessions: [], unitCoins: 15000 }
    if (cmd === 'list_quick_entries_for_day') return restored ? [{
      id: 'restored', occurredOn: args.day, direction: 'income', note: '', amountCoins: 300,
      quick: { name: '恢复的物品', quantity: 1, unitCoins: 300 },
    }] : []
    if (cmd === 'export_earnings_backup') return backup
    if (cmd === 'restore_earnings_backup' && args.backup) {
      submitted.push(args.backup)
      restored = true
    }
    return cmd === 'plugin:event|listen' ? 1 : false
  })
  await page.goto('/')
  await openEarnings(page)
  await earnings(page).getByRole('button', { name: '备份与恢复' }).click()
  const dialog = page.getByRole('dialog', { name: '账本备份与恢复' })
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '导出 Aye 备份' }).click()
  expect((await download).suggestedFilename()).toMatch(/^aye-earnings-.*\.json$/)
  const linked = { format: 'aye-earnings', version: 3, pointCards: { sessions: [{ seconds: null }] }, roleLinks: [{ roleId: 'r', characterId: 'p' }] }
  const file = dialog.getByLabel('Aye 备份文件', { exact: true })
  await file.setInputFiles({ name: 'linked.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(linked)) })
  await expect(dialog).toContainText('1 个进行中的计时、1 个关联')
  const confirmation = dialog.getByRole('checkbox', { name: '我确认用此文件替换本机账本' })
  await confirmation.check()
  await file.setInputFiles({ name: 'ledger.json', mimeType: 'application/json', buffer: Buffer.from(backup) })
  await expect(dialog).toContainText('0 个进行中的计时、0 个关联')
  await expect(confirmation).not.toBeChecked()
  const restore = dialog.getByRole('button', { name: '恢复备份' })
  await expect(restore).toBeDisabled()
  await confirmation.check()
  await restore.click()
  await expect(dialog.getByRole('status')).toContainText('已恢复备份')
  await dialog.getByRole('button', { name: '关闭弹窗' }).click()
  await expect(earnings(page).getByRole('list', { name: '今日速记明细' })).toContainText('恢复的物品')
  expect(submitted).toEqual([backup])
})


test('quick split stores one receipt and correction can move it to a different month', async ({ page }) => {
  let saved: EarningsEntry | undefined
  let writes = 0
  await mockDesktop(page, (command, request) => {
    if (command === 'list_point_cards') return { roles: [{ id: 'a', name: '角色甲' }, { id: 'b', name: '角色乙' }], unitCoins: 15000, sessions: [] }
    if (command === 'list_quick_items') return [{ id: 'gem', name: '金刚石', unitCoins: 5 }]
    if (command === 'save_earnings_entry') { saved = request.entry; writes += 1; return }
    if (command === 'correct_earnings_entry') { saved = { ...request.replacement!, revision: 1 }; return saved }
    if (command === 'list_quick_entries_for_day') return saved?.occurredOn === request.day ? [saved] : []
    if (command === 'list_earnings_month') return saved?.occurredOn.startsWith(request.month!) ? [saved] : []
    return []
  })
  await page.setViewportSize(minimumViewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await openEarnings(page)
  const ledger = earnings(page)
  await ledger.getByRole('button', { name: '多人分账' }).click()
  await ledger.getByRole('checkbox', { name: '角色甲' }).press('Space')
  await ledger.getByRole('checkbox', { name: '角色乙' }).press('Space')
  await ledger.getByRole('button', { name: '金刚石', exact: true }).click()
  const today = ledger.getByRole('list', { name: '今日速记明细' })
  const quickRow = today.getByRole('button', { name: /更正金刚石 · 角色甲：3 币 · 角色乙：2 币/ })
  await expect(quickRow).toBeVisible()
  await quickRow.press('Enter')
  await expect(page.getByRole('dialog', { name: '更正收益流水' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(quickRow).toBeFocused()
  expect(writes).toBe(1)
  expect(saved?.quick?.splitRoleIds).toEqual(['a', 'b'])
  const currentMonth = saved!.occurredOn.slice(0, 7)
  const destination = currentMonth === '2024-01' ? '2024-02-01' : '2024-01-01'
  await ledger.getByRole('button', { name: '历史流水' }).click()
  const history = page.getByRole('dialog', { name: '收益流水' })
  await history.getByLabel('筛选收益角色').selectOption('b')
  await expect(history.getByRole('listitem')).toHaveCount(1)
  await history.getByLabel('查找物品或备注').fill('不会命中')
  await expect(history.getByText('没有符合筛选条件的收益流水。')).toBeVisible()
  await expect(history.getByRole('listitem')).toHaveCount(0)
  await history.getByLabel('查找物品或备注').fill('金刚')
  await history.getByRole('button', { name: '更正' }).press('Enter')
  const correction = page.getByRole('dialog', { name: '更正收益流水' })
  await expect(correction.getByLabel('发生日期', { exact: true })).toBeFocused()
  await correction.getByLabel('发生日期', { exact: true }).fill(destination)
  await correction.getByLabel('单价（梦幻币）').fill('7')
  await correction.getByRole('button', { name: '保存更正' }).click()
  await expect(history.getByText('这个月还没有记录。')).toBeVisible()
  await history.getByLabel('账目月份', { exact: true }).fill(destination.slice(0, 7))
  await expect(history.getByRole('list')).toContainText('角色甲：4 币 · 角色乙：3 币')
  expect(saved?.amountCoins).toBe(7)
  expect(writes).toBe(1)
})
